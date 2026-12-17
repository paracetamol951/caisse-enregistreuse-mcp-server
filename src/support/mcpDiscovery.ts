import type { Express } from 'express';
import { version } from '../runtime.js';

// Public connection metadata only. The buyer image does not import either management registry.
export const mcpOrigin = 'https://mcp.kash.click';
const catalogPath = '/.well-known/ai-catalog.json';

function card(name: string, title: string, description: string, path: string, guide: string) {
    return {
        $schema: 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
        name: 'click.kash/' + name,
        title, description, version,
        websiteUrl: 'https://kash.click/cash-register-software/' + guide,
        repository: {
            url: 'https://github.com/paracetamol951/caisse-enregistreuse-mcp-server',
            source: 'github',
        },
        remotes: [{ type: 'streamable-http', url: mcpOrigin + path }],
    };
}

export const cards = {
    merchant: card('kash-catalog', 'Kash.click for merchants',
        'Manage sales, invoices, customers and inventory for one shop with merchant OAuth.',
        '/mcp', 'mcp/#mcp-access'),
    partner: card('kash-partner-application', 'Kash.click for partner applications',
        'Use partner OAuth token exchange to read a catalog and submit drafts for merchant approval.',
        '/mcp/partner', 'mcp_partner/'),
    buyer: card('kash-buyer', 'Kash.click for shoppers in France',
        'Browse public shops in France. Pilot OAuth adds personal orders and carts. Pay on the shop site.',
        '/mcp/buyer', 'mcp_buyer/'),
};

export const aiCatalog = {
    specVersion: '0.9',
    entries: Object.values(cards).map(data => ({
        identifier: 'urn:air:kash.click:mcp:' + data.name.split('/')[1],
        type: 'application/mcp-server-card+json',
        data,
    })),
};

function publish(app: Express, path: string, mediaType: string, body: string) {
    app.get(path, (_req, res) => {
        res.set({
            'Content-Type': mediaType + '; charset=utf-8',
            'Cache-Control': 'public, max-age=3600',
            'Access-Control-Allow-Origin': '*',
        }).send(body);
    });
}

export function mountCard(app: Express, role: keyof typeof cards) {
    const data = cards[role];
    publish(app, new URL(data.remotes[0].url).pathname + '/server-card',
        'application/mcp-server-card+json', JSON.stringify(data));
}

// Served by the landing page process. No discovery request contacts a shop or OAuth issuer.
export function mountDiscovery(app: Express) {
    publish(app, catalogPath, 'application/ai-catalog+json', JSON.stringify(aiCatalog));
    publish(app, '/llms.txt', 'text/plain', [
        '# Kash.click MCP', '',
        '> Choose one connection for the requested role. Read kash://guide/start and verify tools/list on that connection.',
        '', '## Connections', '',
        ...Object.values(cards).map(data =>
            '- [' + data.title + '](' + data.websiteUrl + '): ' + data.description + ' MCP URL `' + data.remotes[0].url + '`'),
        '', '## Discovery', '',
        '- [AI catalog](' + mcpOrigin + catalogPath + ')',
        '- [Authentication](https://kash.click/auth.md)', '',
    ].join('\n'));
    publish(app, '/robots.txt', 'text/plain', 'User-agent: *\nAllow: /\nDisallow: /healthz\nSitemap: ' + mcpOrigin + '/sitemap.xml\n');
    publish(app, '/sitemap.xml', 'application/xml',
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
        + '<url><loc>' + mcpOrigin + '/</loc></url></urlset>\n');
    mountCard(app, 'merchant');
    mountCard(app, 'partner');
}
