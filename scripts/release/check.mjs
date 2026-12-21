import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { capture, reference, verify } from './catalogues.mjs';

const [input, dest] = process.argv.slice(2);
if (!input || process.argv.length > 4) throw Error('Usage: node scripts/release/check.mjs DIRECTORY|--public [NEW_REPORT.json]');
const processes = [];
const bases = {};
const loopback = '127.0.0.1';

async function launch(name, file) {
    const dir = path.join(path.resolve(input), name);
    if (!fs.existsSync(path.join(dir, file)) || fs.existsSync(path.join(dir, '.env'))) {
        throw Error('Expected an isolated runtime for ' + name);
    }
    const server = createServer().listen(0, loopback);
    await once(server, 'listening');
    const { port } = server.address();
    server.close();
    await once(server, 'close');
    const env = { NODE_ENV: 'production', MCP_LANG: name === 'essential' ? 'fr' : 'en',
        PORT: String(port), MCP_BUYER_PORT: String(port) };
    for (const key of ['SystemRoot', 'TEMP', 'TMP', 'TMPDIR']) if (process.env[key]) env[key] = process.env[key];
    if (name === 'merchant') env.MCP_KASH_OAUTH_SERVICE_TOKEN = randomBytes(36).toString('base64url');
    if (name === 'essential') env.MCP_KASH_ESSENTIAL_SERVICE_TOKEN = randomBytes(36).toString('base64url');
    const child = spawn(process.execPath, ['--import', new URL('./loopback.mjs', import.meta.url).href, file], {
        cwd: dir, env, windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'],
    });
    processes.push(child);
    bases[name] = 'http://' + loopback + ':' + port;
    const end = Date.now() + 120000;
    while (Date.now() < end && child.exitCode === null) {
        try {
            const r = await fetch(bases[name] + '/healthz', { signal: AbortSignal.timeout(1000), redirect: 'error' });
            const info = await r.json();
            if (r.ok && ['ok', 'ready'].includes(info.status)) return;
        } catch { /* waiting for the listener */ }
        await pause(120);
    }
    throw Error('Local startup failed for ' + name);
}

try {
    if (input !== '--public') {
        for (const [k, file] of Object.entries({ merchant: 'build/index.js', essential: 'build/essential.js',
            buyer: 'start.mjs', nearby: 'start.mjs' })) await launch(k, file);
    }
    const data = await capture(input === '--public' ? null : bases);
    if (dest) fs.writeFileSync(dest, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
    verify(data, reference());
    console.log('All five catalogues, instructions and guide pages match the approved reference on both protocols.');
} finally {
    for (const child of processes) if (child.exitCode === null) child.kill();
}
