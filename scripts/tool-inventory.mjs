// Run after npm run build. Query only the local discovery interfaces, never shop data.
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { mountKashOAuthMcp } from '../build/support/kashOAuthMcp.js';

async function stdioNames(env) {
    const client = new Client({ name: 'kash-tool-inventory', version: '1' });
    try {
        await client.connect(new StdioClientTransport({
            command: process.execPath,
            args: [fileURLToPath(new URL('../build/stdio.js', import.meta.url))],
            env: { API_BASE: 'http://127.0.0.1:1', ...env },
            stderr: 'ignore',
        }));
        const { tools } = await client.listTools();
        if (!client.getInstructions()?.includes('kash://guide/start')) throw new Error('Missing STDIO instructions');
        const guide = await client.readResource({ uri: 'kash://guide/start' });
        const text = guide.contents[0].text;
        const publisher = !!env.KASH_PARTNER_OAUTH_ACCESS_TOKEN;
        if (text.includes('kash://guide/application') !== publisher ||
            text.includes('kash://guide/sales') === publisher ||
            text.includes('kash://guide/receiving') !== !!env.KASH_PARTNER_API_KEY) {
            throw new Error('STDIO guide does not match the selected profile');
        }
        return tools.map(tool => tool.name).sort();
    } finally {
        await client.close();
    }
}

async function oauthTools(url) {
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
            'MCP-Protocol-Version': '2025-11-25',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    if (!response.ok) throw new Error('Local tools/list failed with HTTP ' + response.status);
    const { result } = await response.json();
    if (result.nextCursor) throw new Error('Local OAuth tool discovery now requires pagination.');
    return result.tools.map(tool => ({
        name: tool.name,
        scopes: tool.securitySchemes.map(scheme => scheme.scopes),
        readOnly: tool.annotations?.readOnlyHint ?? null,
    })).sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

process.env.MCP_KASH_OAUTH_ISSUER = 'https://issuer.example';
process.env.MCP_KASH_OAUTH_RESOURCE = 'https://mcp.example/mcp';
process.env.MCP_KASH_OAUTH_SERVICE_TOKEN = 'x'.repeat(64);
const app = express();
mountKashOAuthMcp(app);
const local = app.listen(0, '127.0.0.1');
try {
    await once(local, 'listening');
    const base = 'http://127.0.0.1:' + local.address().port;
    const merchantOAuth = await oauthTools(base + '/mcp');
    const partnerOAuth = await oauthTools(base + '/mcp/partner');
    const legacy = { SHOPID: '1', APIKEY: 'example' };
    const stdio = await stdioNames(legacy);
    const managedStdio = await stdioNames({ ...legacy, KASH_PARTNER_API_KEY: 'kash_' + 'a'.repeat(64) });
    const partnerStdio = await stdioNames({
        KASH_PARTNER_OAUTH_ACCESS_TOKEN: 'kptest_' + 'a'.repeat(80),
        KASH_PARTNER_OAUTH_SHOP_ID: '1',
        KASH_PARTNER_OAUTH_ISSUER: 'http://127.0.0.1:1',
    });
    console.log(JSON.stringify({ merchantOAuth, partnerOAuth, stdio, managedStdio, partnerStdio }));
} finally {
    local.close();
}
