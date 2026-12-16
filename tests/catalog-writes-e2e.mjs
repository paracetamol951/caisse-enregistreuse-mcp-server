// Called from the disposable merchant HTTP fixture. Never use a real shop.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [host, key] = JSON.parse(readFileSync(0, 'utf8'));
assert.match(host, /^127\.0\.0\.1:\d+$/);
assert.match(key, /^kash_[a-f0-9]{64}$/);
const client = new Client({ name: 'catalog-writes-e2e', version: '1' });
try {
    await client.connect(new StdioClientTransport({
        command: process.execPath, args: ['build/cli.js', '--env=tests/nonexistent-catalog.env'],
        env: { API_BASE: 'http://' + host, SHOPID: '1', KASH_PARTNER_API_KEY: key }, stderr: 'ignore',
    }));
    async function call(name, args) {
        const response = await client.callTool({ name, arguments: args });
        assert.ok(!response.isError, name + ' ' + response.content[0]?.text);
        return response.structuredContent;
    }

    async function apply(name, args) {
        const input = { ...args, confirm: true, idempotency_key: 'e2e-' + name };
        const first = await call(name, input);
        assert.equal(first.replayed, false);
        assert.deepEqual(await call(name, input), { ...first, replayed: true });
        return first.data;
    }
    const units = await call('product_unit_list', {});
    assert.ok(units.data.some(unit => unit.id === 53 && !unit.fractional));
    const article = await apply('product_create', {
        fields: { name: 'Local product', barcode: '000301', price: '21.50', department_id: 4, vat_id: 0 },
    });
    const product_id = article.id;
    assert.equal(article.fields.barcode, '000301');
    const options = await call('product_options', { product_id });
    const changed = await apply('product_update', {
        product_id, expected_version: options.data.version, fields: { price: '19.50', shop_hidden: true },
    });
    assert.equal(changed.fields.price, '19.50');
    const dependencies = await call('product_dependencies', { product_id });
    assert.equal(dependencies.data.can_archive, true);
    await apply('product_archive', { product_id, expected_version: dependencies.data.version });

    console.log('PASS 6 catalog tools and 3 replays over STDIO to local PHP.');
} finally {
    await client.close();
}
