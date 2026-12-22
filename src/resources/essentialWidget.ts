import { reportStyles, reportViews } from './dashboardReports.js';
import { essentialWidgetStyles } from './essentialWidgetStyles.js';
import { essentialWidgetViews } from './essentialWidgetViews.js';

// Identical bytes for every shop. The report is supplied by the host after OAuth, never embedded in HTML.
export function dashboardHtml(name: string, extraStyles = '', extraViews = '') {
    return String.raw`<!doctype html>
<html lang="fr"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${name}</title>
<style>${essentialWidgetStyles}${extraStyles}</style></head>
<body><main>
<header>
  <svg width="19" height="19" viewBox="0 0 20 20" aria-hidden="true">
    <path d="M0 0h10v10H0z" fill="#444"/>
    <path d="M10 0h10v10H10zM0 10h10v10H0z" fill="#44aa55"/>
    <path d="M10 10h10v10H10z" fill="#4455aa"/>
  </svg>
  <strong>${name}</strong><span id="context"></span>
</header>
<section id="report" aria-label="${name}"></section>
</main>
<script>
(() => {
'use strict';
const report = document.getElementById('report');
const context = document.getElementById('context');
let language = 'fr';
let current = null;
let state = 'loading';
function l(fr, en) { return language === 'fr' ? fr : en; }
${essentialWidgetViews}${extraViews}

function draw() {
    report.replaceChildren();
    context.textContent = '';
    if (state === 'loading') return empty(l('Chargement du rapport…', 'Loading report…'));
    if (state === 'cancelled') return empty(l('Lecture annulée.', 'Request cancelled.'));
    try {
        if (state === 'ready') ${extraViews ? 'return renderMerchant(current);' : 'return render(current);'}
    } catch {
        // Never show a partial report, a server error message or data from a previous call.
        report.replaceChildren();
        context.textContent = '';
    }
    empty(l('Rapport indisponible. Consultez la réponse dans la conversation.', 'Report unavailable. Check the reply in the conversation.'));
}
function show(data, next) {
    current = data;
    state = next;
    draw();
}
function updateHost(host) {
    if (host?.theme === 'dark' || host?.theme === 'light') document.documentElement.dataset.theme = host.theme;
    if (typeof host?.locale !== 'string') return;
    const next = /^fr(-|$)/i.test(host.locale) ? 'fr' : 'en';
    if (language === next) return;
    language = next;
    document.documentElement.lang = next;
    draw();
}

// MCP Apps. Only lifecycle messages and frame dimensions leave the widget.
const initId = 1;
let ready = false;
let origin = '*';
let observer;
const post = message => window.parent.postMessage({ jsonrpc: '2.0', ...message }, origin);
function receive(event) {
    const m = event.data;
    if (event.source !== window.parent || (origin !== '*' && event.origin !== origin) || m?.jsonrpc !== '2.0') return;
    if (!ready && m.id === initId && !m.method && m.result) {
        if (event.origin && event.origin !== 'null') origin = event.origin;
        ready = true;
        updateHost(m.result.hostContext);
        post({ method: 'ui/notifications/initialized', params: {} });
        observer = new ResizeObserver(() => post({ method: 'ui/notifications/size-changed',
            params: { height: Math.ceil(document.body.getBoundingClientRect().height) } }));
        observer.observe(document.body);
        return;
    }
    if (!ready) return;
    switch (m.method) {
        case 'ui/notifications/host-context-changed': updateHost(m.params); break;
        case 'ui/notifications/tool-input':
            if (state !== 'loading') show(null, 'loading');
            break;
        case 'ui/notifications/tool-result':
            if (m.params?.isError || !m.params?.structuredContent) show(null, 'error');
            else show(m.params.structuredContent, 'ready');
            break;
        case 'ui/notifications/tool-cancelled': show(null, 'cancelled'); break;
        case 'ui/resource-teardown':
            observer.disconnect();
            window.removeEventListener('message', receive);
            window.removeEventListener('openai:set_globals', legacy);
            current = null;
            report.replaceChildren();
            context.textContent = '';
            if (m.id != null) post({ id: m.id, result: {} });
            break;
    }
}

// Older ChatGPT hosts deliver the same structured result via window.openai.
// Never read prompts, tokens, private tool metadata, or the user's browser storage.
function legacy(event) {
    const globals = event?.detail?.globals ?? window.openai;
    if (!globals) return;
    updateHost(globals);
    if (!ready && 'toolOutput' in globals) show(globals.toolOutput, globals.toolOutput ? 'ready' : 'loading');
}
draw();
window.addEventListener('openai:set_globals', legacy);
legacy();
if (window.parent !== window) {
    window.addEventListener('message', receive);
    post({ id: initId, method: 'ui/initialize', params: {
        appInfo: { name: '${name}', version: '1.0.0' },
        appCapabilities: {}, protocolVersion: '2026-01-26'
    } });
}
})();
</script></body></html>`;
}

export const essentialWidgetHtml = dashboardHtml('Kash Essentiel', reportStyles, reportViews());
