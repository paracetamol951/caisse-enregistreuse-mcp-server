// Called from the disposable merchant HTTP fixture. Never use a real shop.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [host, key] = JSON.parse(readFileSync(0, 'utf8'));
assert.match(host, /^127\.0\.0\.1:\d+$/);
assert.match(key, /^kash_[a-f0-9]{64}$/);
const client = new Client({ name: 'document-dispatch-e2e', version: '1' });
try {
    await client.connect(new StdioClientTransport({
        command: process.execPath, args: ['build/cli.js', '--env=tests/nonexistent-dispatch.env'],
        env: { API_BASE: 'http://' + host, SHOPID: '1', KASH_PARTNER_API_KEY: key }, stderr: 'ignore',
    }));
    async function call(name, args) {
        const response = await client.callTool({ name, arguments: args });
        assert.ok(!response.isError, name + ' ' + response.content[0]?.text);
        return response.structuredContent;
    }
    const order_id = 100;
    const { data: p } = await call('order_dispatch_preview', { order_id, channel: 'email', document_id: 'delivery_note' });
    assert.equal(p.recipient, 'recipient@example.invalid');
    assert.equal(p.test_mode, true);
    const send = { order_id, confirm: true, expected_version: p.version, preview_token: p.preview_token, idempotency_key: 'mcp-local-001' };
    const unauthorized = await client.callTool({ name: 'order_dispatch', arguments: { ...send, confirm: false } });
    assert.equal(unauthorized.isError, true);
    const result = await call('order_dispatch', send);
    assert.equal(result.replayed, false);
    assert.equal(result.data.status, 'simulated');
    assert.deepEqual(await call('order_dispatch', send), { ...result, replayed: true });
    assert.deepEqual(await call('document_dispatch_get', { dispatch_id: result.data.id }), { data: result.data });
    console.log('PASS sales email preview, confirmation, replay and receipt over STDIO to local PHP.');
} finally {
    await client.close();
}
