import { getLang } from '../i18n/index.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { merchantDateHelp } from './merchantDateHelp.js';

// A separate MCP resource. The ordinary merchant server never selects this profile by request.
export const essentialResource = 'https://mcp-essentiel.kash.click/mcp';
export const essentialScopes = ['catalog.read', 'reports.read', 'sales.read'] as const;
export const analyticsScopes = {
    business_overview: 'reports.read', sales_compare: 'reports.read', product_performance: 'reports.read',
    stock_recommendations: 'catalog.read', sales_patterns: 'reports.read',
} as const;
const names = [
    'shop_get_capabilities', 'sales_summary', 'report_vat', 'report_sales_breakdown',
    'order_list', 'order_get', 'product_list', 'inventory_balances', 'plu_get',
    'data_list_pending_orders', 'timeline_sales', 'timeline_get_range',
] as const;
export const essentialTools: ReadonlySet<string> = new Set([...names, ...Object.keys(analyticsScopes)]);

export function essentialInstructions(): string {
    return getLang() === 'fr'
        ? 'Kash Essentiel est en lecture seule. Pour un bilan utiliser business_overview, pour expliquer les écarts sales_compare, pour les évolutions par produit product_performance, pour les jours et heures sales_patterns et pour les seuils stock_recommendations. Pour le graphique des ventes utiliser timeline_sales. Pour les meilleures ventes en montant utiliser report_sales_breakdown avec axis=product et top, sans confondre classement et progression. Reprendre les calculs fournis. Signaler les périodes partielles (includes_open_day), les durées différentes et les résultats incomplets. Ne pas déduire une cause de simples écarts. Les périodes suivent la journée commerciale de la boutique. Utiliser cash_register_id pour une caisse. Pour un jour, from et to sont identiques dans les bilans, rapports et analyses. Dans order_list et timeline_sales, to est le lendemain exclu. Ne jamais assimiler un stock non suivi ou un montant absent à zéro.'
        : 'Kash Essentiel is read-only. Use business_overview for a summary, sales_compare for changes, product_performance for product trends, sales_patterns for weekdays and hours and stock_recommendations for thresholds. For a sales chart use timeline_sales. For top products by net sales use report_sales_breakdown with axis=product and top. Use the supplied calculations. Flag includes_open_day, unequal durations and incomplete data. Changes alone do not prove causation. Periods follow the shop business day. Filter a register with cash_register_id. For one day, use the same from and to in summaries, reports and analytics. In order_list and timeline_sales, to is the next day, excluded. Never treat untracked stock or missing amounts as zero.';
}

// Existing clients keep their native filter. The canonical alias inherits its exact validator.
export function essentialRegisterAlias(name: string) {
    switch (name) {
        case 'report_vat':
        case 'report_sales_breakdown': return 'cashRegisterID';
        case 'order_list': return 'cashboxID';
        case 'timeline_sales': return 'cashbox_id';
    }
}

const french: Record<typeof names[number], [string, string]> = {
    shop_get_capabilities: ['Vérifier la boutique et les autorisations',
        'Boutique connectée, droits de lecture et devise. La journée commerciale business_day commence à l’heure opening_time dans le fuseau timezone de la boutique.'],
    sales_summary: ['Consulter le bilan des ventes',
        'Bilan des ventes entre deux dates commerciales incluses. Les ventes brutes, les remboursements et les ventes nettes sont distincts des règlements reçus. Les montants sont exprimés dans la devise indiquée.'],
    report_vat: ['Consulter la TVA par taux',
        'Bases et TVA par taux entre deux dates commerciales incluses. Le rapport détaille les lignes non ventilées et l’ajustement d’arrondi. Le champ summary.complete indique si le rapport est complet.'],
    report_sales_breakdown: ['Ventiler les ventes nettes',
        'Ventes nettes par produit, rayon, canal ou heure locale, dates incluses. Les totaux portent sur le rapport entier. Le champ summary.complete indique si le rapport est complet. Par produit, key est l’identifiant et product_name le nom actuel lorsqu’il est disponible.'],
    order_list: ['Rechercher des ventes et des factures',
        'Commandes et archives, date de fin exclue. Le filtre status=validated sélectionne les ventes validées. Le champ invoiceNumber désigne le numéro de facture et orderID la référence de commande.'],
    order_get: ['Consulter le détail d’une vente',
        'Affiche l’historique d’une commande et les sections demandées parmi les lignes, les taxes, les remises et le solde.'],
    product_list: ['Rechercher des produits',
        'Catalogue par nom, code, fournisseur, rayon, niveau de stock ou péremption. La date expiryTo est exclue. Le champ stock_state précise si stock_quantity est connue. Un stock non suivi ne permet pas de conclure à une rupture.'],
    inventory_balances: ['Consulter les niveaux de stock',
        'Le filtre stockStatus=out sélectionne les ruptures. Avec tracked=false ou stock_status=untracked, la quantité est inconnue. Pour les articles suivis, le résultat indique le seuil et l’état d’alerte (alert).'],
    plu_get: ['Retrouver un produit',
        'Fiche produit par identifiant, code-barres ou code interne, un seul à la fois. Le champ stock_state précise le suivi. Un stock null (suivi désactivé) ou −1 (non suivi) ne signifie pas une rupture.'],
    data_list_pending_orders: ['Lister les commandes en attente',
        'Affiche les commandes en attente sans identifiants clients ni notes, au format JSON, CSV ou HTML.'],
    timeline_sales: ['Consulter les ventes dans le temps',
        'Ventes nettes par journée commerciale, semaine ou mois, date de fin exclue. Les champs covered_days et days permettent de repérer une période incomplète. Un montant null indique une valeur manquante, distincte de zéro.'],
    timeline_get_range: ['Consulter la période disponible',
        'Bornes de la frise, history_from incluse et history_to exclue. today désigne la journée commerciale en cours.'],
};

const english: Partial<Record<typeof names[number], string>> = {
    shop_get_capabilities: 'Connected shop, read permissions and currency. The business day (business_day) starts at opening_time in the shop’s timezone.',
    sales_summary: 'Sales totals for an inclusive range of business dates. Gross sales, refunds and net sales are distinct from payments received. Amounts are in the reported currency.',
    report_vat: 'Taxable amounts and VAT by rate for inclusive business dates, with unallocated rows and the rounding adjustment. The summary.complete field indicates whether the report is complete.',
    order_get: 'Order history and the requested sections for line items, taxes, discounts and the balance.',
    order_list: 'Current and archived orders, excluding the end date. The status=validated filter selects validated sales. The invoiceNumber field is the invoice number and orderID is the order reference.',
    report_sales_breakdown: 'Net sales by product, department, channel or local hour for inclusive dates. Totals cover the whole report. The summary.complete field indicates whether the report is complete. For products, key is the ID and product_name is the current name when available.',
    product_list: 'Catalog by name, code, supplier, department, stock level or expiry. The expiryTo date is exclusive. The stock_state field indicates whether stock_quantity is known. Untracked stock does not imply a stockout.',
    inventory_balances: 'The stockStatus=out filter selects stockouts. With tracked=false or stock_status=untracked, the quantity is unknown. Tracked items include the threshold and alert status.',
    plu_get: 'Product details by one ID, barcode or internal reference. The stock_state field indicates tracking status. A stock value of null (tracking disabled) or −1 (untracked product) does not indicate a stockout.',
    data_list_pending_orders: 'List pending orders without customer IDs or notes, in JSON, CSV or HTML.',
    timeline_sales: 'Net sales by business day, week or month, excluding the end date. The covered_days and days fields indicate coverage. A null amount represents missing data and is distinct from zero.',
    timeline_get_range: 'Timeline bounds include history_from and exclude history_to. today is the current business day.',
};

export function essentialToolMetadata(tool: Tool, fr: boolean): Tool {
    if (!essentialTools.has(tool.name) || Object.hasOwn(analyticsScopes, tool.name)) return tool;
    const name = tool.name as typeof names[number];
    const [title, description] = fr ? french[name] : [tool.title, english[name] ?? tool.description];
    const fields: Record<string, string> = { ...merchantDateHelp(name, fr)?.fields };
    const alias = essentialRegisterAlias(name);
    if (alias || name === 'sales_summary') {
        fields.cash_register_id = fr
            ? 'Identifiant de caisse. Omettre pour toutes les caisses. −9 désigne la boutique en ligne et −99 le service web.'
            : 'Cash register ID. Omit for all registers. −9 means webshop and −99 means web service.';
        if (alias) fields[alias] = fr ? 'Ancien nom du filtre de caisse. Préférer cash_register_id seul.'
            : 'Existing register filter. Prefer cash_register_id alone.';
    }
    if (name === 'product_list' || name === 'inventory_balances') {
        fields.stockStatus = fr
            ? 'untracked pour un stock non suivi, out pour une rupture, low pour une quantité positive sous le seuil, ok à partir du seuil.'
            : 'untracked means no tracking, out means a stockout, low means positive and below threshold, ok means at or above threshold.';
        fields.atOrBelowThreshold = fr
            ? 'Inclure les articles suivis au seuil ou en dessous, y compris les ruptures. Se combine avec les autres filtres.'
            : 'Include tracked items at or below the threshold, including stockouts. Combines with all other filters.';
    }
    if (name === 'product_list') fields.fields = fr
        ? 'Choisir stock_quantity pour la disponibilité et stock_status pour le niveau d’alerte. L’identifiant est toujours retourné.'
        : 'Select stock_quantity for availability and stock_status for threshold status. The ID is always returned.';
    if (name === 'report_sales_breakdown') {
        fields.axis = fr ? 'Regrouper par produit, rayon, canal ou heure locale.'
            : 'Group by product, department, channel or local hour.';
        fields.top = fr ? 'Classement par chiffre d’affaires net. Pour classer par quantité, omettre top et lire toutes les pages.'
            : 'Ranks by net sales. For a quantity ranking omit top and read all pages.';
    }
    if ('cursor' in (tool.inputSchema.properties ?? {}) && name !== 'data_list_pending_orders') {
        fields.cursor = fr ? 'Reprendre pagination.next_cursor sans changer les filtres. Un curseur null indique la dernière page.'
            : 'Copy pagination.next_cursor with unchanged filters. A null cursor indicates the last page.';
    }
    if (name === 'timeline_sales') fields.to += fr ? ' Pour un seul jour, indiquer le lendemain.' : ' For one day, use the next date.';
    const properties = { ...tool.inputSchema.properties };
    for (const [field, help] of Object.entries(fields)) {
        const schema = properties[field];
        if (schema && typeof schema === 'object') properties[field] = { ...schema, description: help };
    }
    return { ...tool, title, description, annotations: { ...tool.annotations, title },
        inputSchema: { ...tool.inputSchema, properties } };
}

export const essentialClients: ReadonlySet<string> = new Set([
    'https://chatgpt.com/oauth/client.json', 'https://claude.ai/oauth/mcp-oauth-client-metadata',
    'https://chatgpt.com/oauth/Pc1EgopNpJWQ/client.json', // Kash Essentiel directory listing only.
]);
export function essentialScope(scope: string): boolean {
    return essentialScopes.some(value => value === scope);
}
