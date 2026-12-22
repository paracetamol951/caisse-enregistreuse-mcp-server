import type { Tool } from '@modelcontextprotocol/sdk/types.js';

const views = new Set([
    'business_overview', 'sales_compare', 'product_performance', 'sales_patterns', 'stock_recommendations',
    'sales_summary', 'report_vat', 'report_sales_breakdown', 'timeline_sales',
]);

// A shared ui.domain must be a Claude sandbox hostname in Claude. These reports
// need no shared origin or storage. Keep the public HTTPS domain in ChatGPT's alias.
export function reportMetadata(domain: string, description: string) {
    return {
        mimeType: 'text/html;profile=mcp-app',
        _meta: {
            ui: {
                prefersBorder: true,
                csp: { connectDomains: [], resourceDomains: [], frameDomains: [] },
            },
            'openai/widgetDomain': domain,
            'openai/widgetCSP': { connect_domains: [], resource_domains: [], frame_domains: [] },
            'openai/widgetDescription': description,
        },
    };
}

export function withReportWidget(tool: Tool, resourceUri: string): Tool {
    if (!views.has(tool.name)) return tool;
    if (tool.annotations?.readOnlyHint !== true || tool.annotations.destructiveHint !== false || tool.annotations.openWorldHint !== false) {
        throw new Error('Only local read-only reports can be rendered');
    }
    return { ...tool, _meta: {
        ...tool._meta,
        ui: { resourceUri, visibility: ['model'] },
        'openai/outputTemplate': resourceUri,
    } };
}
