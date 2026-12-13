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
