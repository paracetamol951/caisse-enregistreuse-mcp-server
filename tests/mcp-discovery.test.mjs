import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { start, rpc, protocols } from './buyer-http.mjs';

const origin = 'https://mcp.kash.click';
const registry = role => JSON.parse(readFileSync(new URL(
    role === 'merchant' ? '../server.json' : '../server.' + role + '.json', import.meta.url), 'utf8'));

test('The three public cards agree with the registry, landing page, routes and MCP identities', async t => {
    const management = await start(t, 'index', port => ({
        PORT: port, MCP_KASH_OAUTH_SERVICE_TOKEN: 'x'.repeat(64), MCP_KASH_OAUTH_ISSUER: 'https://issuer.example',
    }));
    const shopper = await start(t, 'buyer', port => ({ MCP_BUYER_PORT: port, MCP_BUYER_DIRECTORY_ORIGIN: 'http://127.0.0.1:1' }));
    const get = async (server, path, type) => {
        const response = await fetch(server.base + path);
        assert.equal(response.status, 200, path);
        assert.equal(response.headers.get('content-type').split(';')[0], type);
        assert.equal(response.headers.get('access-control-allow-origin'), '*');
        assert.equal(response.headers.get('cache-control'), 'public, max-age=3600');
        const head = await fetch(server.base + path, { method: 'HEAD' });
        assert.equal(head.status, 200);
        assert.equal(await head.text(), '');
        return response.text();
    };
    const catalogPath = '/.well-known/ai-catalog.json';
    const catalog = JSON.parse(await get(management, catalogPath, 'application/ai-catalog+json'));
    assert.equal(catalog.specVersion, '0.9');
    assert.equal(catalog.entries.length, 3);
    const home = await (await fetch(management.base)).text();
    assert.ok(home.includes(origin + catalogPath));
    const graph = JSON.parse(home.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])['@graph'];
    const list = graph.find(node => node['@type'] === 'WebPage').mainEntity;
    assert.equal(list['@type'], 'ItemList');
    assert.equal(list.itemListElement.length, 3);
    const llms = await get(management, '/llms.txt', 'text/plain');
    const robots = await get(management, '/robots.txt', 'text/plain');
    assert.ok(robots.includes('Sitemap: ' + origin + '/sitemap.xml'));
    const sitemap = await get(management, '/sitemap.xml', 'application/xml');
    assert.deepEqual([...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]), [origin + '/']);
    for (const [role, path, name, guide] of [
        ['merchant', '/mcp', 'kash-catalog', 'mcp/#mcp-access'],
        ['partner', '/mcp/partner', 'kash-partner-application', 'mcp_partner/'],
        ['buyer', '/mcp/buyer', 'kash-buyer', 'mcp_buyer/'],
    ]) {
        const [server, other] = role === 'buyer' ? [shopper, management] : [management, shopper];
        const entry = catalog.entries.find(e => e.identifier === 'urn:air:kash.click:mcp:' + name);
        assert.equal(entry.type, 'application/mcp-server-card+json');
        assert.ok(!('url' in entry));
        const card = JSON.parse(await get(server, path + '/server-card', entry.type));
        assert.deepEqual(card, entry.data);
        assert.equal((await fetch(other.base + path + '/server-card')).status, 404);
        assert.equal(card.name, 'click.kash/' + name);
        assert.ok(card.description.length > 0 && card.description.length <= 100);
        assert.equal(card.websiteUrl, 'https://kash.click/cash-register-software/' + guide);
        assert.deepEqual(card.remotes, [{ type: 'streamable-http', url: origin + path }]);
        assert.equal(card.$schema, 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json');
        assert.deepEqual(registry(role), { ...card, $schema: 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json' });
        const service = list.itemListElement.find(e => e.item.url === card.websiteUrl).item;
        assert.equal(service.availableChannel.serviceUrl, origin + path);
        assert.ok(llms.includes(card.websiteUrl) && llms.includes('`' + origin + path + '`'));
        for (const version of protocols) {
            const legacy = version === protocols[0];
            const reply = await rpc(server.base + path, version, legacy ? 'initialize' : 'server/discover');
            const { result } = await reply.json();
            const info = legacy ? result.serverInfo : result._meta['io.modelcontextprotocol/serverInfo'];
            assert.equal(info.name, name);
            assert.equal(info.version, card.version);
        }
    }
    assert.equal((await fetch(shopper.base + '/.well-known/oauth-protected-resource/mcp/buyer')).status, 404);
});
