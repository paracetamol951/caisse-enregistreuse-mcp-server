import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('The French and English dictionaries provide the application name', async () => {
    for (const language of ['en', 'fr']) {
        const dictionaryPath = new URL(`../locales/${language}/common.json`, import.meta.url);
        const dictionary = JSON.parse(await readFile(dictionaryPath, 'utf8'));
        assert.equal(typeof dictionary.app.name, 'string', language);
    }
});

test('The packaged manifest declares the Kash MCP tools', async () => {
    const manifestPath = new URL('../manifest.template.json', import.meta.url);
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    assert.equal(typeof manifest.name, 'string');
    assert.ok(Array.isArray(manifest.tools) && manifest.tools.length >= 3);
});

test('Delivery methods retain legacy sale and report inputs alongside the numeric fulfillment API', async () => {
    const { deliveryMethodId, optionalDeliveryMethod } = await import('../build/schemas.js');
    assert.equal(optionalDeliveryMethod.parse(undefined), undefined);
    for (let method = 0; method <= 6; method++) {
        assert.equal(optionalDeliveryMethod.parse(String(method)), method);
        assert.equal(optionalDeliveryMethod.parse(method), method);
        assert.equal(deliveryMethodId.parse(method), method);
        assert.equal(deliveryMethodId.safeParse(String(method)).success, false);
    }
    for (const invalid of [-1, 7, 2.5, '06', null]) {
        assert.equal(optionalDeliveryMethod.safeParse(invalid).success, false);
        assert.equal(deliveryMethodId.safeParse(invalid).success, false);
    }
});

async function checkExamples(guideName, definitions) {
    const guide = await readFile(new URL('../doc/' + guideName + '.md', import.meta.url), 'utf8');
    const manifest = JSON.parse(await readFile(new URL('../manifest.template.json', import.meta.url), 'utf8'));
    const examples = Array.from(guide.matchAll(/```json\r?\n([\s\S]*?)\r?\n```/g), match => JSON.parse(match[1]));
    for (const tool of definitions) {
        const definition = {};
        tool.register({ registerTool() { return definition; } }, () => assert.fail('Guide verification must stay offline'), false);
        const example = examples.find(item => item.name === tool.name);
        assert.ok(example && manifest.tools.some(item => item.name === tool.name), tool.name);
        assert.deepEqual(definition.inputSchema.parse(example.arguments), example.arguments, tool.name);
    }
}

test('Preparation and delivery examples match the packaged tools and input schemas', async () => {
    const { operationsTools } = await import('../build/tools/operations.js');
    assert.equal(operationsTools.length, 8);
    await checkExamples('operations', operationsTools);
});

test('Webshop, shipping and cart examples match the packaged tools and input schemas', async () => {
    const { webshopTools } = await import('../build/tools/webshop.js');
    const { shipmentTools } = await import('../build/tools/shipments.js');
    const { cartQuoteToolName, registerOAuthCartQuoteTool } = await import('../build/tools/cartQuote.js');
    assert.equal(webshopTools.length + shipmentTools.length, 7);
    await checkExamples('webshop', [...webshopTools, ...shipmentTools]);
    const definition = {};
    registerOAuthCartQuoteTool({ registerTool() { return definition; } }, {});
    const guide = await readFile(new URL('../doc/cart-quotes.md', import.meta.url), 'utf8');
    const examples = Array.from(guide.matchAll(/```json\r?\n([\s\S]*?)\r?\n```/g), match => JSON.parse(match[1]));
    assert.equal(examples.length, 2);
    for (const item of examples) {
        assert.equal(item.name, cartQuoteToolName);
        assert.deepEqual(definition.inputSchema.parse(item.arguments), item.arguments);
    }
});
