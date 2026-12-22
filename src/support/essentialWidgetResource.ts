import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { ResourceNotFoundError, type Server } from '@modelcontextprotocol/server';
import { essentialResource } from './kashEssential.js';

// Only the self-contained template is public. Shop data arrives in the existing authenticated tool results.
export const essentialWidgetUri = 'ui://kash-essentiel/dashboard-v1.html';
const views = new Set(['business_overview', 'sales_compare', 'stock_recommendations', 'timeline_sales', 'report_sales_breakdown']);
const name = 'kash-essentiel-dashboard';
const domain = new URL(essentialResource).origin;
const mimeType = 'text/html;profile=mcp-app';
const metadata = {
    mimeType,
    _meta: {
        ui: {
            domain, prefersBorder: true,
            csp: { connectDomains: [], resourceDomains: [], frameDomains: [] },
        },
        'openai/widgetDomain': domain,
        'openai/widgetCSP': { connect_domains: [], resource_domains: [], frame_domains: [] },
        'openai/widgetDescription': 'Interactive read-only view of the current Kash Essentiel sales or inventory report.',
    },
};

export function withEssentialWidget(tool: Tool): Tool {
    if (!views.has(tool.name)) return tool;
    return {
        ...tool,
        _meta: {
            ...tool._meta,
            ui: { resourceUri: essentialWidgetUri, visibility: ['model'] },
            'openai/outputTemplate': essentialWidgetUri,
        },
    };
}

async function readWidget() {
    // Load the HTML only on an explicit read, never on a catalog request or in another MCP profile.
    const { essentialWidgetHtml } = await import('../resources/essentialWidget.js');
    return { contents: [{ uri: essentialWidgetUri, ...metadata, text: essentialWidgetHtml }] };
}

export function registerEssentialWidget(server: McpServer) {
    server.registerResource(name, essentialWidgetUri, metadata, readWidget);
}

export function registerModernEssentialWidget(server: Server) {
    server.setRequestHandler('resources/list', async () => ({
        resources: [{ uri: essentialWidgetUri, name, ...metadata }],
    }));
    server.setRequestHandler('resources/templates/list', async () => ({ resourceTemplates: [] }));
    server.setRequestHandler('resources/read', ({ params }) => {
        if (params.uri !== essentialWidgetUri) throw new ResourceNotFoundError(params.uri);
        return readWidget();
    });
}
