import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFile, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { incremental, summarize } from '../ops/monitor/oauth.mjs';

const program = fileURLToPath(new URL('../ops/monitor/oauth.mjs', import.meta.url));
const marker = 'Kash MCP OAuth ';
const committed = marker + 'Essentiel committed (refresh_token, none)';
const rejected = marker + 'client rejected (missing_client_authentication)';
const claimed = marker + 'missing authentication (claimed Essentiel, refresh_token)';
const diagnostic = replay => marker + 'refresh ' + JSON.stringify({
    event: replay ? 'replay_rejected' : 'rotation_committed', request_started_us: 1000001, completed_us: 1000100,
    consent_revoked: replay, consent_ref: 'a'.repeat(24), lookup_started_us: 1000010, lookup_duration_us: 40,
    previous_refresh_expires_at_s: 2000, previous_refresh_revoked_at_s: replay ? 1 : null,
});
const run = (input, ...args) => spawnSync(process.execPath, [program, ...args], { input, encoding: 'utf8' });

test('OAuth commits are separated by listing and method across split PHP and systemd records', async () => {
    const report = await summarize([
        '[21-Dec-2026 22:12:07 Europe/Paris] Kash MCP O', 'Auth Essentiel committed (authorization_code, none)\r',
        '\n2026-12-21T22:13:59+0100 kash php-fpm8.5[12]: ' + committed + '\n',
        marker + 'Essentiel committed (refresh_token, private_key_jwt)\n',
        marker + 'merchant_cimd committed (authorization_code, private_key_jwt)\n',
        marker + 'merchant_provided committed (refresh_token, private_key_jwt)\n',
        diagnostic(false),
    ].map(chunk => Buffer.from(chunk)));
    assert.equal(report.status, 'observed');
    assert.deepEqual(report.committed.Essentiel.none, { authorization_code: 1, refresh_token: 1 });
    assert.deepEqual(report.committed.Essentiel.private_key_jwt, { authorization_code: 0, refresh_token: 1 });
    assert.equal(report.committed.merchant_cimd.private_key_jwt.authorization_code, 1);
    assert.equal(report.committed.merchant_provided.private_key_jwt.refresh_token, 1);
    assert.equal(report.essentiel_refresh_observed, true);
    assert.equal(report.unattributed.refresh.rotation_committed, 1);
    assert.doesNotMatch(JSON.stringify(report), /consent_ref|lookup_duration|aaaa|Europe|php-fpm/);
});

test('Claims are unverified supplemental diagnostics, never extra failures or confirmed renewals', async () => {
    const report = await summarize([[rejected, claimed, diagnostic(false)].join('\n')], 2);
    assert.equal(report.status, 'observed');
    assert.equal(report.unverified_missing_auth.Essentiel.refresh_token, 1);
    assert.equal(report.unattributed.client_rejected, 1);
    assert.equal(report.unattributed.reasons.missing_client_authentication, 1);
    assert.equal(report.essentiel_refresh_observed, false);
    assert.equal(report.committed.Essentiel.none.refresh_token, 0);
    assert.equal((await summarize([[rejected, rejected, claimed].join('\n')], 2)).status, 'alert');
});

test('Consent failures, PHP errors and replays are monitored without identifying any shop or registration', async () => {
    const failures = (marker + 'consent rejected (csrf, HTTP 403)\n').repeat(3);
    assert.equal((await summarize([failures])).status, 'alert');
    const report = await summarize([diagnostic(true)]);
    assert.equal(report.status, 'alert');
    assert.deepEqual(report.unattributed.refresh, { rotation_committed: 0, replay_rejected: 1, consent_revoked: 1 });
    assert.equal(report.essentiel_refresh_observed, false);
    assert.equal((await summarize([marker + 'client rejected (assertion_replay)'])).status, 'alert');
    const failure = await summarize([marker + 'failed (Internal\\SensitiveClass)']);
    assert.equal(failure.status, 'alert');
    assert.equal(failure.unattributed.failed, 1);
    assert.doesNotMatch(JSON.stringify(failure), /SensitiveClass/);
});

test('Quiet input and unparseable markers never produce a healthy OAuth verdict', async () => {
    assert.equal((await summarize([])).status, 'no_evidence');
    assert.equal((await summarize(['unrelated PHP warning'])).status, 'no_evidence');
    const record = diagnostic(true);
    const input = [
        'referrer ' + committed, committed + ' confidential', marker + 'client rejected (confidential)',
        marker + 'merchant_cimd committed (refresh_token, none)',
        marker + 'refresh {"event":"rotation_committed"}', record.slice(0, -1) + ',"event":"rotation_committed"}',
        'x'.repeat(4100) + committed, marker + 'Essentiel committed (authorization_code, none)',
    ];
    const report = await summarize([input.join('\n')]);
    assert.equal(report.status, 'incomplete');
    assert.equal(report.oversized, 1);
    assert.equal(report.malformed, 6);
    assert.equal(report.essentiel_refresh_observed, false);
    assert.equal(report.committed.Essentiel.none.authorization_code, 1);
    assert.doesNotMatch(JSON.stringify(report), /confidential|aaaa/);
});

test('OAuth monitoring CLI provides machine-readable status and fixed private error messages', () => {
    for (const [input, args, expected, status] of [
        ['', [], 0, 'no_evidence'], [committed, [], 0, 'observed'],
        [rejected, ['--threshold', '1'], 2, 'alert'],
        [marker + 'failed (PrivateExample)', [], 2, 'alert'],
        [committed + ' PrivateExample', [], 1, 'incomplete'],
        ['', ['--threshold', '0'], 1], ['', ['--PrivateExample'], 1],
    ]) {
        const result = run(input, '--prefiltered', ...args);
        assert.equal(result.status, expected);
        assert.doesNotMatch(result.stdout + result.stderr, /PrivateExample|Kash MCP OAuth/);
        if (status) assert.equal(JSON.parse(result.stdout).status, status);
        else assert.equal(result.stdout, '');
    }
    assert.equal(run(committed).status, 1);
});

async function fixture(t) {
    const root = await mkdtemp(join(tmpdir(), 'kash-health-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    return [join(root, 'php.log'), join(root, 'oauth.cursor')];
}

test('A cursor starts at EOF and reads each finished record only once, without storing content', async t => {
    const [file, cursor] = await fixture(t);
    await writeFile(file, committed + '\n' + 'unfinished');
    const initial = run('', '--file', file, '--cursor', cursor);
    assert.equal(initial.status, 0);
    assert.equal(JSON.parse(initial.stdout).cursor.initialized, true);
    assert.equal(JSON.parse(initial.stdout).status, 'no_evidence');
    await appendFile(file, ' old log line\n' + committed + '\r\n' + rejected);
    const report = await incremental(file, cursor);
    assert.equal(report.essentiel_refresh_observed, true);
    assert.equal(report.unattributed.client_rejected, 0);
    assert.equal((await incremental(file, cursor)).status, 'no_evidence');
    await appendFile(file, '\n');
    assert.equal((await incremental(file, cursor, 1)).status, 'alert');
    assert.equal((await incremental(file, cursor)).status, 'no_evidence');
    assert.deepEqual(Object.keys(JSON.parse(await readFile(cursor, 'utf8'))), ['type', 'source', 'offset', 'skip']);
    assert.doesNotMatch(await readFile(cursor, 'utf8'), /OAuth|committed|unfinished|\.log/);
});

test('Daily rotation consumes the unread suffix of the matching .1 and the new log exactly once', async t => {
    const [file, cursor] = await fixture(t);
    await writeFile(file, committed + '\n');
    await incremental(file, cursor);
    await appendFile(file, rejected + '\n' + committed + '\r\n');
    await rename(file, file + '.1');
    await writeFile(file, rejected + '\n' + committed + '\n' + claimed);
    const result = await incremental(file, cursor, 2);
    assert.deepEqual(result.cursor, { initialized: false, gap: false, backlog: false });
    assert.equal(result.committed.Essentiel.none.refresh_token, 2);
    assert.equal(result.unattributed.client_rejected, 2);
    assert.equal(result.status, 'alert');
    assert.equal(result.unverified_missing_auth.Essentiel.refresh_token, 0);
    await appendFile(file, '\n');
    const following = await incremental(file, cursor);
    assert.equal(following.unverified_missing_auth.Essentiel.refresh_token, 1);
    assert.equal(following.committed.Essentiel.none.refresh_token, 0);
    assert.equal((await incremental(file, cursor)).status, 'no_evidence');
});

test('Rotation never imports a different inode or splices a torn archived record into an active one', async t => {
    const [file, cursor] = await fixture(t);
    await writeFile(file, '');
    await incremental(file, cursor);
    await rename(file, file + '.2');
    await writeFile(file + '.1', committed + '\n');
    await writeFile(file, rejected + '\n');
    const mismatch = await incremental(file, cursor);
    assert.equal(mismatch.status, 'incomplete');
    assert.equal(mismatch.cursor.gap, true);
    assert.equal(mismatch.essentiel_refresh_observed, false);
    assert.equal(mismatch.unattributed.client_rejected, 1);
    await appendFile(file, committed);
    await rename(file, file + '.1');
    await writeFile(file, rejected + '\n');
    const torn = await incremental(file, cursor);
    assert.equal(torn.cursor.gap, true);
    assert.equal(torn.essentiel_refresh_observed, false);
    assert.equal(torn.unattributed.client_rejected, 1);
    assert.equal((await incremental(file, cursor)).status, 'no_evidence');
});

test('An archived backlog keeps its own cursor until the older records have been drained', async t => {
    const [file, cursor] = await fixture(t);
    await writeFile(file, '');
    await incremental(file, cursor);
    const head = committed + '\n';
    await appendFile(file, head + 'x'.repeat(8 * 1024 * 1024 - head.length - 1) + '\n' + rejected + '\n');
    await rename(file, file + '.1');
    await writeFile(file, claimed + '\n');
    const first = await incremental(file, cursor);
    assert.deepEqual(first.cursor, { initialized: false, gap: false, backlog: true });
    assert.equal(first.committed.Essentiel.none.refresh_token, 1);
    assert.equal(first.unattributed.client_rejected, 0);
    assert.equal(first.unverified_missing_auth.Essentiel.refresh_token, 0);
    const next = await incremental(file, cursor);
    assert.equal(next.status, 'observed');
    assert.equal(next.committed.Essentiel.none.refresh_token, 0);
    assert.equal(next.unattributed.client_rejected, 1);
    assert.equal(next.unverified_missing_auth.Essentiel.refresh_token, 1);
    assert.equal((await incremental(file, cursor)).status, 'no_evidence');
});

test('Both files share one byte budget without losing the first current record', async t => {
    const [file, cursor] = await fixture(t);
    await writeFile(file, '');
    await incremental(file, cursor);
    await appendFile(file, 'x'.repeat(8 * 1024 * 1024 - 6) + '\n');
    await rename(file, file + '.1');
    await writeFile(file, committed + '\n');
    const first = await incremental(file, cursor);
    assert.equal(first.cursor.backlog, true);
    assert.equal(first.essentiel_refresh_observed, false);
    assert.equal((await incremental(file, cursor)).essentiel_refresh_observed, true);
    assert.equal((await incremental(file, cursor)).status, 'no_evidence');
});

test('Missing archives and truncation explicitly mark a gap and leave a usable cursor', async t => {
    const [file, cursor] = await fixture(t);
    await writeFile(file, '');
    await incremental(file, cursor);
    await appendFile(file, committed + '\n');
    assert.equal((await incremental(file, cursor)).essentiel_refresh_observed, true);
    await rename(file, file + '.old');
    const saved = await readFile(cursor, 'utf8');
    await assert.rejects(incremental(file, cursor));
    assert.equal(await readFile(cursor, 'utf8'), saved);
    await writeFile(file, committed + '\n');
    const rotated = await incremental(file, cursor);
    assert.equal(rotated.status, 'incomplete');
    assert.equal(rotated.essentiel_refresh_observed, true);
    assert.equal(rotated.cursor.gap, true);
    await writeFile(file, '');
    assert.equal((await incremental(file, cursor)).cursor.gap, true);
    assert.equal((await incremental(file, cursor)).status, 'no_evidence');
    await writeFile(cursor, 'private unrelated file');
    const error = run('', '--file', file, '--cursor', cursor);
    assert.equal(error.status, 1);
    assert.doesNotMatch(error.stderr, /unrelated|php\.log|oauth\.cursor/);
    assert.equal(await readFile(cursor, 'utf8'), 'private unrelated file');
});

test('Bounded work catches up from a very long line without treating its suffix as a new record', async t => {
    const [file, cursor] = await fixture(t);
    await writeFile(file, '');
    await incremental(file, cursor);
    await appendFile(file, 'x'.repeat(8 * 1024 * 1024) + committed + '\n' + rejected + '\n');
    const first = await incremental(file, cursor);
    assert.equal(first.status, 'incomplete');
    assert.equal(first.cursor.backlog, true);
    const second = await incremental(file, cursor);
    assert.equal(second.cursor.backlog, false);
    assert.equal(second.essentiel_refresh_observed, false);
    assert.equal(second.unattributed.client_rejected, 1);
});
