import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { devNull } from 'node:os';

const loopback = '127.0.0.1';

// The caller owns the children, including any that fail during startup.
export async function launch(processes, dir, file, name, options = {}) {
    if (!fs.existsSync(path.join(dir, file))) throw Error('Missing local entry point ' + file);
    const server = createServer().listen(0, loopback);
    await once(server, 'listening');
    const { port } = server.address();
    server.close();
    await once(server, 'close');
    const env = { NODE_ENV: 'production', MCP_LANG: name === 'essential' ? 'fr' : 'en',
        PORT: String(port), MCP_BUYER_PORT: String(port), ...options, DOTENV_CONFIG_PATH: devNull };
    for (const key of ['SystemRoot', 'TEMP', 'TMP', 'TMPDIR']) if (process.env[key]) env[key] = process.env[key];
    if (name === 'merchant') env.MCP_KASH_OAUTH_SERVICE_TOKEN = randomBytes(36).toString('base64url');
    if (name === 'essential') env.MCP_KASH_ESSENTIAL_SERVICE_TOKEN = randomBytes(36).toString('base64url');
    const child = spawn(process.execPath, ['--import', new URL('./loopback.mjs', import.meta.url).href, file], {
        cwd: dir, env, windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'],
    });
    processes.push(child);
    let failure;
    child.once('error', error => { failure = error; });
    const base = 'http://' + loopback + ':' + port;
    const end = Date.now() + 120000;
    while (Date.now() < end && !failure && child.exitCode === null && child.signalCode === null) {
        try {
            const r = await fetch(base + '/healthz', { signal: AbortSignal.timeout(1000), redirect: 'error' });
            const info = await r.json();
            if (r.ok && ['ok', 'ready'].includes(info.status)) return base;
        } catch { /* waiting for the listener */ }
        await pause(120);
    }
    if (failure) throw failure;
    throw Error('Local startup failed for ' + name);
}
