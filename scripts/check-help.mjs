// Read-only by default. Local MCP discovery only, with no business calls or registry uploads.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { profiles, protocols, reference, verify } from './release/catalogues.mjs';
import { releaseMetadata } from './release/runtime.mjs';
import { collectHelp } from './release/help-discovery.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
const json = file => JSON.parse(read(file));
const reviewed = join(root, 'scripts/release/help-reviewed.json');
const scopes = tool => tool.securitySchemes.filter(s => s.type === 'oauth2').map(s => s.scopes);
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const visual = tool => Boolean(tool._meta?.ui?.resourceUri);
const names = rows => rows.map(t => t.name).sort();

export function project(data) {
    const result = {};
    for (const [role, rows] of Object.entries(data.tools)) {
        const { url } = profiles[role === 'pilot' ? 'buyer' : role];
        assert.equal(new Set(names(rows)).size, rows.length, role + ' duplicate tool');
        result[role] = { url, tools: rows.map(t => {
            const properties = t.inputSchema.properties ?? {};
            return {
                name: t.name, scopes: scopes(t), readOnly: t.annotations.readOnlyHint, visual: visual(t),
                auth: t.securitySchemes.map(s => s.type),
                fields: Object.keys(properties), required: t.inputSchema.required ?? [],
                ...(t.name === 'search_shops' && { services: properties.service.enum }),
            };
        }) };
    }
    return { profiles: result };
}

// A release baseline can change independently. Require a separate, named review of the
// site when either language of an advertised tool changes, even in a Git-only checkout.
export function reviewIndex({ tools, translations }) {
    const index = {};
    for (const [role, rows] of Object.entries(tools)) {
        const other = new Map((translations[role] ?? []).map(t => [t.name, t]));
        if (['merchant', 'essential', 'partner'].includes(role)) {
            assert.deepEqual(names(translations[role]), names(rows), role + ' translations');
        }
        const byName = {};
        for (const tool of rows) {
            const translated = other.get(tool.name);
            if (role === 'pilot') {
                const isPublic = tools.buyer.some(t => t.name === tool.name);
                assert.deepEqual(tool.securitySchemes.map(s => s.type), [isPublic ? 'noauth' : 'oauth2'], 'pilot/' + tool.name);
            }
            if (translated) {
                const access = t => [t.securitySchemes, t.annotations.readOnlyHint, t.annotations.destructiveHint,
                    t.annotations.openWorldHint, t._meta?.ui, t.inputSchema.required];
                assert.deepEqual(access(tool), access(translated), role + '/' + tool.name + ' language-dependent access');
            }
            byName[tool.name] = digest([tool, translated]);
        }
        index[role] = byName;
    }
    return index;
}

export function checkReferences(data, index) {
    const expected = reference();
    // In a checkout all binaries read the shared package.json. Only the isolated
    // Essential package substitutes its own version. Check both versions explicitly.
    const essential = expected.essential[protocols[0]].server;
    assert.deepEqual(essential, releaseMetadata('essential'), 'Essential package metadata');
    essential.version = json(join(root, 'package.json')).version;
    verify(data.contracts, expected);
    const current = reviewIndex(data);
    if (index) {
        try {
            verify(current, index);
        } catch (error) {
            throw Error('Review the affected help pages and examples before recording a new review. ' + error.message);
        }
    }
    return current;
}

export function checkMarkdown(data, readme, release, essentialGuide) {
    const { tools } = data;
    for (const [role, spec] of Object.entries(profiles)) {
        const rows = tools[role];
        const count = rows.length;
        const reads = rows.filter(t => t.annotations.readOnlyHint).length;
        const row = readme.split('\n').find(line => line.split('|')[2]?.trim() === '`' + spec.url + '`');
        assert.equal(Number(row?.split('|')[4].trim().match(/^([0-9]+)\b/)?.[1]), count, 'README.md connection table / ' + role);
        if (role === 'essential') assert(row.includes(' ' + rows.filter(visual).length + ' dashboard views'),
            'README.md Essential dashboard count');
        if (role === 'buyer') assert(row.includes(tools.pilot.length + ' in total'), 'README.md shopper pilot count');
        const summary = '| ' + spec.runtime + ' | ' + spec.url + ' | ' + spec.route + ' | ' + count + ' dont ' + reads + ' |';
        assert(release.includes(summary), 'doc/release-catalogues.md / ' + role + ' expected ' + summary);
    }
    assert(essentialGuide.includes('`' + profiles.essential.url + '`') &&
        essentialGuide.includes('version ' + releaseMetadata('essential').version + '.'), 'doc/kash-essentiel.md URL or version');
    const documented = {};
    const lines = essentialGuide.split('## Interpréter')[0].split('\n');
    for (const line of lines.filter(l => l.startsWith('| '))) {
        const [, permission, entries] = line.split('|');
        for (const [, name] of entries.matchAll(/`([a-z_]+)`/g)) {
            assert(!Object.hasOwn(documented, name), 'Duplicate Essential tool ' + name);
            documented[name] = permission.match(/`([^`]+)`/)?.[1] ?? null;
        }
    }
    const expected = Object.fromEntries(tools.essential.map(t => [t.name, scopes(t)[0][0] ?? null]));
    assert.deepEqual(documented, expected, 'doc/kash-essentiel.md permissions');
    const visualTable = essentialGuide.split('## Affichages interactifs')[1]?.split('###')[0] ?? '';
    const widgets = [...visualTable.matchAll(/^\| [^|]+ \| `([a-z_]+)`/gm)].map(m => m[1]).sort();
    assert.deepEqual(widgets, names(tools.essential.filter(visual)), 'doc/kash-essentiel.md dashboard tools');
}

export function checkBuyerGuide(data, guide) {
    const { buyer, pilot, nearby } = data.tools;
    const label = 'doc/buyer-mcp.md';
    const tools = new Map(pilot.map(t => [t.name, t.inputSchema]));
    assert.deepEqual(names(nearby), names(buyer), label + ' public tools available on Nearby');
    assert(guide.includes(profiles.nearby.url.replace('https://', '')) && guide.includes(profiles.nearby.route),
        label + ' Nearby routes');
    for (const name of tools.keys()) assert(guide.includes('`' + name + '`'), label + ' missing ' + name);
    const examples = new Set();
    for (const [, name, value] of guide.matchAll(/^\| `([a-z][a-z0-9_]+)` \| `([^`]+)`/gm)) {
        const tool = tools.get(name);
        const context = label + ' / ' + name;
        assert(tool, context + ' unknown tool');
        if (!value.startsWith('{')) {
            assert(Object.hasOwn(tool.properties, value), context + ' unknown field ' + value);
            continue;
        }
        let args;
        try { args = JSON.parse(value); } catch { throw Error(context + ' invalid example JSON'); }
        for (const key of tool.required ?? []) assert(Object.hasOwn(args, key), context + ' missing ' + key);
        for (const [key, argument] of Object.entries(args)) {
            assert(Object.hasOwn(tool.properties, key), context + ' unknown field ' + key);
            const allowed = tool.properties[key].enum;
            if (allowed) assert(allowed.includes(argument), context + ' unsupported ' + key);
        }
        examples.add(name);
    }
    for (const t of buyer) assert(examples.has(t.name), label + ' missing public example for ' + t.name);
}

export function checkEssential(data, documentation) {
    const english = new Map(data.translations.essential.map(t => [t.name, t]));
    assert.deepEqual(Object.keys(documentation).sort(), names(data.tools.essential), 'mcp_essential.json tools');
    for (const tool of data.tools.essential) {
        const label = 'mcp_essential.json / ' + tool.name;
        const entry = documentation[tool.name];
        assert.deepEqual(entry.title, { fr: tool.title, en: english.get(tool.name).title }, label + ' title');
        assert.deepEqual(scopes(tool), [entry.permission === null ? [] : [entry.permission]], label + ' permission');
        assert.equal(entry.visual, visual(tool), label + ' dashboard');
        for (const field of ['example', 'note']) {
            const text = entry[field];
            assert(text?.fr?.trim() && text.en?.trim() && text.fr !== text.en, label + ' ' + field);
        }
    }
}

function run(binary, args, cwd, payload) {
    try {
        const out = execFileSync(binary, args, { cwd, windowsHide: true, encoding: 'utf8', timeout: 90000,
            input: payload && JSON.stringify(payload), stdio: ['pipe', 'pipe', 'pipe'] });
        if (out.trim()) console.log(out.trim());
    } catch (error) {
        throw Error(args.join(' ') + '\n' + (error.stdout || '') + (error.stderr || error.message));
    }
}

export function checkSite(data, siteDir) {
    const php = process.env.KASH_PHP_BINARY || (process.platform === 'win32' ? 'C:/php8.5.12/php.exe' : 'php');
    run(php, ['-r', 'if (PHP_MAJOR_VERSION !== 8 || PHP_MINOR_VERSION !== 5) {fwrite(STDERR,"PHP 8.5 required");exit(1);}'], siteDir);
    run(process.execPath, ['scripts/sync-merchant-help.mjs', '--stdin'], siteDir,
        { fr: data.translations.merchant, en: data.tools.merchant });
    checkEssential(data, json(join(siteDir, 'includes/help/mcp_essential.json')));
    run(php, ['-d', 'short_open_tag=1', 'tests/help_mcp_contract_test.php'], siteDir, project(data));
    run(php, ['-d', 'short_open_tag=1', 'scripts/sync-api-help.php', '--mcp-only'], siteDir);
}

export function sitePath(explicit) {
    const config = join(root, '.mcp-help.local.json');
    if (explicit === undefined && process.env.KASH_HELP_DIR === undefined && !existsSync(config)) return null;
    const value = explicit ?? process.env.KASH_HELP_DIR ?? json(config).siteDir;
    assert(typeof value === 'string' && value.trim(), 'Missing PHP checkout path');
    const dir = resolve(value);
    assert(existsSync(join(dir, 'tests/help_mcp_contract_test.php')), 'Missing Kash.click help checker in ' + dir);
    return dir;
}

export async function checkHelp({ siteDir, record = false } = {}) {
    const site = sitePath(siteDir);
    if (record && !site) throw Error('A PHP checkout is required to record a documentation review with --record-review');
    const data = await collectHelp();
    checkMarkdown(data, read(join(root, 'README.md')), read(join(root, 'doc/release-catalogues.md')), read(join(root, 'doc/kash-essentiel.md')));
    checkBuyerGuide(data, read(join(root, 'doc/buyer-mcp.md')));
    if (site) checkSite(data, site);
    else console.log('Git-only mode. PHP guides not rendered. Set KASH_HELP_DIR or pass --site-dir to check the site.');
    run(process.execPath, ['scripts/sync-mcp-discovery.mjs', ...(site ? ['--site-dir', site] : [])], root);
    const index = checkReferences(data, record ? null : json(reviewed));
    if (record) writeFileSync(reviewed, JSON.stringify(index, null, 2) + '\n');
    console.log('MCP documentation verified. Five hosted catalogues, two protocols and the shopper pilot. ' +
        (record ? 'Updated help-reviewed.json. Review the diff before committing.' : 'No documents written.'));
    return data;
}

if (import.meta.main ?? (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
    const { values } = parseArgs({ options: { 'site-dir': { type: 'string' }, 'record-review': { type: 'boolean' } } });
    try {
        await checkHelp({ siteDir: values['site-dir'], record: values['record-review'] });
    } catch (error) {
        console.error('MCP documentation failed:', error.message);
        process.exitCode = 1;
    }
}
