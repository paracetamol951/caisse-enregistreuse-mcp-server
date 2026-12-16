import { readFileSync, writeFileSync } from 'node:fs';

// Compatibility with the original manifest command and its EN/FR smoke tests.
// Hosted MCP tool discovery uses the process-specific registry, not these files.
const base = new URL('../', import.meta.url);
const lang = (process.env.MCP_LANG || process.env.LANG || 'en').slice(0, 2).toLowerCase() === 'fr' ? 'fr' : 'en';
const dict = JSON.parse(readFileSync(new URL(`locales/${lang}/common.json`, base), 'utf8'));
const template = readFileSync(new URL('manifest.template.json', base), 'utf8');
const manifest = JSON.parse(template, (_, value) => {
    if (typeof value !== 'string') return value;
    return value.replace(/\{\{([^}]+)\}\}/g, (_, key) =>
        key.trim().split('.').reduce((entry, part) => entry?.[part], dict) ?? '');
});
const output = JSON.stringify(manifest, null, 2);
if (process.argv.includes('--stdout')) process.stdout.write(output);
else writeFileSync(new URL(`manifest.${lang}.json`, base), output);
