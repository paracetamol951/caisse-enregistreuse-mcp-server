// node --import tsx scripts/audit-merchant.mjs [--live]
// Discovery only. No account, business operation or environment credential needed.
import express from 'express';
import { once } from 'node:events';
import { mountKashOAuthMcp } from '../src/support/kashOAuthMcp.ts';
import { writeFileSync, mkdirSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

async function list(url) {
    const tools = [];
    const cursors = new Set();
    let cursor;
    do {
        if (cursors.has(cursor)) throw Error('Repeated discovery cursor');
        cursors.add(cursor);
        const page = await listPage(url, cursor);
        tools.push(...page.tools);
        cursor = page.nextCursor;
    } while (cursor);
    return tools.sort((a,b) => a.name.localeCompare(b.name, 'en'));
}

async function listPage(url, cursor) {
    const response = await fetch(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60000),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
            'MCP-Protocol-Version': '2025-11-25' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { cursor } }),
    });
    if (!response.ok) throw Error('tools/list HTTP ' + response.status);
    const { result } = await response.json();
    if (!result?.tools?.length) throw Error('Incomplete discovery');
    return result;
}

Object.assign(process.env, {
    MCP_KASH_OAUTH_ISSUER: 'https://issuer.example',
    MCP_KASH_OAUTH_RESOURCE: 'https://mcp.example/mcp',
    MCP_KASH_OAUTH_SERVICE_TOKEN: 'x'.repeat(64),
});
const app = express();
mountKashOAuthMcp(app);
const local = app.listen(0, '127.0.0.1');
let tools;
try {
    await once(local, 'listening');
    tools = await list('http://127.0.0.1:' + local.address().port + '/mcp');
} finally { local.close(); }

const live = process.argv.includes('--live') ? await list('https://mcp.kash.click/mcp') : null;
const folder = new URL('../publication/', import.meta.url);
mkdirSync(folder, { recursive: true });
function audit(items, label) {
    const errors = [];
    const seen = new Set();
    const rows = ['tool;effect;external;idempotent;required_confirmation_field;required_retry_key;oauth_alternatives;output_schema;schema_bytes'];
    const totals = { read: 0, additive: 0, destructive: 0, external: 0, noOutputSchema: 0 };
    for (const t of items) {
        const { name, annotations: a = {}, inputSchema: input, securitySchemes: schemes } = t;
        const check = (ok, field) => { if (!ok) errors.push(name + ': ' + field); };
        check(/^[a-zA-Z0-9_-]{1,64}$/.test(name) && !seen.has(name), 'name');
        seen.add(name);
        check(t.title?.trim() && t.description?.trim(), 'title/description');
        check(input?.type === 'object', 'input');
        // Capability discovery needs an authenticated shop but no business scope.
        const capability = ['purchase_capabilities', 'shop_get_capabilities'].includes(name);
        check(schemes?.length && schemes.every(s => s.type === 'oauth2' && Array.isArray(s.scopes)
            && (s.scopes.length || capability)), 'oauth2');
        for (const key of ['readOnlyHint', 'destructiveHint', 'openWorldHint'])
            check(typeof a[key] === 'boolean', key);
        check(!(a.readOnlyHint && a.destructiveHint), 'contradictory hints');
        if (/^(export_.*_async|prepare_.*_import)$/.test(name)) check(!a.readOnlyHint, 'queued job');
        if (['order_dispatch','purchase_order_dispatch','purchase_reminder_send'].includes(name))
            check(a.openWorldHint && a.destructiveHint, 'outbound dispatch');
        if (name === 'purchase_order_receive') check(a.destructiveHint, 'stock and outstanding quantities');
        const effect = a.readOnlyHint ? 'read' : a.destructiveHint ? 'destructive' : 'additive';
        totals[effect]++;
        if (a.openWorldHint) totals.external++;
        if (!t.outputSchema) totals.noOutputSchema++;
        const required = input?.required ?? [];
        rows.push([name, effect, a.openWorldHint, a.idempotentHint,
            required.filter(k => /^(confirm|confirmed|apply)$/.test(k)).join('+'),
            required.filter(k => /^(idempotency_?key|request_key)$/i.test(k)).join('+'),
            schemes?.map(s => s.scopes?.join('+') || 'oauth2').join('|'), !!t.outputSchema,
            Buffer.byteLength(JSON.stringify(t))].join(';'));
    }
    writeFileSync(new URL(label + '.csv', folder), rows.join('\n') + '\n');
    console.log(label, items.length, totals, errors);
    return errors;
}
if (audit(tools, 'merchant-local').length) process.exitCode = 1;
if (live) {
    const issues = audit(live, 'merchant-live');
    const before = new Map(live.map(t => [t.name,t]));
    const drift = tools.filter(t => !isDeepStrictEqual(t,before.get(t.name))).map(t => t.name);
    const removed = live.filter(t => !tools.some(u => u.name === t.name)).map(t => t.name);
    console.log({ changedOrAdded: drift, removed });
    if (issues.length || drift.length || removed.length) process.exitCode = 2;
}
