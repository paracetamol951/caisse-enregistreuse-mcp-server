import { reportMetadata, withReportWidget } from './reportWidget.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';

// The only public resource besides the guides is a fixed, data-free template.
// A widget cannot trigger a tool or see a customer record, a receipt or a cost.
export const merchantDashboardUri = 'ui://kash-click/merchant-dashboard-v1.html';
const domain = 'https://mcp.kash.click';
const metadata = reportMetadata(domain,
    'Already displays the report, its period, metrics and interactive chart or table. Read-only, with local filters and no external action.');

export const merchantDashboard = {
    uri: merchantDashboardUri, name: 'kash-click-merchant-dashboard', metadata,
    async read() {
        const { merchantWidgetHtml } = await import('../resources/merchantWidget.js');
        return { contents: [{ uri: merchantDashboardUri, ...metadata, text: merchantWidgetHtml }] };
    },
};

export function withMerchantWidget(tool: Tool): Tool {
    return withReportWidget(tool, merchantDashboardUri);
}
