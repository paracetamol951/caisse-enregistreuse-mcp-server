import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createDirectory } from '../build/buyer/directory.js';
import { buyerPath, protocols, start, rpc } from './buyer-http.mjs';

function shop(id, fields = {}) {
    return {
        shop_id: String(id), name: 'Café du marché', city: 'Saint-Étienne',
        country: 'France', country_code: 'FR', category: 'Restauration', activity: 'Restaurant traditionnel',
        store_url: 'https://' + id + '.b.enregistreuse.fr/', website_url: null,
        profile_url: 'https://caisse.enregistreuse.fr/commerces/' + id + '-cafe/',
        online_ordering: 'open', services: ['emporter'],
        online_hours: { mode: 'always', today: 'monday', week: {} },
        location_precision: 'municipality', point: [45.44, 4.39],
        internal: 'private-field-must-not-leak', ...fields,
    };
}
const feed = {
    version: 1, partial: false, valid_for_ms: 15000,
    shops: [
        shop(1), shop(2, { name: 'Bistrot', city: 'Lyon', location_precision: 'exact', point: [45.75,4.83],
            street: '12 place des Halles', postcode: '69002', website_url: 'https://bistrot.example/',
            online_ordering: 'closed', services: ['livraison'], online_hours: {
                mode: 'weekly', today: 'monday', week: { monday: ['09:00-11:00'] },
            } }),
        shop(3, { name: 'Librairie', activity: 'Librairie', category: 'Commerces', city: 'Paris',
            online_ordering: 'catalog_only', services: [], location_precision: 'unknown', point: null }),
    ],
};

test('both MCP protocols share a single anonymous directory read across all searches and profiles', async t => {
    const requests = [];
    const source = createServer((req, res) => {
        requests.push({ path: req.url, method: req.method, headers: req.headers });
        res.setHeader('content-type', 'application/json; charset=utf-8');
        setTimeout(() => res.end(JSON.stringify(feed)), 80);
    }).listen(0, '127.0.0.1');
    await once(source, 'listening');
    t.after(() => { source.close(); source.closeAllConnections(); });
    const buyer = await start(t, 'buyer', port => ({
        MCP_BUYER_PORT: port, MCP_BUYER_DIRECTORY_ORIGIN: 'http://127.0.0.1:' + source.address().port,
    }));
    const call = async (version, name, args) => {
        const response = await rpc(buyer.base + buyerPath, version, 'tools/call', { name, arguments: args });
        const message = await response.json();
        assert.doesNotMatch(JSON.stringify(message), /private-field-must-not-leak/);
        return message.result ?? { isError: true, error: message.error };
    };
    for (const args of [
        { longitude: 2 }, { latitude: 91, longitude: 2 }, { radius_km: 5 }, { limit: 21 },
        { city: '!!!' }, { query: 'x'.repeat(81) }, { url: 'https://example.test/' }, { offset: -1 },
    ]) assert.equal((await call(protocols[0], 'search_shops', args)).isError, true);
    assert.equal(requests.length, 0);

    const searches = await Promise.all(Array.from({ length: 16 }, (_, i) =>
        call(protocols[i % 2], 'search_shops', { query: 'café ' + i })));
    assert.ok(searches.every(r => r.structuredContent?.total === 0));
    for (const version of protocols) {
        const find = async args => (await call(version, 'search_shops', args)).structuredContent;
        const byId = id => call(version, 'get_shop', { shop_id: id });
        const filtered = await find({ city: 'St Etienne', query: 'cafe marche', country_code: 'fr',
            activity: 'restauration', service: 'emporter', open_now: true });
        assert.deepEqual(filtered.shops.map(s => s.shop_id), ['1']);
        assert.deepEqual((await find({ service: 'livraison', open_now: true })).shops, []);
        assert.equal((await find({ service: 'livraison' })).shops[0].shop_id, '2');
        assert.equal((await find({})).total, 3);
        assert.equal((await find({ activity: 'librairie' })).shops[0].online_ordering, 'catalog_only');
        const near = { latitude: 45.75, longitude: 4.83 };
        const first = await find({ ...near, limit: 1 });
        assert.equal(first.total, 2);
        assert.equal(first.next_offset, 1);
        assert.equal(first.shops[0].shop_id, '2');
        assert.equal(first.shops[0].distance_km, 0);
        const second = await find({ ...near, offset: first.next_offset });
        assert.equal(second.next_offset, null);
        assert.equal(second.shops[0].distance_approximate, true);
        assert.ok(second.shops[0].distance_km > 45 && second.shops[0].distance_km < 55);
        assert.equal((await find({ ...near, radius_km: 1 })).total, 1);
        const municipal = (await byId('1')).structuredContent;
        assert.equal(municipal.location_precision, 'municipality');
        assert.doesNotMatch(JSON.stringify(municipal), /point|latitude|longitude|street|postcode|45\.44/);
        const exact = (await byId('2')).structuredContent;
        assert.equal(exact.street, '12 place des Halles');
        assert.equal(exact.latitude, 45.75);
        assert.equal(exact.online_hours.week.monday[0], '09:00-11:00');
        assert.equal(exact.website_url, 'https://bistrot.example/');
        assert.equal((await byId('9999')).isError, true);
    }
    assert.equal(requests.length, 1);
    assert.equal(requests[0].path, '/shop-directory-feed.php');
    assert.equal(requests[0].method, 'GET');
    assert.equal(requests[0].headers.authorization, undefined);
    assert.equal(requests[0].headers.cookie, undefined);
});

test('slow partial feeds have bounded waiters and do not give false negatives for missing profiles', async t => {
    let requests = 0;
    const gate = Promise.withResolvers();
    const source = createServer(async (_req, res) => {
        requests++;
        await gate.promise;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ ...feed, partial: true }));
    }).listen(0, '127.0.0.1');
    await once(source, 'listening');
    t.after(() => { gate.resolve(); source.close(); source.closeAllConnections(); });
    const buyer = await start(t, 'buyer', port => ({
        MCP_BUYER_PORT: port, MCP_BUYER_DIRECTORY_ORIGIN: 'http://127.0.0.1:' + source.address().port,
    }));
    const call = (name, args) => rpc(buyer.base + buyerPath, protocols[0], 'tools/call', { name, arguments: args });
    const pending = Array.from({ length: 33 }, () => call('search_shops', { limit: 1 }));
    const overflow = await Promise.race(pending);
    gate.resolve();
    assert.equal(overflow.status, 429);
    assert.equal(overflow.headers.get('retry-after'), '1');
    const responses = await Promise.all(pending);
    const accepted = responses.filter(r => r.ok);
    assert.equal(accepted.length, 32);
    for (const response of accepted) assert.equal((await response.json()).result.structuredContent.partial, true);
    const missing = (await (await call('get_shop', { shop_id: '9999' })).json()).result;
    assert.equal(missing.isError, true);
    assert.match(missing.content[0].text, /temporairement/);
    assert.equal(requests, 1);
});

test('feed deadlines, withdrawal, errors and retries never re-publish an expired profile', async t => {
    let count = 0, clock = 0;
    let payload = { ...feed, valid_for_ms: 500 };
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        count++;
        assert.equal(url.href, 'https://caisse.enregistreuse.fr/shop-directory-feed.php');
        assert.equal(options.redirect, 'error');
        clock += 50;
        return payload ? Response.json(payload) : new Response(null, { status: 503 });
    });
    assert.throws(() => createDirectory('https://unrelated.example'));
    const load = createDirectory(undefined, () => clock);
    assert.equal((await load()).shops.length, 3);
    clock = 499;
    assert.equal((await load()).shops.length, 3);
    assert.equal(count, 1);
    clock = 500;
    payload = { ...feed, partial: true, shops: [shop(1)] };
    assert.deepEqual((await load()).shops.map(s => s.shop_id), ['1']);
    assert.equal((await load()).partial, true);
    assert.equal(count, 2);
    clock += 15000;
    payload = null;
    await assert.rejects(load());
    for (let i = 0; i < 20; ++i) await assert.rejects(load());
    assert.equal(count, 3);
    for (const invalid of [
        { ...feed, shops: [shop(1, { street: 'private' })] },
        { ...feed, shops: [shop(1, { website_url: 'javascript:example' })] },
        { ...feed, valid_for_ms: 16000 },
    ]) {
        payload = invalid;
        clock += 10000;
        await assert.rejects(load());
    }
    payload = { ...feed, shops: [] };
    clock += 10000;
    assert.deepEqual((await load()).shops, []);
    assert.deepEqual((await load()).shops, []);
    assert.equal(count, 7);
});
