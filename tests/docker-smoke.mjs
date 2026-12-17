// Run explicitly with node --test tests/docker-smoke.mjs on a local Docker host.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';

const exec = promisify(execFile);
const docker = async (...args) => (await exec('docker', args, { windowsHide: true, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();

for (const buyer of [false, true]) {
    const file = buyer ? 'dockerfile.buyer' : 'dockerfile';
    test(file + ' starts unprivileged, serves health checks and drains on SIGTERM', async t => {
        const tag = 'kash-smoke-' + randomUUID();
        await docker('build', '-f', file, '-t', tag, '.');
        let id;
        t.after(async () => {
            if (id) await docker('rm', '-f', id);
            await docker('image', 'rm', tag);
        });
        // No published ports, upstream access or real credentials.
        const config = buyer ? [] : ['-e', 'MCP_KASH_OAUTH_SERVICE_TOKEN=' + 'x'.repeat(64)];
        id = await docker('run', '-d', '--network=none', '--health-interval=2s', '--health-start-period=60s', ...config, tag);
        assert.notEqual(await docker('exec', id, 'id', '-u'), '0');
        const until = Date.now() + 120000;
        let health;
        do {
            health = await docker('inspect', '--format', '{{.State.Health.Status}}', id);
            if (health === 'healthy') break;
            await wait(1000);
        } while (Date.now() < until);
        assert.equal(health, 'healthy');
        await docker('stop', '-t', '25', id);
        assert.equal(await docker('inspect', '--format', '{{.State.ExitCode}}', id), '0');
    });
}
