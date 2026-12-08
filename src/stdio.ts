import { partnerApplicationMode } from './support/partnerApplicationMode.js';

async function main() {
    if (!partnerApplicationMode()) {
        const { startApiKeyStdio } = await import('./stdioApiKey.js');
        await startApiKeyStdio();
        return;
    }

    const [{ McpServer }, { StdioServerTransport }, { registerPartnerApplicationTools }] = await Promise.all([
        import('@modelcontextprotocol/sdk/server/mcp.js'),
        import('@modelcontextprotocol/sdk/server/stdio.js'),
        import('./tools/partnerApplications.js'),
    ]);
    const server = new McpServer({ name: 'kash-partner-application', version: '1.0.0' });
    registerPartnerApplicationTools(server);
    await server.connect(new StdioServerTransport());
}

process.on('unhandledRejection', (err: any) => {
    process.stderr.write(`[caisse][fatal] UnhandledRejection: ${err?.stack || err}\n`);
});
process.on('uncaughtException', (err) => {
    process.stderr.write(`[caisse][fatal] UncaughtException: ${err?.stack || err}\n`);
});

main().catch((err) => {
    process.stderr.write(`[caisse][fatal] main() failed: ${err?.stack || err}\n`);
    process.exit(1);
});
