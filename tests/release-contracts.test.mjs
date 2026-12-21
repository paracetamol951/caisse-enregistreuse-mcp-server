import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectTools, profiles, protocols, reference, verify } from '../scripts/release/catalogues.mjs';

test('Release reference covers the five production roles and both protocols', () => {
    const baseline = reference();
    assert.deepEqual(Object.keys(baseline), Object.keys(profiles));
    for (const [name, spec] of Object.entries(profiles)) {
        const [first, second] = protocols.map(v => baseline[name][v]);
        assert.equal(first.count, spec.count);
        assert.equal(first.reads, spec.reads);
        assert.equal(Object.keys(first.byName).length, spec.count);
        assert.deepEqual(Object.keys(first.byName), Object.keys(second.byName));
        assert.deepEqual(first.guides, second.guides);
        assert.equal(first.instructions, second.instructions);
    }
});

test('Reject retired writes even at unchanged size, duplicates and extra Essential permissions', () => {
    const tool = { name: 'example', title: 'Read', description: 'Read', inputSchema: {}, outputSchema: {},
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
        securitySchemes: [{ type: 'oauth2', scopes: ['sales.read'] }] };
    assert.throws(() => inspectTools('merchant', [{...tool, name: 'vat_delete'}]), /Retired hosted write/);
    assert.throws(() => inspectTools('merchant', [tool, tool]), /Duplicate tool/);
    assert.throws(() => inspectTools('essential', [{...tool, securitySchemes: [{ type: 'oauth2', scopes: ['sales.write'] }]}]), /sales.write/);
});

test('Reject changes to a single definition, instructions, order or guide page', () => {
    const expected = reference();
    for (const field of ['digest', 'instructions', 'guides', 'byName']) {
        const changed = structuredClone(expected);
        const row = changed.merchant[protocols[0]];
        if (typeof row[field] === 'string') row[field] = 'changed';
        else row[field][Object.keys(row[field])[0]] = 'changed';
        assert.throws(() => verify(changed, expected), new RegExp(field));
    }
});
