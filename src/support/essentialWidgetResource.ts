import { reportMetadata, withReportWidget } from './reportWidget.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { ResourceNotFoundError, type Server } from '@modelcontextprotocol/server';
import { essentialResource } from './kashEssential.js';

// Only the self-contained template is public. Shop data arrives in the existing authenticated tool results.
export const essentialWidgetUri = 'ui://kash-essentiel/dashboard-v1.html';
const name = 'kash-essentiel-dashboard';
const domain = new URL(essentialResource).origin;
const metadata = reportMetadata(domain,
    'Interactive read-only view of the current Kash Essentiel sales or inventory report.');

export function withEssentialWidget(tool: Tool): Tool {
    return withReportWidget(tool, essentialWidgetUri);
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
