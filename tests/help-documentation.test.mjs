import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkBuyerGuide, checkHelp, checkReferences, checkEssential, checkMarkdown, project, reviewIndex, sitePath } from '../scripts/check-help.mjs';

const read = path => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');

test('An explicit but absent site must never fall back to Git-only checks', () => {
    assert.throws(() => sitePath(''), /Missing PHP checkout/);
    assert.throws(() => sitePath('package.json'), /Missing Kash.click help checker/);
});

test('Compare the compiled MCP servers to the reviewed documentation', { timeout: 300000 }, async t => {
    const data = await checkHelp();
    const approved = reviewIndex(data);
    await t.test('A translated confirmation changed without changing the tool count', () => {
        const changed = structuredClone(data);
        const tool = changed.translations.merchant.find(t => t.name === 'order_transition');
        tool.inputSchema.properties.confirm_stock.description += ' changed';
        assert.throws(() => checkReferences(changed, approved), /merchant\/order_transition/);
    });
    await t.test('A pilot permission changed without changing the public buyer profile', () => {
        const changed = structuredClone(data);
        const tool = changed.tools.pilot.find(t => t.name === 'reorder_to_cart');
        tool.securitySchemes[0].scopes.pop();
        assert.throws(() => checkReferences(changed, approved), /pilot\/reorder_to_cart/);
    });
    await t.test('A broken endpoint or dashboard example in the Markdown guides', () => {
        const readme = read('README.md');
        const release = read('doc/release-catalogues.md');
        const essential = read('doc/kash-essentiel.md');
        assert.throws(() => checkMarkdown(data, readme.replace('nearby.kash.click/mcp', 'example.invalid/mcp'),
            release, essential), /README.md.*nearby/);
        assert.throws(() => checkMarkdown(data, readme, release,
            essential.replace(/(## Affichages interactifs[\s\S]*?)`business_overview`/, '$1`wrong_tool`')),
        /dashboard tools/);
    });
    await t.test('Keep anonymous browsing, connected scopes and optional graphics distinct', () => {
        const { profiles } = project(data);
        const find = (role, name) => profiles[role].tools.find(t => t.name === name);
        assert.deepEqual(find('nearby', 'search_shops').scopes, []);
        assert.deepEqual(find('pilot', 'buyer_get_connection').scopes, [[]]);
        assert.equal(find('essential', 'sales_patterns').visual, true);
        assert.equal(find('essential', 'order_list').visual, false);
        assert.equal(find('merchant', 'order_transition').required.includes('confirm_stock'), true);
    });
    await t.test('Reject stale arguments and unsupported services in buyer examples', () => {
        const buyer = read('doc/buyer-mcp.md');
        assert.throws(() => checkBuyerGuide(data, buyer.replace('"service":"emporter"', '"service":"unknown"')),
            /search_shops unsupported service/);
        assert.throws(() => checkBuyerGuide(data, buyer.replace('"version":1,"lines"', '"lines"')),
            /update_cart missing version/);
        assert.throws(() => checkBuyerGuide(data, buyer.replace('"radius_km":10', '"radius":10')),
            /search_shops unknown field radius/);
    });
    const site = sitePath();
    if (site) await t.test('Reject stale illustrated help in the linked checkout', () => {
        const help = JSON.parse(read(join(site, 'includes/help/mcp_essential.json')));
        help.sales_compare.visual = !help.sales_compare.visual;
        assert.throws(() => checkEssential(data, help), /sales_compare.*dashboard/);
    });
});
