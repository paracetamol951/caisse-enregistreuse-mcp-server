import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import express from 'express';

test('STDIO keeps login and account creation credentials in the session', async (t) => {
    const loginKey = 'fake-login-key';
    const creationKey = 'fake-creation-key';
    const proof = 'fake-email-proof';
    const email = 'cashier@example.test';
    const otp = '123456';
    const challengeId = 'a'.repeat(32);
    const accountID = '73';
    const shopName = 'New Shop';
    const login = { name: 'auth_login_with_otp', arguments: { email, otp, challengeId, accountID } };
    const create = { name: 'account_create', arguments: { email, accountTitle: shopName } };
    const shopInfo = { name: 'account_show_infos', arguments: {} };
    const loginResponse = {
        success: true, SHOPID: '42', APIKEY: loginKey, result: loginKey, nested: { proof },
    };
    const creationResponse = {
        success: true, SHOPID: 87, APIKEY: creationKey, result: creationKey, nested: { proof },
    };
    let loginReply = loginResponse;
    let creationReply = creationResponse;
    const requests = [];
    const app = express();
    app.use(express.urlencoded({ extended: false }));
    app.post('/workers/getOTPForAccount.php', (req, res) => {
        assert.deepEqual({ ...req.body }, { email, accountID });
        res.json({ success: true, challengeId, expiresIn: 600 });
    });
    app.post('/workers/getAuthTokenWithOTP.php', (req, res) => {
        requests.push({ ...req.body });
        res.status(loginReply.success ? 200 : 401).json(loginReply);
    });
    app.post('/workers/addShop.php', (req, res) => {
        requests.push({ ...req.body });
        res.send(creationReply);
    });
    app.post('/workers/getShopInfos.php', (req, res) => {
        const authenticated = [loginResponse, creationResponse].some(
            ({ SHOPID, APIKEY }) => req.body.shopID === String(SHOPID) && req.body.key === APIKEY,
        );
        res.json(authenticated ? { shopID: req.body.shopID } : { success: false });
    });

    const service = app.listen(0, '127.0.0.1');
    t.after(() => new Promise((resolve, reject) => {
        service.close((error) => error ? reject(error) : resolve());
        service.closeAllConnections();
    }));
    await once(service, 'listening');

    const client = new Client({ name: 'stdio-auth-test', version: '1.0.0' });
    const transport = new StdioClientTransport({
        command: process.execPath,
        args: ['--import', 'tsx', 'src/stdio.ts'],
        env: { API_BASE: 'http://127.0.0.1:' + service.address().port, MCP_LANG: 'en' },
        stderr: 'pipe',
    });
    t.after(() => client.close());
    transport.stderr?.resume();
    await client.connect(transport);
    assert.equal(client.getServerVersion().version, (await import('../package.json', { with: { type: 'json' } })).default.version);

    const { tools } = await client.listTools();
    for (const { name } of [login, create]) {
        const description = tools.find((tool) => tool.name === name)?.description;
        assert.match(description, /shop ID and open the session/);
    }

    async function checkResult(call, { success, ...expected }) {
        const reply = await client.callTool(call);
        assert.equal(!!reply.isError, !success);
        const { result, ...fields } = reply.structuredContent;
        assert.deepEqual(fields, { success, ...expected });
        assert.ok(typeof result === 'string' && result.length > 0);
        assert.deepEqual(reply.content, [{ type: 'text', text: JSON.stringify(reply.structuredContent, null, 2) }]);
        for (const secret of [loginKey, creationKey, proof]) {
            assert.ok(!JSON.stringify(reply).includes(secret), 'MCP response contains confidential data');
        }
    }

    const requestedOtp = await client.callTool({ name: 'auth_request_otp', arguments: { email, accountID } });
    assert.deepEqual(requestedOtp.structuredContent, { success: true, challengeId, expiresIn: 600 });
    await checkResult(login, { success: true, SHOPID: '42' });
    assert.deepEqual((await client.callTool(shopInfo)).structuredContent, { shopID: '42' });

    loginReply = { success: false, code: 'invalid_otp', result: loginKey, emailProof: proof };
    await checkResult(login, { success: false, code: 'invalid_otp' });
    assert.deepEqual((await client.callTool(shopInfo)).structuredContent, { shopID: '42' });

    await checkResult(create, { success: true, SHOPID: 87 });
    assert.deepEqual((await client.callTool(shopInfo)).structuredContent, { shopID: '87' });

    creationReply = { success: true, SHOPID: '99', result: creationKey };
    await checkResult(create, { success: false, code: 'session_unavailable' });
    creationReply = 'This email is already registered, connect with your existing account';
    await checkResult(create, { success: false, code: 'account_already_exists' });
    creationReply = 'Unexpected upstream text containing ' + creationKey;
    await checkResult(create, { success: false, code: 'account_creation_failed' });
    assert.deepEqual((await client.callTool(shopInfo)).structuredContent, { shopID: '87' });

    assert.deepEqual(requests[0], { email, otp, challengeId, accountID });
    assert.deepEqual(requests[2], { email, accountTitle: shopName });
});

test('STDIO logout blocks both environment credentials until an explicit login', async t => {
    const calls = [];
    const key = 'example+key&secret=1';
    const app = express();
    app.use(express.urlencoded({ extended: false }));
    app.use((req, res) => {
        calls.push({ method: req.method, url: req.originalUrl, body: req.body, shop: req.query.idboutique });
        if (req.path === '/workers/getAuthTokenWithOTP.php') {
            return res.json({ success: true, SHOPID: '73', APIKEY: 'new-key' });
        }
        res.json({ data: [], pagination: { next_cursor: null } });
    });
    const service = app.listen(0, '127.0.0.1');
    await once(service, 'listening');
    const client = new Client({ name: 'logout-test', version: '1' });
    t.after(async () => { await client.close(); service.close(); });
    await client.connect(new StdioClientTransport({
        command: process.execPath, args: ['build/stdio.js'], stderr: 'ignore',
        env: { API_BASE: 'http://127.0.0.1:' + service.address().port, SHOPID: '42',
            APIKEY: key, KASH_PARTNER_API_KEY: 'kash_' + 'a'.repeat(64) },
    }));
    const call = (name, args = {}) => client.callTool({ name, arguments: args });
    const order = () => call('order_detail', { order_id: 1 });
    assert.ok(!(await order()).isError);
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].body.key, key);
    assert.equal(calls[0].url, '/workers/getOrder.php?idboutique=42&order_id=1');
    assert.ok(!(await call('product_list')).isError);
    assert.equal(calls.length, 2);
    for (let i = 0; i < 2; i++) {
        const before = calls.length;
        assert.ok((await call('auth_logout')).structuredContent.success);
        assert.equal((await order()).isError, true);
        assert.equal((await call('product_list')).isError, true);
        assert.equal((await call('account_show_infos')).isError, true);
        assert.equal(calls.length, before);
        assert.ok(!(await call('auth_login_with_otp', { email: 'user@example.test', accountID: '73',
            challengeId: 'a'.repeat(32), otp: '123456' })).isError);
        assert.ok(!(await order()).isError);
        assert.equal(calls.at(-1).shop, '73');
        assert.equal(calls.at(-1).body.key, 'new-key');
    }
});

test('legacy STDIO reports HTTP and business failures without returning private error bodies', async t => {
    let status = 503;
    let redirected = false;
    const app = express();
    app.all('/redirected', (_req, res) => { redirected = true; res.json({}); });
    app.use((_req, res) => {
        if (status === 307) return res.redirect(307, '/redirected');
        if (status === 502) return res.status(status).send('<html>PRIVATE</html>');
        res.status(status).json({ success: false, error: 'PRIVATE' });
    });
    const service = app.listen(0, '127.0.0.1');
    await once(service, 'listening');
    const client = new Client({ name: 'error-test', version: '1' });
    t.after(async () => { await client.close(); service.close(); });
    await client.connect(new StdioClientTransport({
        command: process.execPath, args: ['build/stdio.js'], stderr: 'ignore',
        env: { API_BASE: 'http://127.0.0.1:' + service.address().port, SHOPID: '42', APIKEY: 'example' },
    }));
    for (status of [503, 401, 403, 429, 502, 200, 307]) {
        for (const [name, args] of [['order_detail', { order_id: 1 }], ['data_list_clients', {}], ['account_show_infos', {}]]) {
            const result = await client.callTool({ name, arguments: args });
            assert.equal(result.isError, true, name + ' ' + status);
            assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
            if (status >= 400) assert.match(result.content[0].text, new RegExp('HTTP ' + status));
        }
    }
    assert.equal(redirected, false);
});
