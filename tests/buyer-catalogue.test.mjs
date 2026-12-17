import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createCatalogues } from '../build/buyer/catalogue.js';
import { buyerPath, protocols, start, rpc } from './buyer-http.mjs';

const shop = {
    shop_id: '2', name: 'Bistrot des Halles', city: 'Lyon', country: 'France', country_code: 'FR',
    category: 'Restauration', activity: 'Restaurant', store_url: 'https://2.b.enregistreuse.fr/', website_url: null,
    profile_url: 'https://caisse.enregistreuse.fr/commerces/2-bistrot/', online_ordering: 'closed',
    services: [], online_hours: { mode: 'closed', today: 'monday', week: {} },
    location_precision: 'unknown', point: null,
};
const item = {
    product_id: '11', name: 'Quiche aux poireaux', department: 'Plats', price: '9.72', package: '250 g',
    per_unit: '', description: 'Pâte brisée', group_ids: ['7'], purchase_cost: 'INTERNAL',
};
const catalogue = {
    version: 1, shop_id: '2', currency: 'EUR', valid_for_ms: 60000, as_of: '2026-12-16T08:00:00Z', partial: false,
    products: [item, { ...item, product_id: '12', name: 'Tarte', price: null, group_ids: [], department: 'Sucré' }],
    groups: { 7: { name: 'Taille', options: [
        { option_id: '3', name: 'Grande', price_delta: '2.50', ends_selection: true, internal: 'INTERNAL' },
    ] } },
};

test('both protocols share the public directory and one catalogue across pages, searches and product IDs', async t => {
    const requests = [];
    const source = createServer((req, res) => {
        requests.push({ path: req.url, headers: req.headers });
        const body = req.url === '/shop-directory-feed.php'
            ? { version: 1, partial: false, shops: [shop], valid_for_ms: 15000 } : catalogue;
        res.setHeader('content-type', 'application/json');
        setTimeout(() => res.end(JSON.stringify(body)), 80);
    }).listen(0, '127.0.0.1');
    await once(source, 'listening');
    t.after(() => { source.close(); source.closeAllConnections(); });
    const buyer = await start(t, 'buyer', port => ({
        MCP_BUYER_PORT: port, MCP_BUYER_DIRECTORY_ORIGIN: 'http://127.0.0.1:' + source.address().port,
    }));
    async function call(version, args, name = 'get_shop_catalog') {
        const response = await rpc(buyer.base + buyerPath, version, 'tools/call',
            { name, arguments: { shop_id: '2', ...args } }, { Cookie: 'private=never-forward' });
        const message = await response.json();
        assert.doesNotMatch(JSON.stringify(message), /INTERNAL|private=never-forward/);
        return message.result ?? { isError: true, error: message.error };
    }
    for (const args of [{ limit: 21 }, { offset: -1 }, { shop_id: '02' }, { query: '!!!' },
        { user: 'invalid' }, { url: 'https://example.test/' }]) {
        assert.equal((await call(protocols[0], args)).isError, true);
    }
    assert.equal(requests.length, 0);
    const results = await Promise.all(Array.from({ length: 16 }, (_, i) =>
        call(protocols[i % 2], { query: 'quiche ' + i })));
    assert.ok(results.every(reply => reply.structuredContent?.total === 0));
    for (const version of protocols) {
        const list = async args => (await call(version, args)).structuredContent;
        const detail = product_id => call(version, { product_id }, 'get_shop_product');
        const page = await list({ limit: 1 });
        assert.equal(page.total, 2);
        assert.equal(page.next_offset, 1);
        assert.equal(page.products[0].has_options, true);
        assert.equal(page.online_ordering, 'closed');
        assert.equal(page.as_of, catalogue.as_of);
        assert.equal(page.currency, 'EUR');
        assert.equal((await list({ offset: 1 })).products[0].price, null);
        assert.equal((await list({ department: 'sucre' })).products[0].product_id, '12');
        assert.equal((await list({ query: 'pate poireaux' })).products[0].price, '9.72');
        const product = (await detail('11')).structuredContent.product;
        assert.equal(product.package, '250 g');
        assert.equal(product.option_groups[0].options[0].price_delta, '2.50');
        assert.equal((await detail('999')).isError, true);
        assert.equal((await call(version, { shop_id: '42' })).isError, true);
    }
    assert.deepEqual(requests.map(r => r.path), ['/shop-directory-feed.php', '/shop-catalog-feed.php?shop_id=2']);
    assert.ok(requests.every(r => !r.headers.cookie && !r.headers.authorization));
});

test('catalogue expiry, publication checks, schema, shop isolation and retries fail closed', async t => {
    let count = 0, clock = 0;
    let payload = catalogue;
    const directory = { shops: [shop], partial: false };
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
        count++;
        assert.equal(url.href, 'https://caisse.enregistreuse.fr/shop-catalog-feed.php?shop_id=2');
        assert.equal(opts.redirect, 'error');
        return payload ? Response.json(payload) : new Response(null, { status: 503 });
    });
    const load = createCatalogues(async () => directory, undefined, () => clock);
    assert.equal((await load('2')).data.products.length, 2);
    clock = 59999;
    await load('2');
    assert.equal(count, 1);
    clock = 60000;
    for (const bad of [null, { ...catalogue, shop_id: '1' }, { ...catalogue, valid_for_ms: 61000 },
        { ...catalogue, currency: null }, { ...catalogue, groups: {} }]) {
        payload = bad;
        const before = count;
        for (let i = 0; i < 10; ++i) await assert.rejects(load('2'));
        assert.equal(count, before + 1);
        clock += 10000;
    }
    payload = { ...catalogue, products: [], groups: {}, partial: true };
    assert.deepEqual((await load('2')).data.products, []);
    directory.shops = [];
    assert.equal(await load('2'), null);
    directory.partial = true;
    await assert.rejects(load('2'));
    assert.equal(count, 7);
});

test('a bounded catalogue cache evicts old shops, without evicting popular ones', async t => {
    const shops = Array.from({ length: 18 }, (_, i) => ({ ...shop, shop_id: String(i + 1) }));
    let reads = 0;
    t.mock.method(globalThis, 'fetch', async url => {
        reads++;
        return Response.json({ ...catalogue, shop_id: url.searchParams.get('shop_id') });
    });
    const load = createCatalogues(async () => ({ shops, partial: false }));
    for (let i = 1; i <= 16; ++i) await load(String(i));
    await load('1');
    await load('17');
    await load('1');
    assert.equal(reads, 17);
    await load('2');
    assert.equal(reads, 18);
});
