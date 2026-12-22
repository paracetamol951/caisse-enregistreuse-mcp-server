import { dashboardHtml } from './essentialWidget.js';
import { reportStyles, reportViews } from './dashboardReports.js';

// Seller data belongs only to the merchant profile.
const seller = String.raw`function sellerView(d) {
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
`;
const sellerRoute = `    if(d?.summary?.axis==='seller') return sellerView(d);
`;

export const merchantWidgetHtml = dashboardHtml('Kash.click', reportStyles, reportViews(seller, sellerRoute));
