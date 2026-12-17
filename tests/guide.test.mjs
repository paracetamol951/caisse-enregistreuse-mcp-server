import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { buyerGuide } from '../build/buyer/guide.js';
import { guideInstructions, guidePages } from '../build/resources/guide.js';

test('Each task guide covers exactly the tools registered on its connection', () => {
    const inventory = JSON.parse(execFileSync(process.execPath, ['scripts/tool-inventory.mjs'], { encoding: 'utf8' }));
    const deferred = ['inventory_movements', 'inventory_movements.material', 'inventory_count_preview', 'inventory_count_create', 'inventory_adjust'];
    for (const [connection, live] of Object.entries(inventory)) {
        const registered = live.map(t => typeof t === 'string' ? t : t.name);
        assert.deepEqual(registered.filter(name => deferred.includes(name)), [], connection);
        if (connection === 'managedStdio' || connection === 'merchantOAuth') {
            for (const name of ['inventory_balances', 'stock_receive', 'purchase_order_receive', 'purchase_direct_receive']) {
                assert.ok(registered.includes(name), connection + ' missing ' + name);
            }
        }
        const profile = connection.startsWith('partner') ? 'partner' : connection;
        const [start, ...topics] = guidePages(profile);
        assert.equal(start.uri, 'kash://guide/start');
        assert.ok(guideInstructions(profile).includes(start.uri));
        assert.deepEqual([...start.text.matchAll(/\((kash:\/\/guide\/[a-z-]+)\)/g)].map(m => m[1]), topics.map(page => page.uri));
        assert.equal(new Set(topics.map(page => page.uri)).size, topics.length);
        const tools = topics.flatMap(page => {
            const names = [...page.text.matchAll(/\x60([a-z0-9_]+)\x60/g)].map(m => m[1]);
            assert.ok(names.length, connection + ' empty topic ' + page.uri);
            return names;
        });
        assert.deepEqual(tools.sort(), registered.sort(), connection);
    }

    const readme = readFileSync('README.md', 'utf8');
    const base = inventory.stdio;
    const managedOnly = inventory.managedStdio.filter(name => !base.includes(name));
    const hosted = inventory.merchantOAuth.map(t => t.name);
    const rows = [...readme.matchAll(/^\| [^|]+ \| ([^|]+) \| (Both|OAuth|STDIO) \|$/gm)];
    const listed = profile => rows.filter(([, , label]) => label === 'Both' || label === profile)
        .flatMap(([, names]) => [...names.matchAll(/\x60([a-z0-9_]+)\x60/g)].map(m => m[1]));
    assert.deepEqual(listed('STDIO').sort(), base.slice().sort(), 'Base STDIO table');
    assert.deepEqual([...listed('OAuth'), ...managedOnly].sort(), hosted.sort(), 'OAuth table');
    assert.ok(readme.includes(base.length + ' base tools, plus ' + managedOnly.length));
    assert.ok(readme.includes('| ' + hosted.length + ', including'));
    assert.ok(readme.includes('| ' + inventory.partnerOAuth.length + ' tools for the application'));
});

test('Agent entry points are readable UTF-8 and link to available task guides', () => {
    const pages = ['merchantOAuth', 'stdio', 'managedStdio', 'partner'].flatMap(guidePages);
    pages.push(...buyerGuide(true).pages);
    for (const file of ['README.md', 'SKILL.md', 'src/prompts/index.ts', 'src/resources/spec.ts',
        'src/resources/client-guide.ts', 'src/resources/catalog-guide.ts', 'src/resources/guide.ts',
        'src/buyer/guide.ts', 'src/support/taskGuide.ts', 'doc/buyer-mcp.md']) {
        const content = readFileSync(file, 'utf8');
        assert.doesNotMatch(content, /[\0\uFFFD]/, file);
        for (const [, uri] of content.matchAll(/kash:\/\/guide\/([a-z-]+)/g)) {
            assert.ok(pages.some(page => page.uri === 'kash://guide/' + uri), file + ' points to missing topic ' + uri);
        }
        for (const [, path] of content.matchAll(/\]\(((?:doc\/)?[a-zA-Z-]+\.md)(?:#[^)]+)?\)/g)) {
            assert.ok(existsSync(path), file + ' links to missing file ' + path);
        }
    }
});
