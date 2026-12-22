// Run --file <PHP log> --cursor <private path> every 15 min, with no overlapping workers.
// Or --prefiltered with one bounded time window on stdin (journalctl -o cat / short-iso).
// Exit 0: observed or quiet, 1: collection/format problem, 2: alert. Never persist or print a log line.
import { constants } from 'node:fs';
import { open, rename, unlink } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

const marker = 'Kash MCP OAuth ';
const journalPrefix = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:?\d\d) [\w.-]+ [\w.@-]+(?:\[\d+\])?: /;
const phpPrefix = /^\[\d\d-[A-Za-z]{3}-\d{4} \d\d:\d\d:\d\d(?:\.\d{1,6})? [\w+:/.-]+\] /;
const commit = /^(Essentiel|merchant_cimd|merchant_provided) committed \((authorization_code|refresh_token), (none|private_key_jwt)\)$/;
const claim = /^missing authentication \(claimed (Essentiel|merchant_cimd|merchant_provided), (authorization_code|refresh_token)\)$/;
const consent = /^consent rejected \((request|origin|session|profile|csrf|decision|grant), HTTP [45]\d\d\)$/;
const reasons = new Set([
    'missing_client_authentication', 'client_credentials_rejected', 'multiple_client_authentication_methods',
    'public_method_unavailable', 'registration_disabled', 'oauth_server', 'assertion_client_id',
    'assertion_parameters', 'assertion_format', 'assertion_header', 'assertion_identity', 'assertion_audience',
    'assertion_audience_token_endpoint', 'assertion_audience_trailing_slash', 'assertion_time', 'assertion_id',
    'assertion_signature', 'assertion_key_id', 'assertion_public_key', 'assertion_encoding', 'assertion_replay',
]);

// Keep a fixed memory bound even when a non-OAuth line in a mixed PHP log is very long.
async function* lines(stream) {
    let tail = '';
    let oversized = false;
    for await (const chunk of stream) {
        const parts = chunk.toString().split('\n');
        for (const [i, part] of parts.entries()) {
            if (i > 0) {
                yield oversized ? null : tail.replace(/\r$/, '');
                tail = '';
                oversized = false;
            }
            if (!oversized) {
                tail += part;
                if (tail.length > 4096) {
                    oversized = tail.includes(marker);
                    if (!oversized) tail = tail.slice(-marker.length);
                }
            }
        }
    }
    if (oversized || tail) yield oversized ? null : tail.replace(/\r$/, '');
}

function refresh(raw, stats) {
    // The second log from logRefresh() covers all registrations. No listing can be inferred
    // from it, even when it immediately follows a listing-specific commit.
    let event;
    try { event = JSON.parse(raw); } catch { return false; }
    if (!event || !['rotation_committed', 'replay_rejected'].includes(event.event)
        || typeof event.consent_revoked !== 'boolean' || typeof event.consent_ref !== 'string'
        || !/^[a-f0-9]{24}$/.test(event.consent_ref)
        || !['request_started_us', 'completed_us', 'lookup_started_us', 'lookup_duration_us', 'previous_refresh_expires_at_s']
            .every(k => Number.isSafeInteger(event[k]) && event[k] >= 0)
        || Object.keys(event).length !== 9 || JSON.stringify(event) !== raw) return false;
    if (event.event === 'rotation_committed') {
        if (event.consent_revoked || event.previous_refresh_revoked_at_s !== null) return false;
    } else if (!Number.isSafeInteger(event.previous_refresh_revoked_at_s)) return false;
    stats[event.event]++;
    if (event.consent_revoked) stats.consent_revoked++;
    return true;
}

function collect(message, report) {
    let match = commit.exec(message);
    if (match) {
        const [, listing, operation, method] = match;
        if (method === 'none' && listing !== 'Essentiel') return false;
        report.committed[listing][method][operation]++;
        return true;
    }
    // This marker is supplemental to client_rejected. A claim is not a verified identity.
    match = claim.exec(message);
    if (match) {
        report.unverified_missing_auth[match[1]][match[2]]++;
        return true;
    }
    const shared = report.unattributed;
    if (message.startsWith('refresh ')) return refresh(message.slice(8), shared.refresh);
    match = /^client rejected \(([a-z_]+)\)$/.exec(message);
    if (match && reasons.has(match[1])) {
        shared.client_rejected++;
        const counts = shared.reasons;
        counts[match[1]] = (counts[match[1]] ?? 0) + 1;
    } else if (consent.test(message)) shared.consent_rejected++;
    else if (/^failed \([A-Za-z_][\w\\]*\)$/.test(message)) shared.failed++;
    else return false;
    return true;
}

const counts = () => ({ authorization_code: 0, refresh_token: 0 });
export async function summarize(stream, threshold = 3) {
    if (!Number.isSafeInteger(threshold) || threshold < 1) throw new RangeError('Invalid threshold');
    const report = {
        status: 'no_evidence', threshold, malformed: 0, oversized: 0,
        committed: {
            Essentiel: { none: counts(), private_key_jwt: counts() },
            merchant_cimd: { private_key_jwt: counts() }, merchant_provided: { private_key_jwt: counts() },
        },
        unverified_missing_auth: { Essentiel: counts(), merchant_cimd: counts(), merchant_provided: counts() },
        unattributed: {
            client_rejected: 0, reasons: {}, consent_rejected: 0, failed: 0,
            refresh: { rotation_committed: 0, replay_rejected: 0, consent_revoked: 0 },
        },
    };
    for await (const line of lines(stream)) {
        if (line === null) { report.oversized++; continue; }
        if (!line.includes(marker)) continue;
        const text = line.replace(journalPrefix, '').replace(phpPrefix, '');
        if (text.startsWith(marker) && collect(text.slice(marker.length), report)) report.status = 'observed';
        else report.malformed++;
    }
    const { Essentiel } = report.committed;
    report.essentiel_refresh_observed = Essentiel.none.refresh_token + Essentiel.private_key_jwt.refresh_token > 0;
    const u = report.unattributed;
    if (report.malformed || report.oversized) report.status = 'incomplete';
    if (u.failed || u.refresh.replay_rejected || u.reasons.assertion_replay
        || u.client_rejected >= threshold || u.consent_rejected >= threshold) report.status = 'alert';
    return report;
}

// Cursors contain positions only. Reject symlinks, non-regular files and unknown cursor formats.
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
async function position(path) {
    let file;
    try { file = await open(path, readFlags); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > 512) throw new Error();
        const data = JSON.parse(await file.readFile('utf8'));
        if (data.type !== 'kash-oauth-v1' || !/^\d+:\d+$/.test(data.source)
            || !Number.isSafeInteger(data.offset) || data.offset < 0 || typeof data.skip !== 'boolean') throw new Error();
        return data;
    } finally { await file.close(); }
}

async function advance(path, next) {
    const tmp = path + '.' + randomUUID();
    const file = await open(tmp, 'wx', 0o600);
    try {
        try { await file.writeFile(JSON.stringify(next) + '\n'); }
        finally { await file.close(); }
        await rename(tmp, path);
    } catch (error) {
        await unlink(tmp).catch(() => {});
        throw error;
    }
}

const limit = 8 * 1024 * 1024;
async function snapshot(file) {
    const stat = await file.stat({ bigint: true });
    const size = Number(stat.size);
    if (!stat.isFile() || !Number.isSafeInteger(size)) throw new Error();
    return { source: stat.dev + ':' + stat.ino, size };
}

async function readWindow(file, { source, size }, start, skip, budget) {
    const chunk = Buffer.alloc(Math.min(budget.remaining, size - start));
    // Reserve the read before I/O, including a partial read if the archive is truncated concurrently.
    budget.remaining -= chunk.length;
    if (chunk.length && (await file.read(chunk, 0, chunk.length, start)).bytesRead !== chunk.length) throw new Error();
    const backlog = start + chunk.length < size;
    const first = skip ? chunk.indexOf(10) + 1 : 0;
    const end = chunk.lastIndexOf(10) + 1;
    // Only skip a record if it cannot fit even in a full run. A preceding archive
    // can leave just a few bytes of budget for the first line of the active log.
    const skipped = !end && (skip || (backlog && chunk.length === limit));
    const offset = start + (skipped ? chunk.length : end);
    const next = { type: 'kash-oauth-v1', source, offset, skip: skipped && offset > 0 };
    return { records: chunk.subarray(first, end), next, backlog, partial: offset < size };
}

// Daily logrotate with delaycompress keeps the previous inode at <log>.1.
// Never trust the filename alone or look for arbitrary historical files.
async function rotatedWindow(path, previous, budget) {
    const file = await open(path + '.1', readFlags);
    try {
        const old = await snapshot(file);
        if (old.source !== previous.source || old.size < previous.offset) return null;
        return await readWindow(file, old, previous.offset, previous.skip, budget);
    } finally { await file.close(); }
}

export async function incremental(path, cursor, threshold) {
    if (!isAbsolute(path) || !isAbsolute(cursor) || path === cursor) throw new Error();
    const previous = await position(cursor);
    const file = await open(path, readFlags);
    try {
        const active = await snapshot(file);
        const budget = { remaining: limit };
        const rotated = previous !== null && previous.source !== active.source;
        const old = rotated ? await rotatedWindow(path, previous, budget).catch(() => null) : null;
        const resume = previous !== null && !rotated && previous.offset <= active.size;
        // An archived partial line cannot be joined to the beginning of a different file.
        const gap = rotated ? !old || (!old.backlog && old.partial) : previous !== null && !resume;
        const start = previous === null ? Math.max(0, active.size - 1) : resume ? previous.offset : 0;
        const skip = previous === null || (resume && previous.skip);
        // Drain the rotated log first, keeping its cursor if it exceeds the shared budget.
        const recent = old?.backlog ? null : await readWindow(file, active, start, skip, budget);
        const { next, backlog } = recent ?? old;
        function* blocks() {
            for (const window of [old, recent]) {
                if (!window) continue;
                const chunk = window.records;
                for (let i = 0; i < chunk.length; i += 65536) yield chunk.subarray(i, i + 65536);
            }
        }
        const report = await summarize(blocks(), threshold);
        report.cursor = { initialized: previous === null, gap, backlog };
        if ((gap || backlog) && report.status !== 'alert') report.status = 'incomplete';
        await advance(cursor, next);
        return report;
    } finally { await file.close(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    try {
        const { values } = parseArgs({ options: {
            threshold: { type: 'string', default: '3' }, prefiltered: { type: 'boolean' },
            file: { type: 'string' }, cursor: { type: 'string' },
        } });
        if (!/^[1-9]\d*$/.test(values.threshold)) throw new Error();
        const threshold = Number(values.threshold);
        if (values.prefiltered && (values.file !== undefined || values.cursor !== undefined || process.stdin.isTTY)) throw new Error();
        const report = values.prefiltered ? await summarize(process.stdin, threshold)
            : await incremental(values.file, values.cursor, threshold);
        console.log(JSON.stringify(report));
        process.exitCode = report.status === 'alert' ? 2 : report.status === 'incomplete' ? 1 : 0;
    } catch {
        console.error('Lecture OAuth impossible. Vérifier --file et --cursor, ou --prefiltered sur stdin, et le seuil positif.');
        process.exitCode = 1;
    }
}
