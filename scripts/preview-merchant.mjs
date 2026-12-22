import {readFileSync,writeFileSync} from 'node:fs';
import {merchantWidgetHtml} from '../build/resources/merchantWidget.js';
import {merchantFixtures} from '../tests/fixtures/merchant-widget.mjs';
import assert from 'node:assert/strict';
const template=readFileSync(new URL('merchant-preview.html',import.meta.url),'utf8');
// Embed only the static HTML and the nine synthetic bakery samples, never a live response.
const encode=value=>JSON.stringify(value).replaceAll('<','\\u003c');
const output=template.replace('__REPORTS__',()=>encode(merchantFixtures)).replace('__TEMPLATE__',()=>encode(merchantWidgetHtml));
assert(!output.includes('__TEMPLATE__')&&!output.includes('__REPORTS__'));
writeFileSync(process.argv[2]||'Apercu-Kash-Commercant.html',output);
