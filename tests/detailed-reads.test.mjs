import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import express from 'express';
import { calls, dates, cursor, documents, version, sales, vat, pdfBytes, pdfHeaders } from './detailed-reads-fixtures.mjs';

test('Managed merchant reads preserve reports, bind documents to the order and verify each PDF', async t => {
    const key = 'kash_' + 'e'.repeat(64);
    const requests = [];
    let respond, logs = '';
    const app = express();
    app.use('/api/partner/v1', (req, res) => {
        requests.push({ path: req.path, method: req.method, query: { ...req.query }, authorization: req.get('Authorization'), accept: req.get('Accept') });
        respond(res);
    });
    const http = app.listen(0, '127.0.0.1');
    await once(http, 'listening');
    t.after(() => new Promise(resolve => {
        http.close(resolve);
        http.closeAllConnections();
    }));
    async function connect(env) {
        const client = new Client({ name: 'detailed-reads-test', version: '1' });
        const transport = new StdioClientTransport({
            command: process.execPath, args: ['build/cli.js', '--env=tests/nonexistent-detailed-reads.env'],
            env: { API_BASE: 'http://127.0.0.1:' + http.address().port, SHOPID: '42', ...env },
            stderr: 'pipe',
        });
        transport.stderr.on('data', chunk => { logs += chunk; });
        t.after(() => client.close());
        await client.connect(transport);
        return client;
    }
    const examples = calls('42');
    const legacy = await connect({ APIKEY: '0'.repeat(40) });
    assert.ok((await legacy.listTools()).tools.every(tool => !examples.some(([name]) => name === tool.name)));
    await legacy.close();

    const client = await connect({ KASH_PARTNER_API_KEY: key });
    const tools = (await client.listTools()).tools;
    const call = (name, args) => client.callTool({ name, arguments: args });
    for (const [name, args, path, query, expected] of examples) {
        const tool = tools.find(item => item.name === name);
        assert.equal(tool.annotations.readOnlyHint, true, name);
        assert.equal(tool.annotations.destructiveHint, false, name);
        assert.equal(tool.inputSchema.additionalProperties, false, name);
        const pdf = name === 'order_document_download';
        respond = res => pdf ? res.set(pdfHeaders).end(pdfBytes) : res.json({ ...expected, accidental: 'must-not-leak' });
        const result = await call(name, args);
        assert.ok(!result.isError, name);
        assert.deepEqual(result.structuredContent, expected);
        assert.deepEqual(JSON.parse(result.content[0].text), expected);
        assert.deepEqual(requests.shift(), { path, method: 'GET', query: { ...query, shop_id: '42' },
            authorization: 'Bearer ' + key, accept: pdf ? 'application/pdf, application/json' : 'application/json' });
        if (pdf) {
            assert.equal(result.content[1].type, 'resource');
            assert.equal(result.content[1].resource.mimeType, 'application/pdf');
            assert.equal(result.content[1].resource.blob, pdfBytes.toString('base64'));
        }
    }

    // An inclusive single day and 360 calendar days are valid, even across a DST change.
    for (const to of ['2026-01-01', '2026-12-26']) {
        const period = { from: '2026-01-01', to };
        respond = res => res.json({ ...vat, summary: { ...vat.summary, cash_register_id: null, period: { ...vat.summary.period, ...period } } });
        assert.ok(!(await call('report_vat', period)).isError);
        assert.deepEqual(requests.shift().query, { ...period, shop_id: '42' });
    }
    for (const axis of ['product', 'department', 'channel', 'hour']) {
        const payload = { data: [], summary: { ...sales.summary, axis, top: null, cash_register_id: null }, pagination: { next_cursor: null } };
        respond = res => res.json(payload);
        const result = await call('report_sales_breakdown', { ...dates, axis, cursor });
        assert.deepEqual(result.structuredContent, payload);
        assert.deepEqual(requests.shift().query, { ...dates, axis, cursor, shop_id: '42' });
    }
    for (const [name, args] of [
        ['report_vat', { ...dates, shopID: 1 }], ['report_vat', { ...dates, to: '2026-03-32' }],
        ['report_vat', { from: '0999-12-30', to: '0999-12-31' }],
        ['report_sales_breakdown', { from: '9999-12-30', to: '9999-12-31', axis: 'hour' }],
        ['report_vat', { ...dates, from: '2026-04-01' }], ['report_vat', { from: '2026-01-01', to: '2026-12-27' }],
        ['report_sales_breakdown', { ...dates, axis: 'customer' }],
        ['report_sales_breakdown', { ...dates, axis: 'hour', top: 1001 }],
        ['report_sales_breakdown', { ...dates, axis: 'seller', limit: 201 }],
        ['order_document_list', { orderID: '9007199254740992' }], ['order_document_list', { orderID: 0 }],
        ['order_document_download', { orderID: 100, documentID: '../pdf' }],
        ['order_document_download', { orderID: 100, documentID: 'quote', path: 'https://other.invalid/' }],
        ['order_document_download', { orderID: 100, documentID: 'quote', version: 'x' }],
    ]) assert.equal((await call(name, args)).isError, true, name);
    assert.deepEqual(requests, []);

    const list = () => call('order_document_list', { orderID: 100 });
    const all = documents('42');
    all.data.documents.push(
        { id: 'pdf', type: 'credit_note', format: 'factur_x', content_type: 'application/pdf', availability: 'available',
            download_path: '/api/partner/v1/invoices/100/documents/pdf?shop_id=42' },
        { id: 'expense_note', type: 'expense_note', format: 'pdf', content_type: 'application/pdf', availability: 'unavailable', download_path: null },
    );
    respond = res => res.json(all);
    assert.deepEqual((await list()).structuredContent, all);
    for (const item of [documents('55'), { data: { ...all.data, order_id: 99 } },
        { data: { ...all.data, documents: [...all.data.documents, all.data.documents[0]] } }]) {
        respond = res => res.json(item);
        assert.equal((await list()).isError, true);
    }
    const download = () => call('order_document_download', { orderID: 100, documentID: 'quote', version });
    for (const headerChange of [
        { 'Content-Type': 'text/html' },
        { 'X-Document-Version': 'a'.repeat(64) },
        { 'X-Document-SHA256': 'b'.repeat(64) },
        { 'X-Document-SHA256': '' },
        { 'Content-Length': String(4194305) },
    ]) {
        respond = res => res.set({ ...pdfHeaders, ...headerChange }).end(pdfBytes);
        const result = await download();
        assert.equal(result.isError, true);
        assert.equal(result.content.length, 1);
        assert.ok(!JSON.stringify(result).includes(pdfBytes.toString('base64')));
    }
    respond = res => {
        res.set(pdfHeaders);
        res.removeHeader('Content-Length');
        res.write(pdfBytes);
        res.end(Buffer.alloc(4194304));
    };
    assert.match((await download()).content[0].text, /4 MiB/);
    respond = res => res.set({ ...pdfHeaders, 'Content-Disposition': 'attachment; filename="../../malicious.pdf"' }).end(pdfBytes);
    assert.equal((await download()).structuredContent.data.filename, 'kash-100-quote.pdf');
    for (const [status, code] of [[404, 'document_not_found'], [503, 'document_unavailable'], [401, 'invalid_token']]) {
        respond = res => res.status(status).json({ error: { code, detail: 'secret-backend-details' } });
        const result = await download();
        assert.equal(result.isError, true);
        assert.ok(!JSON.stringify(result).includes('secret-backend-details'));
    }
    respond = res => res.json({ data: vat.data });
    assert.equal((await call('report_vat', dates)).isError, true);
    respond = res => res.redirect('/api/partner/v1/other');
    requests.length = 0;
    assert.equal((await download()).isError, true);
    assert.equal(requests.length, 1);
    assert.ok(!logs.includes(key));
});
