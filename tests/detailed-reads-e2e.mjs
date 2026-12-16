// Called by the PHP test harness. Read ephemeral loopback address and fixture key from stdin.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [address, key] = JSON.parse(readFileSync(0, 'utf8'));
assert.ok(typeof address === 'string' && /^127\.0\.0\.1:\d+$/.test(address));
assert.ok(typeof key === 'string' && /^kash_[a-f0-9]{64}$/.test(key));
const client = new Client({ name: 'detailed-reads-e2e', version: '1' });
const transport = new StdioClientTransport({
    command: process.execPath, args: ['build/cli.js', '--env=tests/nonexistent-detailed-reads.env'],
    env: { API_BASE: 'http://' + address, SHOPID: '1', KASH_PARTNER_API_KEY: key },
    stderr: 'ignore',
});
const dates = { from: '2026-03-01', to: '2026-03-31' };
const orderID = 100;
async function call(name, args) {
    const reply = await client.callTool({ name, arguments: args });
    assert.ok(!reply.isError, name + ' failed: ' + reply.content[0]?.text);
    assert.deepEqual(JSON.parse(reply.content[0].text), reply.structuredContent);
    return reply;
}
try {
    await client.connect(transport);
    const { structuredContent: vat } = await call('report_vat', dates);
    assert.ok(vat.data.length && vat.summary.order_count > 0);
    assert.equal(vat.summary.period.to, dates.to);
    const { structuredContent: report } = await call('report_sales_breakdown', { ...dates, axis: 'product', limit: 1 });
    assert.equal(report.data.length, 1);
    assert.equal(report.summary.order_count, vat.summary.order_count);
    assert.equal(report.summary.axis, 'product');
    if (report.pagination.next_cursor) {
        const { structuredContent: next } = await call('report_sales_breakdown', {
            ...dates, axis: 'product', limit: 1, cursor: report.pagination.next_cursor,
        });
        assert.notEqual(next.data[0].key, report.data[0].key);
        assert.deepEqual(next.summary, report.summary);
    }
    const { structuredContent: { data } } = await call('order_document_list', { orderID });
    assert.equal(data.order_id, orderID);
    const available = data.documents.filter(doc => doc.availability === 'available');
    const chosen = available.find(doc => doc.id !== 'pdf') ?? available[0];
    assert.ok(chosen, 'Fixture must supply at least one available commercial document.');
    const pdf = await call('order_document_download', { orderID, documentID: chosen.id, version: data.version });
    const blob = Buffer.from(pdf.content[1].resource.blob, 'base64');
    assert.equal(blob.subarray(0, 5).toString('ascii'), '%PDF-');
    assert.equal(pdf.structuredContent.data.size, blob.byteLength);
    assert.equal(pdf.structuredContent.data.sha256, createHash('sha256').update(blob).digest('hex'));
    assert.equal(pdf.structuredContent.data.version, data.version);
    console.log('PASS 4 detailed reads from managed-key MCP to PHP including ' + chosen.id + ' PDF');
} finally {
    await client.close();
}
