// Static browser source, included at build time with no network or asset dependency.
// Values only enter the document as text. CSS positions are derived from finite numbers.
export const essentialWidgetViews = String.raw`
function el(tag, cls, value) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (value != null) n.textContent = value;
    return n;
}
function block(parent, cls, ...children) {
    const div = el('div', cls);
    div.append(...children);
    parent.append(div);
    return div;
}
function empty(text, parent = report) {
    const p = el('p', 'empty', text);
    p.setAttribute('role', 'status');
    parent.append(p);
}
function warn(text) { report.append(el('p', 'notice', text)); }
function button(text, fn, label) {
    const b = el('button', '', text);
    b.type = 'button';
    if (label) b.setAttribute('aria-label', label);
    b.addEventListener('click', fn);
    return b;
}
function switcher(parent, options, start, fn) {
    const group = block(parent, 'switch');
    const buttons = options.map(([key, text]) => button(text, () => select(key)));
    group.append(...buttons);
    function select(key) {
        options.forEach(([k], i) => buttons[i].setAttribute('aria-pressed', String(k === key)));
        fn(key);
    }
    select(start);
}
function locale() { return l('fr-FR', 'en-GB'); }
function date(iso, year = true) {
    return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short',
        year: year ? 'numeric' : undefined, timeZone: 'UTC' }).format(new Date(iso + 'T00:00:00Z'));
}
function range(period, exclusive = false) {
    const start = period.from;
    const end = exclusive ? new Date(Date.parse(period.to) - 86400000).toISOString().slice(0, 10) : period.to;
    if (start === end) return date(start);
    return date(start, start.slice(0, 4) !== end.slice(0, 4)) + ' – ' + date(end);
}
function decimal(value) {
    if (value == null || !/^-?\d+(?:\.\d+)?$/.test(String(value)) || !Number.isFinite(Number(value))) return null;
    return String(value);
}
function number(value, options = {}) {
    const raw = decimal(value);
    if (raw === null) return '—';
    return new Intl.NumberFormat(locale(), { maximumFractionDigits: 20, ...options }).format(raw);
}
function money(value, currency, signed = false) {
    if (!/^[A-Z]{3}$/.test(currency)) throw Error();
    // Format decimal strings directly. Floating point is only used for chart geometry.
    return number(value, { style: 'currency', currency, maximumFractionDigits: undefined,
        signDisplay: signed ? 'exceptZero' : 'auto' });
}
function register(id) {
    if (id == null) return l('Toutes les caisses', 'All registers');
    if (String(id) === '-9') return l('Boutique en ligne', 'Online shop');
    if (String(id) === '-99') return l('Service web', 'Web service');
    return l('Caisse ', 'Register ') + id;
}
function title(name, period, id) {
    context.textContent = register(id);
    report.append(el('h1', '', name), el('p', 'period', period));
}
function provisional(p) {
    if (p.includes_open_day) warn(l('Journée en cours · montants provisoires', 'Open business day · provisional amounts'));
}
function metric(parent, label, value, cls = '') {
    return block(parent, 'metric ' + cls, el('span', 'muted', label), el('strong', '', value));
}
function pairs(parent, pairs) {
    for (const [label, value] of pairs) block(parent, 'pair', el('span', '', label), el('strong', '', value));
}

// Signed bars share a scale around zero. They never compare quantities in different units.
function bars(parent, lines) {
    const values = lines.map(x => Number(decimal(x.amount)));
    const lo = Math.min(0, ...values), hi = Math.max(0, ...values);
    const scale = v => (v - lo) / (hi - lo || 1) * 100;
    for (const [i, line] of lines.entries()) {
        const row = block(parent, 'bar-row');
        block(row, 'bar-label', el('bdi', '', line.label), el('strong', '', line.value));
        const track = block(row, 'track');
        if (lo < 0 && hi > 0) block(track, 'origin').style.left = scale(0) + '%';
        const fill = block(track, values[i] < 0 ? 'negative' : line.secondary ? 'secondary' : 'positive');
        fill.style.left = scale(Math.min(0, values[i])) + '%';
        fill.style.width = Math.abs(scale(values[i]) - scale(0)) + '%';
    }
}
function overview(d) {
    const t = d.totals;
    const cash = v => money(v, d.currency);
    title(d.current.days === 1 ? l('Bilan de la journée', 'Daily overview') : l('Bilan des ventes', 'Sales overview'),
        range(d.current), d.cash_register_id);
    provisional(d.current);
    const stats = block(report, 'stats');
    metric(stats, l('Ventes nettes', 'Net sales'), cash(t.net_sales_amount), 'hero');
    metric(stats, 'Tickets', number(t.sale_count));
    metric(stats, l('Panier moyen brut', 'Avg. gross ticket'), cash(t.average_gross_ticket));
    const nav = block(report, 'nav');
    const body = block(report, 'list');
    switcher(nav, [['details', l('Détail', 'Details')], ['registers', l('Par caisse', 'By register')]], 'details', tab => {
        body.replaceChildren();
        if (tab === 'details') {
            pairs(body, [[l('Ventes brutes', 'Gross sales'), cash(t.gross_sales_amount)],
                [l('Remboursements', 'Refunds') + ' (' + number(t.refund_count) + ')', cash(t.refund_amount)],
                d.current.days === 1 ? [l('Caisses', 'Registers'), number(d.register_count)]
                    : [l('Ventes nettes par jour', 'Net sales per day'), cash(t.net_per_business_day)]]);
        } else {
            if (!d.by_cash_register.length) return empty(l('Aucune caisse sur cette période.', 'No registers in this period.'), body);
            body.append(el('p', 'caption', l('Ventes nettes', 'Net sales') + ' · ' + d.by_cash_register.length + ' / ' + d.register_count));
            bars(body, d.by_cash_register.map(r => ({ label: register(r.cash_register_id),
                amount: r.net_sales_amount, value: cash(r.net_sales_amount) })));
        }
    });
}
function compare(d) {
    title(l('Comparaison des ventes', 'Sales comparison'), range(d.current), d.cash_register_id);
    provisional(d.current);
    if (!d.equal_duration) warn(l('Durées différentes · privilégier la moyenne par jour.', 'Unequal periods · compare daily averages.'));
    const nav = block(report, 'nav');
    const body = block(report, 'comparison');
    const net = 'net_sales_amount', daily = 'net_per_business_day';
    switcher(nav, [[net, l('Ventes nettes', 'Net sales')], [daily, l('Par jour', 'Daily avg.')],
        ['sale_count', 'Tickets'], ['average_gross_ticket', l('Panier brut', 'Gross ticket')],
        ['refund_amount', l('Remboursements', 'Refunds')]], d.equal_duration ? net : daily, key => {
        body.replaceChildren();
        const value = (v, signed = false) => key === 'sale_count' ? number(v, { signDisplay: signed ? 'exceptZero' : 'auto' })
            : money(v, d.currency, signed);
        const delta = d.changes[key];
        const diff = block(body, 'difference');
        metric(diff, l('Écart', 'Change'), value(delta.delta, true), 'hero');
        const pct = delta.change_percent;
        if (pct != null) diff.append(el('span', 'delta', number(pct, { signDisplay: 'exceptZero' }) + ' %'));
        else diff.append(el('span', 'muted', l('Pourcentage indisponible', 'Percentage unavailable')));
        bars(body, [
            { label: range(d.current), amount: d.current_totals[key], value: value(d.current_totals[key]) },
            { label: range(d.previous), amount: d.previous_totals[key], value: value(d.previous_totals[key]), secondary: true },
        ]);
    });
}
function timeline(d) {
    const unit = { day: l('par jour', 'by day'), week: l('par semaine', 'by week'), month: l('par mois', 'by month') };
    title(l('Ventes nettes ', 'Net sales ') + unit[d.granularity], range(d, true), d.cashbox_id);
    const rows = d.data;
    if (!rows.length) return empty(l('Aucune journée disponible.', 'No business dates available.'));
    const missing = r => r.covered_days !== r.days || decimal(r.net_sales) == null;
    if (rows.some(missing) || d.covered_days < (Date.parse(d.to) - Date.parse(d.from)) / 86400000) {
        warn(l('Couverture partielle · les tirets signalent les données manquantes.', 'Partial coverage · dashes mark missing data.'));
    }
    const value = p => missing(p) ? l('Indisponible', 'Unavailable') : money(p.net_sales, d.currency);
    const nav = block(report, 'nav');
    const body = block(report, 'series');
    switcher(nav, [['chart', l('Graphique', 'Chart')], ['table', l('Tableau', 'Table')]], 'chart', mode => {
        body.replaceChildren();
        if (mode === 'table') return paged(body, rows, slice => {
            const lines = el('div');
            pairs(lines, slice.map(p => [range(p, true), value(p)]));
            return lines;
        });
        // Keep the same scale on every local page, even for long histories.
        const values = rows.map(r => missing(r) ? 0 : Number(r.net_sales));
        const lo = Math.min(0, ...values), hi = Math.max(0, ...values);
        const size = Math.ceil(rows.length / Math.ceil(rows.length / 28));
        paged(body, rows, slice => chart(slice, missing, value, lo, hi), size, true);
    });
}
function chart(rows, missing, value, lo, hi) {
    const body = el('div');
    const focus = block(body, 'focus');
    const readout = metric(focus, '', '', 'hero');
    readout.setAttribute('aria-live', 'polite');
    const graph = block(body, 'graph');
    const scale = block(graph, 'scale');
    const plot = block(graph, 'plot');
    const points = rows.map(r => missing(r) ? null : Number(r.net_sales));
    const y = n => (n - lo) / (hi - lo || 1) * 100;
    const ticks = new Set([hi, lo]);
    if (y(0) > 15 && y(0) < 85) ticks.add(0);
    for (const tick of ticks) {
        const label = el('span', '', number(tick, { notation: 'compact', maximumSignificantDigits: 3 }));
        label.style.bottom = y(tick) + '%';
        scale.append(label);
    }
    block(plot, 'baseline').style.bottom = y(0) + '%';
    let index = -1;
    const buttons = rows.map((r, i) => {
        const b = button('', () => choose(i), range(r, true) + ' · ' + value(r));
        b.title = b.getAttribute('aria-label');
        const v = points[i];
        const bar = block(b, v === null ? 'missing' : v < 0 ? 'negative' : 'positive');
        bar.style.bottom = y(Math.min(v, 0)) + '%';
        bar.style.height = Math.abs(y(v) - y(0)) + '%';
        b.tabIndex = -1;
        b.addEventListener('keydown', e => {
            const dest = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: rows.length - 1 }[e.key];
            if (typeof dest !== 'number') return;
            e.preventDefault();
            choose(dest);
            buttons[index].focus();
        });
        return b;
    });
    const prev = button('‹', () => choose(index - 1), l('Période précédente', 'Previous period'));
    const next = button('›', () => choose(index + 1), l('Période suivante', 'Next period'));
    block(focus, 'arrows', prev, next);
    plot.append(...buttons);
    const axis = block(graph, 'axis', el('span', '', date(rows[0].from)));
    if (rows.length === 1) axis.style.justifyContent = 'center';
    if (rows.length > 1) axis.append(el('span', '', date(rows.at(-1).from)));
    function choose(i) {
        if (i < 0 || i >= rows.length) return;
        if (index >= 0) {
            buttons[index].tabIndex = -1;
            buttons[index].setAttribute('aria-pressed', 'false');
        }
        index = i;
        buttons[i].tabIndex = 0;
        buttons[i].setAttribute('aria-pressed', 'true');
        prev.disabled = i === 0;
        next.disabled = i === rows.length - 1;
        readout.firstChild.textContent = range(rows[i], true);
        readout.lastChild.textContent = value(rows[i]);
    }
    choose(rows.length - 1);
    return body;
}
// Local navigation is limited to the rows already in this tool result.
function paged(parent, rows, pageView, size = 6, latest = false) {
    let offset = latest ? Math.floor((rows.length - 1) / size) * size : 0;
    const table = block(parent, 'page');
    const pager = block(parent, 'pager');
    const label = el('span', 'muted');
    label.setAttribute('aria-live', 'polite');
    const prev = button('‹', () => change(-size), l('Lignes précédentes', 'Previous rows'));
    const next = button('›', () => change(size), l('Lignes suivantes', 'Next rows'));
    if (rows.length > size) pager.append(prev, label, next);
    function change(amount) {
        offset += amount;
        const slice = rows.slice(offset, offset + size);
        label.textContent = (offset + 1) + '–' + (offset + slice.length) + ' / ' + rows.length;
        prev.disabled = offset === 0;
        next.disabled = offset + size >= rows.length;
        table.replaceChildren(pageView(slice));
    }
    change(0);
}
function grid(columns, rows) {
    const table = el('table');
    const head = table.createTHead().insertRow();
    for (const label of columns) {
        const th = el('th', '', label);
        th.scope = 'col';
        head.append(th);
    }
    const body = table.createTBody();
    for (const row of rows) {
        const tr = body.insertRow();
        for (const cell of row) tr.insertCell().append(cell);
    }
    return table;
}
function breakdown(d) {
    const s = d.summary;
    const groups = {
        product: s.top && s.complete && d.data.length === Math.min(s.group_count, s.top) && d.data.every(r => r.key != null)
            ? l('Meilleures ventes', 'Top sellers') : l('Ventes par produit', 'Product sales'),
        department: l('Ventes par rayon', 'Sales by department'),
        channel: l('Ventes par canal', 'Sales by channel'), hour: l('Ventes par heure locale', 'Sales by local hour')
    };
    const channels = new Map([['webshop', register(-9)], ['webservice', register(-99)],
        ['other', l('Autre', 'Other')], ['register', l('Caisse', 'Register')]]);
    function name(r) {
        if (r.key == null) return l('Non ventilé', 'Unallocated');
        if (s.axis === 'hour') return r.key + ':00';
        if (s.axis === 'channel') return channels.get(r.key) || r.key;
        if (s.axis === 'department') return l('Rayon ', 'Department ') + r.key;
        return r.product_name || '#' + r.key;
    }
    title(groups[s.axis], range(s.period), s.cash_register_id);
    if (!s.complete || s.unallocated_order_count) warn(l('Rapport incomplet ou ventes non ventilées.', 'Incomplete report or unallocated sales.'));
    if (!d.data.length) return empty(l('Aucune vente sur cette page.', 'No sales on this page.'));
    const nav = block(report, 'nav');
    const body = block(report, 'ranking');
    const cash = v => money(v, s.currency);
    switcher(nav, [['net', l('Ventes nettes', 'Net sales')], ['detail', l('Détail', 'Details')]], 'net', mode => {
        body.replaceChildren();
        paged(body, d.data, rows => {
            if (mode === 'detail') {
                const qty = s.axis === 'product' || s.axis === 'department';
                return grid([l('Libellé', 'Label'), qty ? l('Qté', 'Qty') : l('Pièces', 'Orders'), l('Net', 'Net')],
                    rows.map(r => [el('bdi', '', name(r)), number(qty ? r.quantity : r.order_count), cash(r.net_sales_amount)]));
            }
            const list = el('div');
            bars(list, rows.map(r => ({ label: name(r), value: cash(r.net_sales_amount), amount: r.net_sales_amount })));
            return list;
        });
    });
    if (d.data.length < s.group_count || d.pagination.next_cursor != null) {
        report.append(el('p', 'caption', l('Sélection du rapport', 'Report selection') + ' · ' + d.data.length + ' / ' + s.group_count +
            (d.pagination.next_cursor != null ? l(' · autres résultats disponibles', ' · more results available') : '')));
    }
}
function stock(d) {
    const s = d.summary;
    const reasons = { out: l('Rupture', 'Out'), low: l('Bas', 'Low'), at_threshold: l('Au seuil', 'At threshold'),
        check_stock: l('À vérifier', 'Check'), untracked: l('Non suivi', 'Untracked') };
    context.textContent = d.alerts_only ? l('Alertes', 'Alerts') : l('Stock', 'Stock');
    report.append(el('h1', '', l('Stocks à surveiller', 'Stock watch')),
        el('p', 'period', number(s.products_examined) + (s.products_examined === 1 ?
            l(' article examiné', ' item reviewed') : l(' articles examinés', ' items reviewed'))));
    if (!s.complete || d.pagination.next_cursor != null) warn(l('Sélection partielle · chiffres de cette page uniquement.',
        'Partial selection · counts for this page only.'));
    const nav = block(report, 'nav');
    const body = block(report, 'stocks');
    const options = [['all', l('Tous', 'All') + ' ' + d.data.length]];
    for (const [k,v] of Object.entries(reasons)) if (s[k]) options.push([k, v + ' ' + s[k]]);
    switcher(nav, options, 'all', filter => {
        body.replaceChildren();
        const results = d.data.filter(r => filter === 'all' || filter === r.reason);
        if (!results.length) return empty(l('Aucun article à signaler sur cette page.', 'No items to flag on this page.'), body);
        paged(body, results, rows => grid([l('Article', 'Product'), 'Stock', l('Seuil', 'Threshold'), l('Écart', 'Gap')], rows.map(r => {
            const item = el('div', 'product');
            item.append(el('bdi', '', r.name || '#' + r.product_id), el('span', 'badge ' + r.reason, reasons[r.reason]));
            const tracked = r.reason !== 'untracked';
            return [item, number(tracked ? r.quantity : null), number(tracked ? r.stock_threshold : null),
                number(tracked && r.reason !== 'check_stock' ? r.gap_to_threshold : null)];
        })));
    });
    report.append(el('p', 'caption', l('Écart au seuil dans l’unité de chaque article. Aucune commande créée.',
        'Gap to threshold in each product’s own unit. No order created.')));
}
function render(d) {
    if (d?.summary?.basis === 'stock_threshold_only') return stock(d);
    if (['product','department','hour','channel'].includes(d?.summary?.axis)) return breakdown(d);
    if (['day','week','month'].includes(d?.granularity)) return timeline(d);
    if (d?.current_totals && d.previous_totals && d.changes) return compare(d);
    if (d?.current && d.totals && Array.isArray(d.by_cash_register)) return overview(d);
    throw Error();
}
`;
