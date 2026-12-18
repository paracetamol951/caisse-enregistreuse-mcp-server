import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerKashOAuthWorkerTools } from '../src/support/kashOAuthTools.ts';
import { registerOAuthPurchaseTools } from '../src/tools/purchases.ts';
import { registerOAuthMerchantReads } from '../src/tools/merchantReads.ts';
import { registerOAuthMerchantWrites } from '../src/tools/merchantWrites.ts';
import { registerOAuthAsyncOperationTools } from '../src/tools/asyncOperations.ts';
import { merchantCases, writeCases } from './merchant-writes-fixtures.mjs';

const hidden = 'EXCLUDED_VALUE';
const extra = { identificationID: hidden, pieceID: hidden, notesperso: hidden, unexpected: hidden };
const profile = { dateNaissance: hidden, blacklist: hidden, lat: hidden, lng: hidden, commentaireadresse: hidden, notespubliques: hidden };
const person = { id: 8, nom: 'Durand', email: 'demo@example.invalid', ...extra, ...profile };
const version = 'a'.repeat(64);

async function fixture(t, permissions, respond) {
    const calls = [];
    const scopes = new Set(permissions);
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        const target = new URL(url);
        calls.push({ path: target.pathname, query: target.searchParams, body: init.body });
        const value = respond(target, init);
        return value instanceof Response ? value : Response.json(value);
    });
    const options = {
        issuer: 'https://test.invalid', serviceToken: 'mock',
        grant: { shopId: '1', tokenRef: 'mock', scopes }, challenge: () => 'mock',
    };
    const server = new McpServer({ name: 'privacy', version: '1' });
    registerKashOAuthWorkerTools(server, options);
    registerOAuthMerchantReads(server, options);
    registerOAuthMerchantWrites(server, options);
    registerOAuthAsyncOperationTools(server, options);
    registerOAuthPurchaseTools(server, options);
    const client = new Client({ name: 'test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(a), server.connect(b)]);
    t.after(async () => { await client.close(); await server.close(); });
    const call = async (name, args = {}, refused = false) => {
        const result = await client.callTool({ name, arguments: args });
        assert.doesNotMatch(JSON.stringify(result), /EXCLUDED_VALUE/);
        assert.equal(!!result.isError, refused, JSON.stringify(result.content).slice(0, 180));
        return result;
    };
    return { client, call, calls, scopes };
}

test('hosted customer writes refuse excluded fields before sending any changes', async t => {
    const { call, client, calls } = await fixture(t, ['customers.write'], () => ({
        success: true, result: 'OK', ID: 8, ...extra,
    }));
    const { tools } = await client.listTools();
    for (const name of ['client_add', 'client_edit']) {
        const schema = tools.find(tool => tool.name === name).inputSchema;
        const specific = name === 'client_edit' ? ['id', 'confirm'] : ['confirmWelcomeEmail'];
        assert.deepEqual(Object.keys(schema.properties).sort(),
            ['name', 'surname', 'email', 'phone', 'idempotencyKey', ...specific].sort());
        assert.equal(schema.additionalProperties, false);
        const args = { ...(name === 'client_edit' ? { id: 8, confirm: true } : {}), phone: '0102030405',
            idempotencyKey: 'merchant-privacy-' + name };
        const before = calls.length;
        for (const field of ['identificationID', 'pieceID', 'commentPublic', 'commentPrivate', 'adressComment',
            'birthDate', 'lat', 'lng', 'blacklist', 'registrationNumber', 'VATnum', 'addressline1', 'barcode', 'other']) {
            await call(name, { ...args, [field]: hidden }, true);
        }
        const { phone, ...noContact } = args;
        await call(name, noContact, true);
        await call(name, { ...args, name: '  ' }, true);
        await call(name, { ...args, phone: '---' }, true);
        await call(name, { ...args, phone: '1'.repeat(41) }, true);
        await call(name, { ...args, confirmWelcomeEmail: true }, true);
        if (name === 'client_edit') {
            for (const confirm of [undefined, false, 'true', 1, null]) await call(name, { ...args, confirm }, true);
            for (const id of [0, -1, ' ', 'not-a-customer']) await call(name, { ...args, id }, true);
        } else {
            await call(name, { ...args, confirm: true }, true);
        }
        assert.equal(calls.length, before);
        await call(name, args);
        assert.equal(calls.length, before + 1);
        assert.deepEqual([...calls.at(-1).body.keys()].filter(k => k.startsWith('data[')), ['data[phone]']);
    }
});

test('only an explicitly approved email creation can trigger the welcome message', async t => {
    const { call, calls, scopes } = await fixture(t, ['customers.write'], () => ({
        success: true, result: 'OK', ID: 8, ...extra,
    }));
    const add = { name: 'Martin', surname: 'Léa', email: 'test@example.org', idempotencyKey: 'merchant-contact-add' };
    await call('client_add', add, true);
    await call('client_add', { ...add, confirmWelcomeEmail: false }, true);
    await call('client_add', { ...add, confirmWelcomeEmail: 'true' }, true);
    const confirmed = { ...add, confirmWelcomeEmail: true };
    scopes.delete('customers.write');
    await call('client_add', confirmed, true);
    assert.equal(calls.length, 0);
    scopes.add('customers.write');
    await call('client_add', confirmed);
    assert.equal(calls[0].path, '/workers/addClient.php');
    const form = Object.fromEntries(calls[0].body);
    assert.equal(form.confirmWelcomeEmail, '1');
    assert.deepEqual(Object.keys(form).filter(key => key.startsWith('data[')).sort(),
        ['data[email]', 'data[name]', 'data[surname]']);
    assert.equal(form['data[name]'], 'Martin');
    assert.equal(form['data[surname]'], 'Léa');
    const edit = { id: '8', confirm: true, email: 'new@example.org', idempotencyKey: 'merchant-contact-edit' };
    await call('client_edit', { ...edit, confirmWelcomeEmail: true }, true);
    await call('client_edit', edit);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].path, '/workers/editClient.php');
    assert.equal(calls[1].body.has('confirm'), false);
    assert.equal(calls[1].body.has('confirmWelcomeEmail'), false);
    assert.deepEqual([...calls[1].body.keys()].filter(k => k.startsWith('data[')), ['data[email]']);
});

test('hosted quotes separate customer changes and welcome email approval from the quote', async t => {
    const { call, scopes, calls } = await fixture(t, ['sales.write','customers.write'], () => ({ result: 'ok', orderID: 456 }));
    for (const [name, params] of [['order_create', { items: [{ type: 'catalog', productId: '4' }] }],
        ['order_edit', { orderID: 456, payment: -2 }]]) {
        const base = { ...params, idempotencyKey: 'merchant-inline-' + name };
        const client = { firstname: 'Léa', email: 'demo@example.org' };
        const approved = { ...base, client, confirmCustomerChange: true, confirmWelcomeEmail: true };
        const before = calls.length;
        for (const invalid of [
            { client }, { client, confirmCustomerChange: true }, { client, confirmWelcomeEmail: true },
            { confirmCustomerChange: true }, { confirmWelcomeEmail: true },
            { ...approved, confirmCustomerChange: 'true' }, { ...approved, confirmWelcomeEmail: false },
            { ...approved, client: { ...client, identificationID: hidden } }, { ...approved, idClient: 12 },
            { ...approved, client: { firstname: 'Léa' } }, { client: { city: 'Paris' }, confirmCustomerChange: true },
            { client: { email: 'invalid' }, confirmCustomerChange: true, confirmWelcomeEmail: true },
        ]) await call(name, { ...base, ...invalid }, true);
        scopes.delete('customers.write');
        await call(name, approved, true);
        assert.equal(calls.length, before);
        scopes.add('customers.write');
        await call(name, approved);
        const form = Object.fromEntries(calls.at(-1).body);
        assert.equal(form.confirmCustomerChange, '1');
        assert.equal(form.confirmWelcomeEmail, '1');
        assert.equal(form['client[email]'], client.email);
        assert.deepEqual(Object.keys(form).filter(key => key.startsWith('client[')).sort(), ['client[email]', 'client[firstname]']);
        await call(name, { ...base, idClient: 12, idempotencyKey: base.idempotencyKey + '-existing' });
        const existing = calls.at(-1).body;
        assert.equal(existing.get('idClient'), '12');
        assert.equal([...existing.keys()].some(k => k.startsWith('confirm') || k.startsWith('client[')), false);
    }
});

test('customer anonymization and folder deletion require a separate confirmation and retry key', async t => {
    const { call, calls } = await fixture(t, ['customers.write','mailbox.write'], url =>
        url.pathname.endsWith('delClient.php') ? { success: true, result: 'OK' } : { folder_id: 8 });
    for (const [name, target] of [['client_delete', { id: 8 }], ['mailbox_delete_folder', { folder_id: 8 }]]) {
        const args = { ...target, idempotencyKey: 'merchant-delete-' + name };
        const before = calls.length;
        for (const confirm of [undefined, false, 1, 'true']) await call(name, { ...args, confirm }, true);
        await call(name, { ...target, confirm: true }, true);
        await call(name, { ...args, confirm: true, unexpected: 'extra' }, true);
        assert.equal(calls.length, before);
        await call(name, { ...args, confirm: true });
        assert.equal(calls.length, before + 1);
        assert.equal(calls.at(-1).body.get('confirm'), '1');
    }
});

test('hosted delivery estimates accept a shop zone without soliciting GPS coordinates', async t => {
    const sample = merchantCases.find(c => c.name === 'delivery_quote');
    const { call, client, calls } = await fixture(t, sample.scopes, () => sample.payload);
    const schema = (await client.listTools()).tools.find(t => t.name === sample.name).inputSchema;
    assert.ok(schema.required.includes('zone_id'));
    assert.doesNotMatch(JSON.stringify(schema), /latitude|longitude|address/i);
    const { zone_id, ...base } = sample.args;
    const address = { latitude: 1, longitude: 2 };
    for (const input of [base, { ...base, address }, { ...sample.args, address }, { ...base, ...address }]) {
        await call(sample.name, input, true);
    }
    assert.equal(calls.length, 0);
    await call(sample.name, sample.args);
    assert.deepEqual(JSON.parse(calls[0].body), sample.body);
});

test('hosted order documents only expose a scoped, short-lived browser link', async t => {
    const link = 'https://test.invalid/oauth/order-document?ref=' + 'e'.repeat(160);
    const data = { order_id: 9, document_id: 'quote', version, open_url: link,
        expires_at: new Date(Date.now() + 300000).toISOString() };
    let reply = { data: { ...data, ...extra, blob: hidden }, ...extra };
    const { call, calls } = await fixture(t, ['sales.read', 'invoices.read'], () => reply);
    const download = (refused = false) => call('order_document_download', { orderID: 9, documentID: 'quote', version }, refused);
    const result = await download();
    assert.equal(calls[0].query.get('delivery'), 'browser');
    assert.deepEqual(result.structuredContent, { data });
    assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify({ data }) }]);
    for (const value of [
        { open_url: link.replace('test.invalid', 'other.invalid') }, { open_url: link + '&extra=1' },
        { open_url: 'https://test.invalid/public.pdf' }, { version: 'b'.repeat(64) }, { order_id: 8 },
        { document_id: 'pdf' }, { expires_at: new Date(Date.now() - 1000).toISOString() },
        { expires_at: new Date(Date.now() + 86400000).toISOString() },
    ]) {
        reply = { data: { ...data, ...value } };
        await download(true);
    }
    reply = new Response('%PDF-' + hidden, { headers: { 'Content-Type': 'application/pdf' } });
    await download(true);
});

test('legacy sale reads isolate customer and document permissions in both representations', async t => {
    const contact = { ...person, telephone: '123', adresseligne1: hidden };
    const document = 'https://test.invalid/oauth/order-document?ref=' + 'e'.repeat(160);
    const { call, scopes } = await fixture(t, ['sales.read'], url => url.pathname.endsWith('/getOrder.php')
        ? { id: 9, prixfinal: '17.50', idcompteclient: 8, client: contact, note: hidden, notePublique: hidden,
            PDF_invoice: hidden, PDF_devis: hidden, document_url: document, articles: [{ id: 6, nom: 'Coffee', quantite: 2, ...extra }], ...extra }
        : Response.json([{ id: 9, totalPrice: 17.50, client: { id: 8, email: person.email, ...extra },
            privateComment: hidden, publicComment: hidden, devliveryMethod: { id: 4, name: 'Pickup', ...extra }, ...extra }],
            { headers: { 'X-Kash-Next-Cursor': '1760000000~undated~111' } }));
    for (const customers of [false, true]) {
        for (const invoices of [true, false]) {
            if (customers) scopes.add('customers.read');
            if (invoices) scopes.add('invoices.read'); else scopes.delete('invoices.read');
            const detail = await call('order_detail', { order_id: 9 });
            const data = detail.structuredContent;
            assert.deepEqual(JSON.parse(detail.content[0].text), data);
            assert.deepEqual(data.articles, [{ id: 6, nom: 'Coffee', quantite: 2 }]);
            assert.equal(data.prixfinal, '17.50');
            assert.equal(data.client?.email, customers ? person.email : undefined);
            assert.equal(data.idcompteclient, customers ? 8 : undefined);
            assert.equal(data.document_url, invoices ? document : undefined);
        }
        const list = await call('data_list_orders', { validatedOrders: true,
            from_date_ISO8601: '2026-01-01T00:00:00Z', to_date_ISO8601: '2026-01-02T00:00:00Z' });
        assert.equal(list.structuredContent.nextCursor, '1760000000~undated~111');
        assert.equal(list.structuredContent.data[0].client?.email, customers ? person.email : undefined);
        assert.equal(list.content[0].text.includes(person.email), customers);
    }
});

test('archived sales preserve keyed lines, taxes and discounts without arbitrary fields', async t => {
    const line = { id: '415', prixfinal: '49.50', tauxtva: '20', tauxtva2: '0', montantreduction: '5.50' };
    const { call } = await fixture(t, ['sales.read'], () => ({
        id: '56', articles: { 415: { ...line, prixachat: hidden, ...extra } },
    }));
    const result = await call('order_detail', { order_id: 56 });
    assert.deepEqual(result.structuredContent.articles, { 415: line });
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
});

test('customer, pending sale and employee tables render all formats from filtered JSON', async t => {
    const { call, calls, scopes } = await fixture(t, ['customers.read', 'sales.read', 'settings.read'], url => {
        const page = { pagination: { next_cursor: null } };
        if (url.pathname.endsWith('/users')) return { ...page, data: [{ id: 2, nom: 'Bob', codeBarre: hidden, ...extra }] };
        if (url.pathname.endsWith('/pending')) return { data: [{ id: 5, note: hidden, notePublique: hidden, idcompteclient: '934', prixfinal: '38', ...extra }] };
        return { ...page, data: [{ ...person, nom: 'Léa, "A" <b>&', prenom: '=FAKE()' }] };
    });
    for (const format of ['json', 'csv', 'html']) {
        scopes.add('customers.read');
        const result = await call('data_list_clients', { format });
        const data = result.structuredContent.data;
        assert.equal(calls.at(-1).path, '/api/partner/v1/customers');
        if (format === 'json') {
            assert.equal(data[0].email, person.email);
            assert.deepEqual(JSON.parse(result.content[0].text), data);
        } else {
            assert.equal(result.content[0].text, data);
            assert.doesNotMatch(data, /pieceID|dateNaissance|blacklist|notesperso/);
            if (format === 'csv') {
                assert.match(data, /"Léa, ""A"" <b>&"/);
                assert.match(data, /"'=FAKE\(\)"/);
            } else {
                assert.match(data, /&lt;b&gt;&amp;/);
                assert.doesNotMatch(data, /<b>/);
            }
        }
        const users = await call('data_list_users', { format });
        assert.match(JSON.stringify(users), /Bob/);
        const pending = await call('data_list_pending_orders', { format });
        assert.match(JSON.stringify(pending), /934/);
        scopes.delete('customers.read');
        const reduced = await call('data_list_pending_orders', { format });
        assert.doesNotMatch(JSON.stringify(reduced), /934|idcompteclient/);
        assert.match(JSON.stringify(reduced), /prixfinal/);
    }
    assert.ok(calls.every(c => c.path.startsWith('/api/partner/v1/')));
});

test('unverified text is never forwarded as an export and settings reject extra fields', async t => {
    const { call } = await fixture(t, ['customers.read', 'settings.read'], url =>
        url.pathname.endsWith('/customers') ? new Response(hidden, { headers: { 'Content-Type': 'text/csv' } })
            : { shopName: 'Demo', yavinSecret: hidden, prestaShopApiKey: hidden, ...extra });
    await call('data_list_clients', { format: 'csv' }, true);
    assert.deepEqual((await call('account_show_infos')).structuredContent, { shopName: 'Demo' });
});

test('hosted customer profiles and order blocks exclude unrequested or private data', async t => {
    const { call, scopes, calls } = await fixture(t, ['sales.read'], url => {
        if (url.pathname.endsWith('/orders/9')) return { data: {
            id: '9', archived: false, state: 'paid', preparation_status: 'ready', timezone: 'UTC', scheduled_at: null,
            version, allowed_transitions: [], history: [],
            customer: { id: 8, first_name: 'A', last_name: 'B', email: person.email, phone: '', ...extra },
            documents: [{ id: '9', type: 'invoice', reference: 'FAC1', issued_at: null, documents_path: hidden }],
        } };
        return { data: { id: 8, version, fields: { ...profile, ...extra, nom: 'Durand' },
            billing_address: { ville: 'Paris', ...profile }, delivery_address: { ...profile },
            delivery_same_as_billing: true, masked_fields: ['pieceID'] } };
    });
    await call('order_get', { orderID: 9, include: ['customer'] }, true);
    await call('order_get', { orderID: 9, include: ['documents'] }, true);
    assert.equal(calls.length, 0);
    const sale = await call('order_get', { orderID: 9 });
    assert.equal(sale.structuredContent.data.customer, undefined);
    scopes.add('customers.read');
    scopes.add('invoices.read');
    const order = await call('order_get', { orderID: 9, include: ['customer'] });
    assert.equal(order.structuredContent.data.customer.email, person.email);
    assert.equal(order.structuredContent.data.documents, undefined);
    const customer = await call('customer_get', { customerID: 8 });
    assert.deepEqual(customer.structuredContent.data.billing_address, { ville: 'Paris' });
    assert.deepEqual(customer.structuredContent.data.fields, { nom: 'Durand' });
});

test('hosted customer directory and write results project the same profile on replays', async t => {
    let response;
    const { call } = await fixture(t, ['customers.read', 'customers.write'], () => response);
    response = { data: [{
        ...person, datecreation: '', prenom: '', telephone: '', adresseligne1: '', adresseligne2: '',
        codepostal: '', ville: '', pays: '', numtva: '', rcs: '', codeBarre: '',
        smsaccord: '0', smsmarketingaccord: '0', emailaccord: '0', emailMarketingaccord: '0', Position: '',
    }], pagination: { next_cursor: null } };
    const result = await call('customer_list');
    assert.equal(result.structuredContent.data[0].nom, person.nom);
    for (const { name, args, payload } of writeCases.filter(c => c.name.startsWith('customer_'))) {
        response = structuredClone(payload);
        Object.assign(response.data.fields, profile, extra);
        Object.assign(response.data.billing_address, profile);
        Object.assign(response.data.delivery_address, profile);
        const saved = await call(name, args);
        assert.deepEqual(saved.structuredContent, payload);
        assert.deepEqual(JSON.parse(saved.content[0].text), payload);
    }
});

test('hosted order and customer writes reject public comments before any mutation', async t => {
    const { call, client, calls } = await fixture(t, ['sales.write', 'customers.read', 'customers.write'], () => ({}));
    const { tools } = await client.listTools();
    const input = name => tools.find(tool => tool.name === name).inputSchema.properties;
    for (const [name, params] of [['order_create', { items: [{ type: 'catalog', productId: '4' }] }],
        ['order_edit', { orderID: 456, payment: -2 }]]) {
        assert.equal(input(name).publicComment, undefined);
        await call(name, { ...params, publicComment: hidden, idempotencyKey: 'merchant-public-comment' }, true);
    }
    for (const { name, args } of writeCases.filter(c => c.name.startsWith('customer_'))) {
        assert.equal(input(name).fields.properties.commentaireadresse, undefined);
        await call(name, { ...args, fields: { ...args.fields, commentaireadresse: hidden } }, true);
    }
    assert.equal(calls.length, 0);
});

const merchantFile = () => ({
    open_url: 'https://test.invalid/oauth/merchant-file?ref=' + 'f'.repeat(160),
    expires_at: new Date(Date.now() + 240000).toISOString(),
});

test('hosted supplier PDFs and expense receipts require browser links and both permissions', async t => {
    let reply;
    const { call, calls, scopes } = await fixture(t, [], () => reply);
    for (const [tool, args, kind, scope, extraScope] of [
        ['purchase_order_pdf', { orderID: '42' }, 'purchase_order', 'purchase_orders.read', 'purchase_costs.read'],
        ['purchase_expense_attachment_get', { expenseID: 42 }, 'expense', 'expenses.read', 'expense_files.read'],
    ]) {
        scopes.clear();
        scopes.add(scope);
        const before = calls.length;
        await call(tool, args, true);
        assert.equal(calls.length, before);
        scopes.add(extraScope);
        const data = { kind, id: '42', ...merchantFile() };
        reply = { data: { ...data, filename: hidden, base64: hidden, file_ref: hidden, ...extra } };
        const result = await call(tool, args);
        assert.deepEqual(result.structuredContent, { data });
        assert.equal(result.content.length, 1);
        assert.equal(calls.at(-1).query.get('delivery'), 'browser');
        for (const value of [{ id: '41' }, { kind: 'other' }, { open_url: 'https://else.invalid/' },
            { open_url: data.open_url + '&foo=1' }, { expires_at: '2000-01-01T00:00:00Z' }]) {
            reply = { data: { ...data, ...value } };
            await call(tool, args, true);
        }
        reply = { data: { filename: hidden, base64: 'JVBERi0=', content_type: 'application/pdf', file_ref: hidden } };
        await call(tool, args, true);
        reply = new Response(hidden, { headers: { 'content-type': 'application/pdf' } });
        await call(tool, args, true);
    }
});

test('hosted customer exports return only browser links and part counts, preserving import previews', async t => {
    const id = 'a'.repeat(32);
    let response;
    const { call, calls } = await fixture(t, ['customers.read'], () => ({ data: response }));
    const result = 'get_async_operation_result';
    const args = { operationId: id, operationKind: 'export', operationType: 'customers' };
    const bytes = Buffer.from('nom,ville\r\nDemo,Paris\r\n');
    const file = { id, state: 'succeeded', filename: 'customers.csv', mediaType: 'text/csv',
        contentBase64: bytes.toString('base64'), sha256: createHash('sha256').update(bytes).digest('hex') };
    for (const part of [{}, { part: 2 }]) {
        response = { ...file, ...part };
        const denied = await call(result, { ...args, ...part }, true);
        assert.equal(JSON.stringify(denied).includes(file.contentBase64), false);
        response.customerProjection = 'contacts-v1';
        await call(result, { ...args, ...part }, true);
        const data = { id, state: 'succeeded', customerProjection: 'contacts-v1', format: 'csv', rows: 1, ...part, ...merchantFile() };
        response = { ...data, contentBase64: hidden, ...extra };
        const ok = await call(result, { ...args, ...part });
        assert.equal(calls.at(-1).query.get('delivery'), 'browser');
        assert.equal(ok.content.length, 1);
        assert.deepEqual(ok.structuredContent, data);
        response = { ...data, part: 7 };
        await call(result, { ...args, ...part }, true);
        response = { ...data, open_url: 'https://test.invalid/public.csv' };
        await call(result, { ...args, ...part }, true);
        response = { ...data, customerProjection: undefined };
        await call(result, { ...args, ...part }, true);
    }
    const parts = [1, 2].map(part => ({ part, size: 23, rows: 1 }));
    response = { id, state: 'succeeded', customerProjection: 'contacts-v1', format: 'jsonl', rows: 2,
        parts: parts.map(item => ({ ...item, ...extra })), ...extra };
    assert.deepEqual((await call(result, args)).structuredContent.parts, parts);
    response = { id, kind: 'export', type: 'customers', state: 'succeeded', format: 'jsonl',
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), expiresAt: null,
        summary: { parts, rows: 2, contentBase64: hidden }, ...extra };
    const status = await call('get_async_operation', args);
    assert.deepEqual(status.structuredContent.summary, { parts, rows: 2 });
    response = { id, state: 'partial', summary: {}, nextAfter: null, rows: [
        { before: { commentaireadresse: hidden }, after: { nom: 'Demo', commentaireadresse: hidden } },
    ] };
    const preview = await call(result, { ...args, operationKind: 'import' });
    assert.deepEqual(preview.structuredContent.rows, [{ before: {}, after: { nom: 'Demo' } }]);
    const before = calls.length;
    await call('prepare_customer_import', {
        contentBase64: Buffer.from('nom;"CommentaireAdresse"\nDemo;Example').toString('base64'),
        idempotencyKey: 'merchant-csv-comments',
    }, true);
    assert.equal(calls.length, before);
});

test('hosted mailbox only discloses metadata and private links for the requested item', async t => {
    const open_url = 'https://test.invalid/oauth/mailbox/message?ref=' + 'a'.repeat(200);
    const expires_at = new Date(Date.now() + 240000).toISOString();
    const msg = { id: 1, box: 'inbox', subject: hidden, from_email: hidden, text_body: hidden, html_body: hidden,
        folder_name: hidden, tracking: hidden, error_reason: hidden, ...extra };
    const detail = { ...msg, open_url, expires_at, attachment_count: 1,
        attachments: [{ id: 2, available: true, name: hidden, content_base64: hidden, download_url: hidden }] };
    let reply = { message: detail };
    let header;
    const { call, calls } = await fixture(t, ['mailbox.read', 'mailbox.write', 'mailbox.send'], (_, init) => {
        header = init.headers['X-Kash-Mailbox-Search'];
        return reply;
    });
    const args = { id: 1, box: 'inbox' };
    const result = await call('mailbox_get_message', args);
    assert.deepEqual(result.structuredContent.message.attachments, [{ id: 2, available: true }]);
    for (const change of [{ id: 3 }, { box: 'sent' }, { open_url: open_url + '&x=' + hidden },
        { open_url: open_url.replace('message', 'attachment') }, { open_url: undefined },
        { expires_at: new Date(0).toISOString() }, { read_at: hidden }]) {
        reply = { message: { ...detail, ...change } };
        await call('mailbox_get_message', args, true);
    }
    reply = new Response(hidden, { headers: { 'Content-Type': 'application/octet-stream' } });
    await call('mailbox_open_attachment', args, true);
    reply = { box: 'inbox', messages: [msg], total: 1, page: 1, pages: 1, per_page: 25, has_more: false };
    await call('mailbox_list_messages', { search: 'Été+test@example.test' });
    assert.equal(header, encodeURIComponent('Été+test@example.test'));
    assert.equal(calls.at(-1).query.has('search'), false);
    assert.equal(calls.at(-1).query.get('search_header'), '1');
    reply = { message: detail };
    await call('mailbox_update_message', { message_id: 1, read: true, idempotencyKey: 'privacy-mark-read-1' });
    reply = { folder_id: 1, message: hidden, name: hidden };
    await call('mailbox_create_folder', { name: 'Test', idempotencyKey: 'privacy-create-folder-1' });
    const before = calls.length;
    await call('mailbox_request_reply', { message_id: 1, body: open_url, request_key: 'd'.repeat(32) }, true);
    assert.equal(calls.length, before);
});
