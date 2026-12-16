import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { purchaseSupplierFileTools } from '../src/tools/purchaseSupplierFiles.ts';
import { registerOAuthPartnerTools } from '../src/support/partnerDomainTools.ts';

test('Supplier CSV review is read-only, scoped and preserves the exact file', async t => {
    const client = new Client({ name: 'supplier-files', version: '1' });
    const server = new McpServer({ name: 'supplier-files', version: '1' });
    const scopes = new Set(['suppliers.read']);
    const csv = '\uFEFF;Café des arts;;;;Paris;FR;contact@example.test;+33123456789;;;1\r\n';
    const preview = {
        file_sha256: createHash('sha256').update(csv).digest('hex'), version: 'a'.repeat(64), omissions_ignored: true,
        counts: { add: 1, update: 0, unchanged: 0, protected: 1, delete_candidates: 0 },
        items: { add: [{ name: 'Café des arts' }], update: [], protected: [{ id: '18', name: 'Déjà lié' }], delete_candidates: [] },
    };
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        requests.push({ path: url.pathname, query: Object.fromEntries(url.searchParams), method: init.method,
            body: JSON.parse(init.body), key: init.headers['Idempotency-Key'] });
        if (requests.length > 1) return Response.json({ error: { code: 'invalid_supplier_csv', message: csv } }, { status: 422 });
        return Response.json({ data: { ...preview, private_contact: 'contact@example.test' } });
    });
    registerOAuthPartnerTools(server, purchaseSupplierFileTools, {
        grant: { shopId: '23', tokenRef: 'b'.repeat(64), scopes },
        issuer: 'https://local.invalid', serviceToken: 'test', challenge: (_, error) => error,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    t.after(async () => { await client.close(); await server.close(); });
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(tool => tool.name), ['supplier_import_preview']);
    assert.equal(tools[0].annotations.readOnlyHint, true);
    assert.equal(tools[0].annotations.destructiveHint, false);
    assert.equal(tools[0].inputSchema.additionalProperties, false);
    assert.deepEqual(tools[0]._meta.securitySchemes[0].scopes, ['suppliers.read', 'suppliers.write']);
    const call = args => client.callTool({ name: tools[0].name, arguments: args });
    assert.equal((await call({ csv })).isError, true);
    scopes.clear();
    scopes.add('suppliers.write');
    assert.equal((await call({ csv })).isError, true);
    scopes.add('suppliers.read');
    for (const args of [
        { csv: '/tmp/local.csv' }, { csv: 'https://example.test/contacts.csv' }, { csv: ';x\0' },
        { csv: ';' + 'é'.repeat(524288) }, { csv, confirmed: true }, { csv, shop_id: 45 },
    ]) assert.equal((await call(args)).isError, true);
    assert.equal(requests.length, 0);
    const result = await call({ csv });
    assert.deepEqual(result.structuredContent, { data: preview });
    assert.deepEqual(requests, [{
        path: '/api/partner/v1/suppliers/import-preview', method: 'POST', query: { shop_id: '23' }, body: { csv }, key: undefined,
    }]);
    const failure = await call({ csv });
    assert.equal(failure.isError, true);
    assert.match(failure.content[0].text, /invalid_supplier_csv/);
    assert.doesNotMatch(JSON.stringify(failure), /contact@example/);
});
