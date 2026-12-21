import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { buyerGuide } from '../build/buyer/guide.js';
import { guideInstructions, guidePages } from '../build/resources/guide.js';
import { asyncOperationScopes } from '../build/tools/asyncOperations.js';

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

test('Hosted merchant guides keep the same tasks and explain dates, permissions and personal approval in each language', () => {
    const original = process.env;
    try {
        const pages = lang => {
            process.env = { ...original, MCP_LANG: lang };
            return guidePages('merchantOAuth');
        };
        const en = pages('en');
        const fr = pages('fr-FR');
        const ids = list => list.map(page => [page.uri, page.name, page.mimeType]);
        assert.equal(en.length, 23);
        assert.deepEqual(ids(fr), ids(en));
        assert.equal(pages('de'), en);
        for (const [index, page] of en.entries()) {
            assert.notEqual(page.description, fr[index].description, page.uri);
            const tools = text => [...text.matchAll(/\x60([a-z0-9_]+)\x60/g)].map(match => match[1]);
            assert.deepEqual(tools(page.text), tools(fr[index].text), page.uri);
        }
        for (const [list, french] of [[en, false], [fr, true]]) {
            const topic = id => list.find(page => page.uri === 'kash://guide/' + id).text;
            assert.match(topic('start'), french ? /Choisir une tâche/ : /Choose a task/);
            assert.match(topic('start'), /idempotencyKey.*idempotency_key.*request_key/);
            assert.match(topic('shop'), /timezone.*business_day.*opening_time/);
            assert.match(topic('reports'), /360.*from=2026-11-25.*to=2026-11-25/);
            assert.match(topic('reports'), french ? /veille/ : /yesterday/);
            assert.match(topic('files'), /from=2026-11-25.*to=2026-11-26/);
            assert.match(topic('files'), /operationId.*operationKind.*operationType/);
            assert.match(topic('files'), /awaiting_confirmation.*previewToken/);
            assert.match(topic('files'), /nextAfter.*after.*null/);
            assert.match(topic('files'), /apply=true.*operationId.*previewToken.*templateVersion=2/);
            const grants = [...topic('files').matchAll(/(\w+) → (\w+\.read(?: \+ \w+\.read)*)/g)];
            assert.equal(grants.length, 8);
            for (const [, type, scopes] of grants) {
                assert.deepEqual(scopes.split(' + '), asyncOperationScopes('export_data_async', { type }), type);
            }
            assert.match(topic('sales'), /invoiceNumber.*orderID.*include=\["lines"\].*snapshot_version/);
            assert.match(topic('sales'), /set_quantity/);
            assert.match(topic('sales'), /confirmCustomerChange=true.*confirmWelcomeEmail=true/);
            assert.match(topic('sales'), /confirm_stock=true.*action=validate.*cash_register_id.*confirm_invoice=true/);
            assert.match(topic('payments'), french ? /partiel.*valide et numérote/ : /partial.*validates and numbers/);
            assert.match(topic('payments'), french ? /type 80 à 83/ : /type 80–83/);
            assert.match(topic('receiving'), /orderLineID.*purchase_orders\.read.*receipts\.write/);
            assert.match(topic('receiving'), /unitBuyingPriceHT.*purchaseCost/);
            assert.match(topic('documents'), /invoice_id.*accounting_transmissions\.read/);
            assert.doesNotMatch(topic('documents'), /across orders|date and transmission filters/);
            for (const id of ['documents', 'supplier-mail']) {
                assert.match(topic(id), /approval_url.*Kash.*10 minutes.*null/);
                assert.match(topic(id), /unknown/);
            }
            assert.match(topic('mailbox'), /mailbox\.send.*approval_url.*request_key/);
            assert.match(topic('mailbox'), /UTC.*to.*UTC/);
            assert.match(topic('agenda'), /42/);
            assert.match(topic('agenda'), /93/);
            assert.match(topic('delivery'), /confirm_stock=true/);
            assert.match(topic('timeline'), /register_ids=\[\].*confirmed=true/);
        }
    } finally { process.env = original; }
});

test('Agent entry points are readable UTF-8 and link to available task guides', () => {
    const pages = ['merchantOAuth', 'stdio', 'managedStdio', 'partner'].flatMap(guidePages);
    pages.push(...buyerGuide(true).pages);
    for (const file of ['README.md', 'SKILL.md', 'src/prompts/index.ts', 'src/resources/spec.ts',
        'src/resources/client-guide.ts', 'src/resources/catalog-guide.ts', 'src/resources/guide.ts',
        'src/resources/hostedMerchantGuide.ts', 'src/buyer/guide.ts', 'src/support/taskGuide.ts', 'doc/buyer-mcp.md',
        'doc/kash-essentiel.md', 'doc/release-catalogues.md']) {
        const content = readFileSync(file, 'utf8');
        assert.doesNotMatch(content, /[\0\uFFFD]/, file);
        for (const [, uri] of content.matchAll(/kash:\/\/guide\/([a-z-]+)/g)) {
            assert.ok(pages.some(page => page.uri === 'kash://guide/' + uri), file + ' points to missing topic ' + uri);
        }
        for (const [, path] of content.matchAll(/\]\(((?:doc\/)?[a-zA-Z-]+\.md)(?:#[^)]+)?\)/g)) {
            // Markdown links are relative to the referring page. Generated tool text uses the repository root.
            const base = file.endsWith('.md') ? dirname(file) : '.';
            assert.ok(existsSync(resolve(base, path)), file + ' links to missing file ' + path);
        }
    }
});
