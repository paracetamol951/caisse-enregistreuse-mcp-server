// Read local discovery metadata only. Never invoke a shop tool or load a developer's .env.
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { capture, profiles, protocols, rpcFor } from './catalogues.mjs';
import { launch } from './local.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

export async function collectHelp() {
    const children = [];
    const start = (name, env) => launch(children, root, 'build/' + (name === 'merchant' ? 'index' : name) + '.js', name, env);
    const stop = () => {
        for (const child of children.splice(0)) if (child.exitCode === null && child.signalCode === null) child.kill();
    };
    const tools = {};
    async function list(base, name) {
        const { tools: rows, nextCursor } = await rpcFor(base + profiles[name].route, protocols[0])('tools/list');
        assert(rows?.length && !nextCursor, name + ' incomplete discovery');
        return rows;
    }
    try {
        const merchant = await start('merchant');
        const essential = await start('essential');
        const buyer = await start('buyer');
        const nearby = await start('buyer', { MCP_BUYER_NEARBY: '1' });
        const contracts = await capture({ merchant, essential, buyer, nearby }, (name, version, rows) => {
            if (version === protocols[0]) tools[name] = rows;
        });
        stop();
        const french = await start('merchant', { MCP_LANG: 'fr' });
        const english = await start('essential', { MCP_LANG: 'en' });
        const pilot = await start('buyer', {
            MCP_BUYER_OAUTH_ENABLED: '1', MCP_BUYER_OAUTH_SERVICE_TOKEN: 'kbsvc_' + randomBytes(32).toString('hex'),
        });
        tools.pilot = await list(pilot, 'buyer');
        const translations = {
            merchant: await list(french, 'merchant'),
            partner: await list(french, 'partner'),
            essential: await list(english, 'essential'),
        };
        return { contracts, tools, translations };
    } finally {
        stop();
    }
}
