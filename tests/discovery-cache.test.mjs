import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ToolDiscovery } from '../src/support/toolDiscovery.ts';

test('Cold discoveries share a build only within the same mount, profile, protocol and language', async t => {
    const cache = new ToolDiscovery();
    const previous = process.env.MCP_LANG;
    t.after(() => {
        if (previous === undefined) delete process.env.MCP_LANG;
        else process.env.MCP_LANG = previous;
    });
    process.env.MCP_LANG = 'fr';
    let builds = 0;
    const load = async () => ({ tools: [], build: ++builds });
    const read = (profile = 'merchantOAuth', version = '2026-07-28', mount = cache) =>
        mount.list(profile, version === '2026-07-28', version, undefined, load);
    const cold = await Promise.all(Array.from({ length: 10 }, () => read()));
    assert.equal(builds, 1);
    assert.ok(cold.every(value => value === cold[0]));
    assert.equal((await read('partner')).build, 2);
    assert.equal((await read('merchantOAuth', '2025-11-25')).build, 3);
    assert.equal((await read('merchantOAuth', '2025-06-18')).build, 4);
    assert.equal((await read(undefined, undefined, new ToolDiscovery())).build, 5);
    process.env.MCP_LANG = 'en';
    assert.equal((await read()).build, 6);
    process.env.MCP_LANG = 'fr';
    assert.equal((await read()).build, 1);
});

test('Failed discovery retries and arbitrary cursors or versions never populate the cache', async () => {
    const cache = new ToolDiscovery();
    let builds = 0;
    const read = (cursor, version = '2026-07-28') => cache.list('merchantOAuth', true, version, cursor, async () => {
        if (++builds === 1) throw new Error('registration failed');
        return { tools: [], build: builds, nextCursor: builds === 2 ? 'next' : undefined };
    });
    await assert.rejects(read(), /registration failed/);
    assert.equal((await read()).nextCursor, 'next');
    assert.equal((await read()).build, 3);
    assert.equal((await read('next')).build, 4);
    assert.equal((await read('next')).build, 5);
    assert.equal((await read(undefined, 'unknown')).build, 6);
    assert.equal((await read(undefined, 'unknown')).build, 7);
    assert.equal((await read()).build, 3);
});
