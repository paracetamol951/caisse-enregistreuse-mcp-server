// Optional visual test, no production account or network. Run after npm run build.
// Playwright can live outside the MCP project. No dependency is shipped to the server.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { merchantWidgetHtml } from '../build/resources/merchantWidget.js';
import { merchantFixtures } from '../tests/fixtures/merchant-widget.mjs';
import { essentialWidgetHtml } from '../build/resources/essentialWidget.js';
import { fixtures } from '../tests/fixtures/essential-widget.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.KASH_WIDGET_PLAYWRIGHT || 'playwright');
const dest = process.argv[2];
const merchant = process.argv.includes('--merchant');
const template = merchant ? merchantWidgetHtml : essentialWidgetHtml;
const reports = merchantFixtures;
if (dest) await mkdir(dest, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.KASH_WIDGET_CHROME || undefined, headless: true });
try {
    const page = await browser.newPage({ viewport: { width: 650, height: 980 } });
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
        errors.push('Unexpected request');
        return route.abort();
    });
    await page.route('https://host.example/', route => route.fulfill({ contentType: 'text/html',
        body: '<!doctype html><style>body{margin:0} iframe{display:block;width:100%;height:820px;border:none}</style><iframe sandbox="allow-scripts"></iframe>' }));
    await page.goto('https://host.example/');
    await page.evaluate(html => {
        const iframe = document.querySelector('iframe');
        window.messages = [];
        window.send = m => iframe.contentWindow.postMessage({ jsonrpc: '2.0', ...m }, '*');
        addEventListener('message', ({ source, data }) => {
            if (source !== iframe.contentWindow) return;
            window.messages.push(data);
            if (data.method === 'ui/initialize') {
                window.send({ id: data.id, result: { protocolVersion: data.params.protocolVersion,
                    hostInfo: { name: 'Local test', version: '1' }, hostCapabilities: {},
                    hostContext: { locale: 'fr-FR', theme: 'light' } } });
            }
        });
        iframe.srcdoc = html;
    }, template);
    await page.waitForFunction(() => window.messages.some(m => m.method === 'ui/notifications/initialized'));
    const frame = page.frames()[1];
    const send = (method, params) => page.evaluate(m => window.send(m), { method, params });
    const text = async () => (await frame.locator('main').innerText()).replace(/\s+/g,' ');
    const click = label => frame.getByRole('button', { name: label, exact: true }).click();
    async function show(data) {
        await send('ui/notifications/tool-input', { arguments: {} });
        await frame.getByText('Chargement du rapport…').waitFor();
        await send('ui/notifications/tool-result', { structuredContent: data, content: [] });
        await frame.locator('h1').waitFor();
    }
    const checks = { patterns: /Dimanche/, changes: /Pain de campagne/, vat: /520,69 €/, totals: /8 260,50 €/, overview: /1 644,00 €/, stock: /Non suivi/, ranking: /Baguette tradition/,
        timeline: /1 644,00 €/, compare: /\+13,55 %/ };
    for (const [width, theme] of [[650, 'light'], [320, 'dark']]) {
        await page.setViewportSize({ width, height: 980 });
        await send('ui/notifications/host-context-changed', { theme });
        for (const [name, data] of Object.entries(reports)) {
            await show(data);
            assert.match(await text(), checks[name]);
            assert.equal(await frame.locator('html').getAttribute('data-theme'), theme);
            assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' overflow');
            if (dest) await frame.locator('main').screenshot({ path: path.join(dest, name + '-' + theme + '.png') });
            switch (name) {
                case 'patterns':
                    await click('Heures');
                    assert.equal(await frame.locator('.slot').count(),24);
                    assert.match(await text(),/12:00 1 315,00 €/);
                    await frame.locator('.slot[aria-pressed=true]').press('Home');
                    assert.match(await text(), /00:00 0,00 €/);
                    await click('Commandes');
                    assert.match(await text(),/12:00 154/);
                    if (dest) await frame.locator('main').screenshot({path:path.join(dest,'heures-'+theme+'.png')});
                    break;
                case 'changes':
                    assert.match(await text(), /-342,00 €/);
                    await click('Deux périodes');
                    await click('Lignes suivantes');
                    assert.match(await text(), /Pain au chocolat/);
                    break;
                case 'vat':
                    assert.match(await text(),/7 739,81 €/);
                    assert(await frame.evaluate(()=>Array.from(document.querySelectorAll('table.compact td:not(:first-child)')).every(cell=>{
                        const selection=document.createRange();selection.selectNodeContents(cell);
                        return selection.getClientRects().length===1 && cell.scrollWidth<=cell.clientWidth+1;
                    })),'VAT cell wraps or overflows');
                    break;
                case 'totals':
                    await click('Règlements');
                    assert.match(await text(),/6 030,50 €/);
                    await click('Par caisse');
                    assert.match(await text(),/5 088,50 €/);
                    break;
                case 'overview':
                    await click('Par caisse');
                    assert.match(await text(), /Boutique en ligne 217,50 €/);
                    break;
                case 'compare':
                    await click('Tickets');
                    assert.match(await text(), /\+110 \+10,58 %/);
                    await click('Remboursements');
                    assert.match(await text(), /Pourcentage indisponible/);
                    break;
                case 'timeline':
                    await click('Période précédente');
                    assert.match(await text(), /1 618,50 €/);
                    await frame.locator('.plot button[aria-pressed=true]').press('Home');
                    assert.match(await text(), /723,50 €/);
                    await click('Tableau');
                    await click('Lignes suivantes');
                    assert.match(await text(), /7–12 \/ 14/);
                    break;
                case 'ranking':
                    await click('Détail');
                    assert.match(await text(), /1 250 1 625,00 €/);
                    break;
                case 'stock':
                    await click('Non suivi 1');
                    assert.equal(await frame.locator('tbody tr').count(), 1);
                    assert.match(await text(), /Café allongé Non suivi — — —/);
                    break;
            }
        }
        console.log(Object.keys(reports).length,'views and local interactions passed at', width, theme);
    }
    {
        const sample = structuredClone(reports.patterns);
        sample.hours = {status:'unavailable', by_local_hour:[]};
        sample.totals_match = false;
        await show(sample);await click('Heures');
        assert.match(await text(),/Aucune observation/);
        assert.match(await text(),/totaux par jour et par heure diffèrent/);
        const change = structuredClone(reports.changes);
        change.metric = 'quantity'; change.complete = false;
        change.data[0].quantity.delta = null;
        change.data[0].product_name = '<b>Article</b>';
        await show(change);
        assert.match(await text(),/Comparaison partielle/);
        assert.match(await text(),/<b>Article<[/]b> —/);
        assert.equal(await frame.locator('bdi b').count(),0);
        const tax=structuredClone(reports.vat);tax.summary.complete=false;tax.summary.rounding_adjustment='-0.01';
        tax.data[0].rate=null;tax.data[0].kind='unallocated';tax.data[0].taxable_amount=null;
        await show(tax);
        assert.match(await text(),/Non ventilé —/);assert.match(await text(),/-0,01 €/);
        const seller=structuredClone(reports.ranking);
        seller.summary.axis='seller';
        if (merchant) {
            await show(seller);
            assert.match(await text(), /Ventes par vendeur/);
        } else {
            await send('ui/notifications/tool-result', { structuredContent: seller, content: [] });
            await frame.getByText(/Rapport indisponible/).waitFor();
        }
        assert.doesNotMatch(await text(), /Baguette/);
    }
    const long = structuredClone(fixtures.timeline);
    const date = i => new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10);
    long.data = Array.from({ length: 155 }, (_, i) => ({ from: date(i), to: date(i + 1), days: 1,
        covered_days: 1, net_sales: (i + 1) + '.00000' }));
    Object.assign(long, { from: date(0), to: date(155), covered_days: 155 });
    await show(long);
    assert.match(await text(), /155,00 €/);
    assert.ok(await frame.locator('.plot button').count() <= 28);
    await click('Lignes précédentes');
    assert.match(await text(), /130,00 €/);
    assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const adjusted = structuredClone(fixtures.compare);
    adjusted.equal_duration = false;
    adjusted.current.includes_open_day = true;
    await show(adjusted);
    assert.match(await text(), /provisoires.*Durées différentes.*140,79 €/);
    const partial = structuredClone(fixtures.timeline);
    Object.assign(partial.data.at(-1), { net_sales: null, covered_days: 0 });
    partial.data[0].net_sales = '-2.00000';
    partial.data[1].net_sales = '0.00000';
    await show(partial);
    assert.match(await text(), /Couverture partielle.*Indisponible/);
    await frame.locator('.plot button').first().click();
    assert.match(await text(), /-2,00 €/);
    await click('Période suivante');
    assert.match(await text(), /0,00 €/);
    assert.doesNotMatch(await text(), /23 nov/);
    const partialStock = structuredClone(fixtures.stock);
    partialStock.summary.complete = false;
    partialStock.data = [];
    partialStock.pagination.next_cursor = 'not-for-display';
    await show(partialStock);
    assert.match(await text(), /Sélection partielle.*Aucun article/);
    assert.doesNotMatch(await text(), /not-for-display/);
    const ranking = structuredClone(fixtures.ranking);
    ranking.data[0].product_name = '<strong>texte marchand</strong>';
    ranking.data[1].product_name = null;
    await show(ranking);
    assert.match(await text(), /<strong>texte marchand<\/strong>.*#102/);
    await send('ui/notifications/host-context-changed', { locale: 'en-GB' });
    await frame.getByText('Top sellers').waitFor();
    await send('ui/notifications/tool-result', { isError: true, content: [{ type: 'text', text: 'internal reason' }] });
    await frame.getByText(/Report unavailable/).waitFor();
    assert.doesNotMatch(await text(), /internal reason|texte marchand/);
    await send('ui/notifications/tool-cancelled', {});
    await frame.getByText('Request cancelled.').waitFor();
    await page.evaluate(() => window.send({ method: 'ui/resource-teardown', params: {}, id: 8 }));
    await page.waitForFunction(() => window.messages.some(m => m.id === 8 && m.result));
    const sent = await page.evaluate(() => window.messages);
    assert.ok(sent.some(m => m.method === 'ui/notifications/size-changed' && m.params.height > 100));
    assert.ok(sent.every(m => m.id === 8 ||
        ['ui/initialize','ui/notifications/initialized','ui/notifications/size-changed'].includes(m.method)));
    assert.doesNotMatch(JSON.stringify(sent), /article|product_name|Baguette|sales_amount|internal reason/);
    // Standalone fallback without a host implementing ui/initialize.
    await page.evaluate(data => { window.openai = { locale: 'en', toolOutput: data }; }, fixtures.overview);
    await page.setContent(template);
    await page.getByText('Daily overview').waitFor();
    if (merchant || process.argv.includes('--essential')) {
        const { pathToFileURL } = await import('node:url');
        const defaultName = merchant ? '../Apercu-Kash-Commercant.html' : '../Apercu-Kash-Essentiel.html';
        const preview = pathToFileURL(path.resolve(process.argv[4] || defaultName)).href;
        await page.unroute('**/*');
        await page.route('**/*', route => {
            if (route.request().url() === preview) return route.continue();
            errors.push('Preview tried to load an external asset');
            return route.abort();
        });
        await page.setViewportSize({width:1150,height:940});
        await page.goto(preview);
        assert.equal(await page.locator('.minor').innerText(), merchant ? 'Commerçant' : 'Essentiel');
        const child = page.frameLocator('iframe');
        await child.locator('h1').waitFor();
        const topics=page.locator('nav button');
        assert.equal(await topics.count(),9);
        for(let i=0;i<9;i++){
            const old=await child.locator('h1').innerText();
            await topics.nth(i).click();
            if(i) await child.getByRole('heading',{name:old,exact:true}).waitFor({state:'hidden'});
            await child.locator('h1').waitFor();
            assert.equal(await topics.nth(i).getAttribute('aria-pressed'),'true');
        }
        await page.getByRole('button',{name:/Jours et heures/}).click();
        await child.getByRole('button',{name:'Heures',exact:true}).click();
        await child.locator('.slot[aria-pressed=true]').waitFor();
        if(dest) await page.screenshot({path:path.join(dest,'apercu.png')});
        await page.getByRole('button',{name:'English'}).click();
        await child.getByText('Weekdays and hours').waitFor();
        await page.getByRole('button',{name:'Dark mode'}).click();
        await page.setViewportSize({width:360,height:850});
        await child.locator('html[data-theme=dark]').waitFor();
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        if(dest) await page.screenshot({path:path.join(dest,'apercu-mobile.png')});
        console.log('Offline preview, language, keyboard, theme and all 9 reports passed.');
    }
    assert.deepEqual(errors, []);
    console.log('Missing values, signed amounts, limited coverage, plain text, English, teardown and fallback passed.');
} finally {
    await browser.close();
}
