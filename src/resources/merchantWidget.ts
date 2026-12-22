import { dashboardHtml } from './essentialWidget.js';

// Presentation only. Tool output is passed by the host after OAuth and never interpolated into HTML.
const styles = String.raw`
:root {--brand:#344ba3;--gain:#007560;--mist:#e7f7f2;--bar:#99acd9;}
:root[data-theme=dark] {--brand:#b2c1ff;--gain:#76dec1;--mist:#153830;--bar:#879acb;}
main {padding:20px 22px 18px;font-variant-numeric:tabular-nums}
header {margin-bottom:20px}
header strong {font-weight:730;letter-spacing:-.03em}
h1 {font-size:clamp(20px,4.2vw,26px);font-weight:690}
.stats {border:1px solid var(--line);background:linear-gradient(112deg,var(--tint),var(--paper));border-radius:16px}
.stats .hero strong {color:var(--brand)}
.stats strong, .focus strong {overflow-wrap:anywhere}
.summary {padding:13px 0;display:flex;gap:12px;align-items:center;justify-content:space-between}
.summary strong {font-size:22px;letter-spacing:-.04em}
.track {border-radius:6px;overflow:hidden}
.track .positive {background:var(--brand)}
.variation .track .positive {background:var(--gain)}
.variation .bar-label strong {font-feature-settings:'tnum'}
.focus {border-radius:13px;background:var(--wash);padding:12px 14px;min-height:74px;margin-top:12px;display:flex;align-items:baseline;gap:4px 12px;flex-wrap:wrap}
.focus strong {font-size:19px;color:var(--brand);margin-left:auto}
.focus .muted {width:100%}
.rhythm {display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:5px;margin:12px 0 2px}
.rhythm.days {grid-template-columns:repeat(7,minmax(0,1fr))}
.slot {color:var(--muted);background:var(--wash);min-width:0;min-height:75px;border-radius:7px;display:flex;flex-flow:column;align-items:center;justify-content:end;gap:5px;padding:7px 2px;font-size:12px}
.slot[aria-pressed=true] {outline:2px solid var(--brand);outline-offset:1px;background:var(--tint);color:var(--brand);font-weight:700}
.slot:hover {background:var(--tint)}
.slot .stem {height:46px;width:62%;position:relative}
.slot .stem span {display:block;position:absolute;left:0;right:0;border-radius:3px;background:var(--brand)}
.slot .stem .neg {background:var(--down)}
.slot .stem .nil {height:1px;background:var(--muted)}
table {font-variant-numeric:tabular-nums}
th {font-weight:600}
td bdi {overflow-wrap:anywhere}
tr:last-child td {border-bottom:0}
table.compact th:first-child,table.compact td:first-child {width:31%}
@media (max-width:510px) {
    table.compact,table.compact tbody {display:block}
    table.compact thead {position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
    table.compact tr {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));column-gap:5px;border-bottom:1px solid var(--line);padding:11px 0}
    table.compact td,table.compact td:first-child {border:none;width:auto;padding:0;text-align:left;overflow-wrap:normal;word-break:normal;font-size:12px}
    table.compact td:first-child {grid-column:1/-1;font-weight:650;font-size:14px;margin-bottom:6px;color:var(--brand);overflow-wrap:anywhere}
    table.compact td:not(:first-child)::before {content:attr(data-label);font-size:11px;display:block;color:var(--muted);margin-bottom:2px}
    table.compact td:last-child {text-align:right}
    table.compact td:nth-child(3){text-align:center}
    table.compact tr:last-child {border-bottom:none}
}
@media (max-width:510px) {main {padding:14px}.rhythm:not(.days){grid-template-columns:repeat(6,minmax(0,1fr))}.slot{min-height:67px} .stats{gap:10px} .focus{padding:10px} .focus strong{font-size:17px}}
`;
const reports = String.raw`
function message(parent, text) { parent.append(el('p','caption',text)); }
function compactGrid(columns, rows) {
    const table=grid(columns,rows);
    table.className='compact';
    for (const tr of table.tBodies[0].rows) {
        Array.from(tr.cells).forEach((td,i)=>{td.dataset.label=columns[i];});
    }
    return table;
}
function rhythms(d) {
    title(l('Activité par jour et par heure','Weekdays and hours'),range(d.current),d.cash_register_id);
    provisional(d.current);
    const days=d.weekdays, hours=d.hours;
    if (d.totals_match === false) warn(l('Les totaux par jour et par heure diffèrent. Comparaison limitée.','Daily and hourly totals differ. Comparisons are limited.'));
    const nav=block(report,'nav'), body=block(report,'');
    const names=['monday','tuesday','wednesday','thursday','friday','saturday','sunday'];
    const label=row=>row.weekday ? l(['Lundi','Mardi','Mercredi','Jeudi','Vendredi','Samedi','Dimanche'][names.indexOf(row.weekday)],row.weekday[0].toUpperCase()+row.weekday.slice(1)) : row.hour+':00';
    switcher(nav,[['days',l('Jours','Days')],['hours',l('Heures','Hours')],['orders',l('Commandes','Orders')]],'days',key=>{
        body.replaceChildren();
        const daily=key==='days', orders=key==='orders';
        const series=daily?days:hours;
        const rows=daily?series.by_weekday:series.by_local_hour;
        if(series.status!=='complete') body.append(el('p','notice',l('Données partielles ou indisponibles.','Partial or unavailable data.')));
        if (!rows.length) return empty(l('Aucune observation pour cette période.','No observations for this period.'),body);
        const value=r=>daily?r.average_net_sales_amount:orders?r.order_count:r.net_sales_amount;
        const formatted=r=>orders?number(value(r)):money(value(r),d.currency);
        const values=rows.map(r=>decimal(value(r)));
        if(values.some(v=>v===null)) throw Error();
        const nums=values.map(Number), high=Math.max(0,...nums), low=Math.min(0,...nums);
        const scale=x=>100*(x-low)/(high-low||1);
        const line=block(body,'focus');
        line.setAttribute('aria-live','polite');
        const plot=block(body,'rhythm'+(daily?' days':''));
        function pick(i) {
            const row=rows[i];
            const detail=daily?number(row.occurrences)+(row.occurrences===1?l(' jour observé',' day observed'):l(' jours observés',' days observed'))+l(' · ventes nettes moyennes',' · average net sales'):
                (orders?money(row.net_sales_amount,d.currency)+l(' de ventes nettes',' net sales'):number(row.order_count)+(row.order_count===1?l(' commande',' order'):l(' commandes',' orders')));
            line.replaceChildren(el('b','',label(row)),el('strong','',formatted(row)),el('span','muted',detail));
            Array.from(plot.children).forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)));
        }
        rows.forEach((row,i)=>{
            const b=button('',()=>pick(i),label(row)+' · '+formatted(row));
            b.className='slot';
            const stem=el('span','stem'), v=nums[i], span=el('span',v<0?'neg':v===0?'nil':'');
            if(v!==0) span.style.height=Math.abs(scale(v)-scale(0))+'%';
            span.style.bottom=scale(Math.min(0,v))+'%';
            stem.append(span);
            b.append(stem,el('span','',daily?label(row).slice(0,3):row.hour+l(' h','h')));
            b.addEventListener('keydown',e=>{
                if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
                e.preventDefault();
                const j=e.key==='Home'?0:e.key==='End'?rows.length-1:Math.max(0,Math.min(rows.length-1,i+(e.key==='ArrowRight'?1:-1)));
                pick(j);plot.children[j].focus();
            });
            plot.append(b);
        });
        pick(nums.indexOf(Math.max(...nums)));
        message(body,daily?l('Moyenne par jour de semaine, jours sans vente compris.','Average by weekday including days without sales.'):
            l('Heures locales de la boutique. Les commandes incluent les remboursements.','Shop local hours. Orders include refunds.'));
    });
}
function changesByProduct(d) {
    title(l('Évolution par produit','Change by product'),range(d.current)+' · '+l('référence ','baseline ')+range(d.previous),d.cash_register_id);
    provisional(d.current);
    if(d.current.days!==d.previous.days) warn(l('Les deux périodes ont des durées différentes.','The two periods have different lengths.'));
    if(!d.complete||d.unknown_count||d.unattributed_count) warn(l('Comparaison partielle. Les écarts inconnus restent indisponibles.','Partial comparison. Unknown changes remain unavailable.'));
    const currency=d.currency, units=d.metric==='quantity', key=d.metric;
    const label=row=>row.product_name||'#'+row.key;
    const fmt=(v,signed=false)=>units?number(v,{signDisplay:signed?'exceptZero':'auto'}):money(v,currency,signed);
    if(!d.data.length) return empty(l('Aucun produit comparable dans cette sélection.','No comparable products in this selection.'));
    const nav=block(report,'nav'),body=block(report,'variation');
    switcher(nav,[['delta',l('Écart','Change')],['detail',l('Deux périodes','Both periods')]],'delta',mode=>{
        body.replaceChildren();
        paged(body,d.data,rows=>{
            if(mode==='detail') return compactGrid([l('Article','Item'),l('Avant','Prior'),l('Après','Current'),l('Écart','Change')],
                rows.map(r=>[el('bdi','',label(r)),fmt(r[key].previous),fmt(r[key].current),fmt(r[key].delta,true)]));
            if(units) return grid([l('Article','Item'),l('Écart en unités','Unit change')],
                rows.map(r=>[el('bdi','',label(r)),fmt(r[key].delta,true)]));
            const list=el('div');
            bars(list,rows.map(r=>({label:label(r),amount:r[key].delta,value:fmt(r[key].delta,true)})));
            return list;
        });
    });
    message(body,(units?l('Quantités par article','Units per product'):l('Ventes nettes','Net sales'))+' · '+d.data.length+' / '+d.matching_count+
        (d.truncated?l(' · sélection limitée',' · limited selection'):''));
}

function taxes(d) {
    const s=d.summary, t=s.totals, cash=v=>money(v,s.currency);
    title(l('TVA par taux','VAT by rate'),range(s.period),s.cash_register_id);
    if(!s.complete||s.unallocated_order_count) warn(l('Rapport partiel ou opérations non ventilées.','Incomplete report or unallocated transactions.'));
    const stats=block(report,'stats');
    metric(stats,l('TVA','VAT'),cash(t.vat_amount),'hero');
    metric(stats,l('Total HT','Net'),cash(t.net_amount));
    metric(stats,l('Total TTC','Gross'),cash(t.gross_amount));
    const rate=r=>r.kind==='unallocated'?l('Non ventilé','Unallocated'):(r.kind==='margin'?l('Marge ','Margin '):'')+
        (r.rate==null?'—':number(r.rate)+' %');
    if(d.data.length) paged(report,d.data,rows=>compactGrid([l('Taux','Rate'),l('Base','Base'),l('TVA','VAT'),l('TTC','Gross')],
        rows.map(r=>[rate(r),cash(r.taxable_amount),cash(r.vat_amount),cash(r.gross_amount)])));
    else empty(l('Aucune ligne de TVA.','No VAT lines.'));
    if(Number(s.rounding_adjustment)!==0) message(report,l('Ajustement d’arrondi · ','Rounding adjustment · ')+cash(s.rounding_adjustment));
}
function summaryView(d) {
    const t=d.totals,cash=v=>money(v,d.currency);
    context.textContent=d.currency;
    report.append(el('h1','',l('Ventes et règlements','Sales and payments')),el('p','period',range(d.period)));
    const stats=block(report,'stats');
    metric(stats,l('Ventes nettes','Net sales'),cash(t.net_sales_amount),'hero');
    metric(stats,'Tickets',number(t.sale_count));
    metric(stats,l('Remboursements','Refunds'),cash(t.refund_amount));
    const nav=block(report,'nav'),body=block(report,'list');
    switcher(nav,[['days',l('Par jour','By day')],['registers',l('Par caisse','By register')],['payments',l('Règlements','Payments')]],'days',mode=>{
        body.replaceChildren();
        const paid=mode==='payments',days=mode==='days';
        const rows=paid?d.by_payment_method:days?d.by_business_day:d.by_cash_register;
        if(!rows.length) return empty(l('Aucune ligne pour la période.','No entries for this period.'),body);
        if(paid) message(body,l('Montants affectés aux règlements. Leur total peut différer des ventes nettes.','Amounts applied to payments. Their total can differ from net sales.'));
        paged(body,rows,part=>{
            const list=el('div');
            bars(list,part.map(r=>({
                label:paid?l('Mode de paiement ','Payment method ')+(r.payment_method_id??'—'):days?date(r.date,false):register(r.cash_register_id),
                amount:paid?r.applied_amount:r.net_sales_amount,value:cash(paid?r.applied_amount:r.net_sales_amount)
            })));
            return list;
        });
    });
}
function sellerView(d) {
    const s=d.summary;
    title(l('Ventes par vendeur','Sales by seller'),range(s.period),s.cash_register_id);
    if(!s.complete||s.unallocated_order_count) warn(l('Rapport incomplet ou ventes non ventilées.','Incomplete report or unallocated sales.'));
    if(!d.data.length) return empty(l('Aucune vente sur cette page.','No sales on this page.'));
    paged(report,d.data,part=>{
        const list=el('div');
        bars(list,part.map(r=>({label:r.key==null?l('Non ventilé','Unallocated'):l('Vendeur ','Seller ')+r.key,
            amount:r.net_sales_amount,value:money(r.net_sales_amount,s.currency)})));
        return list;
    });
    message(report,l('Sélection du rapport','Report selection')+' · '+d.data.length+' / '+s.group_count+
        (d.pagination.next_cursor!=null?l(' · autres résultats disponibles',' · more results available'):''));
}
function renderMerchant(d) {
    if(d?.weekdays && d.hours && d.current) return rhythms(d);
    if(['quantity','net_sales_amount'].includes(d?.metric)&&d.current&&d.previous) return changesByProduct(d);
    if(d?.summary?.totals?.vat_amount!=null) return taxes(d);
    if(d?.period&&d.totals&&Array.isArray(d.by_payment_method)) return summaryView(d);
    if(d?.summary?.axis==='seller') return sellerView(d);
    return render(d);
}
`;

export const merchantWidgetHtml = dashboardHtml('Kash.click', styles, reports);
