import type { Tool } from '@modelcontextprotocol/sdk/types.js';

// The only public resource besides the guides is a fixed, data-free template.
// A widget cannot trigger a tool or see a customer record, a receipt or a cost.
export const merchantDashboardUri = 'ui://kash-click/merchant-dashboard-v1.html';
const views = new Set([
    'business_overview', 'sales_compare', 'product_performance', 'sales_patterns', 'stock_recommendations',
    'sales_summary', 'report_vat', 'report_sales_breakdown', 'timeline_sales',
]);
const domain = 'https://mcp.kash.click';
const metadata = {
    mimeType: 'text/html;profile=mcp-app',
    _meta: {
        ui: {
            domain, prefersBorder: true,
            csp: { connectDomains: [], resourceDomains: [], frameDomains: [] },
        },
        'openai/widgetDomain': domain,
        'openai/widgetCSP': { connect_domains: [], resource_domains: [], frame_domains: [] },
        'openai/widgetDescription': 'Already displays the report, its period, metrics and interactive chart or table. Read-only, with local filters and no external action.',
    },
};
export const merchantDashboard = {
    uri: merchantDashboardUri, name: 'kash-click-merchant-dashboard', metadata,
    async read() {
        const { merchantWidgetHtml } = await import('../resources/merchantWidget.js');
        return { contents: [{ uri: merchantDashboardUri, ...metadata, text: merchantWidgetHtml }] };
    },
};

export function withMerchantWidget(tool: Tool): Tool {
    if (!views.has(tool.name)) return tool;
    if (tool.annotations?.readOnlyHint !== true || tool.annotations.destructiveHint || tool.annotations.openWorldHint) {
        throw new Error('Only local read-only reports can be rendered');
    }
    return { ...tool, _meta: {
        ...tool._meta,
        ui: { resourceUri: merchantDashboardUri, visibility: ['model'] },
        'openai/outputTemplate': merchantDashboardUri,
    } };
}
