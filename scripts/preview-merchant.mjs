import {readFileSync,writeFileSync} from 'node:fs';
import {merchantWidgetHtml} from '../build/resources/merchantWidget.js';
import {essentialWidgetHtml} from '../build/resources/essentialWidget.js';
import {merchantFixtures} from '../tests/fixtures/merchant-widget.mjs';
import assert from 'node:assert/strict';
const essential = process.argv.includes('--essential');
const base = readFileSync(new URL('merchant-preview.html', import.meta.url), 'utf8');
const template = essential ? base.replace('Kash.click · Neuf rapports commerçants', 'Kash Essentiel · Neuf rapports')
    .replace('class="minor">Commerçant', 'class="minor">Essentiel') : base;
// Embed only the static HTML and the nine synthetic bakery samples, never a live response.
const encode=value=>JSON.stringify(value).replaceAll('<','\\u003c');
const output=template.replace('__REPORTS__',()=>encode(merchantFixtures))
    .replace('__TEMPLATE__',()=>encode(essential ? essentialWidgetHtml : merchantWidgetHtml));
assert(!output.includes('__TEMPLATE__')&&!output.includes('__REPORTS__'));
const target = process.argv.slice(2).find(arg => arg !== '--essential');
writeFileSync(target || (essential ? 'Apercu-Kash-Essentiel.html' : 'Apercu-Kash-Commercant.html'), output);
