import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';

// Use the actual compiled entry points, without any local credentials or .env file.
export const cleanEnv = { SystemRoot: process.env.SystemRoot, DOTENV_CONFIG_PATH: 'tests/nonexistent-buyer.env' };
export const buyerPath = '/mcp/buyer';
export const protocols = ['2025-11-25', '2026-07-28'];

export async function start(t, entry, config) {
    const probe = createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const port = String(probe.address().port);
    await new Promise(resolve => probe.close(resolve));

    const child = spawn(process.execPath, ['build/' + entry + '.js'], {
        cwd: new URL('../', import.meta.url),
        env: { ...cleanEnv, ...config(port) }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    let logs = '';
    child.stderr.on('data', chunk => { logs += chunk; });
    const exited = once(child, 'exit');
    async function stop() {
        if (child.exitCode === null && child.signalCode === null) child.kill();
        await exited;
    }
    t.after(stop);
    await Promise.race([
        once(child.stdout, 'data', { signal: AbortSignal.timeout(60000) }),
        exited.then(() => { throw new Error('Unexpected shutdown of ' + entry + ': ' + logs); }),
    ]);
    return { base: 'http://127.0.0.1:' + port, stop };
}

export function rpc(url, version, method, params = {}, headers = {}) {
    const modern = version === '2026-07-28';
    const clientInfo = { name: 'isolation-test', version: '1' };
    if (method === 'initialize') params = { protocolVersion: version, capabilities: {}, clientInfo };
    if (modern) params = { ...params, _meta: {
        'io.modelcontextprotocol/protocolVersion': version,
        'io.modelcontextprotocol/clientInfo': clientInfo,
        'io.modelcontextprotocol/clientCapabilities': {},
    } };
    return fetch(url, {
        method: 'POST', signal: AbortSignal.timeout(10000),
        headers: {
            'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
            'MCP-Protocol-Version': version,
            ...(modern && { 'Mcp-Method': method }),
            ...(modern && method === 'tools/call' && { 'Mcp-Name': params.name }),
            ...headers,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
}
