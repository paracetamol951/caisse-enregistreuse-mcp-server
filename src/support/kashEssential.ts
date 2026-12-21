import { getLang } from '../i18n/index.js';

// A separate MCP resource. The ordinary merchant server never selects this profile by request.
export const essentialResource = 'https://mcp-essentiel.kash.click/mcp';
export const essentialScopes = ['catalog.read', 'reports.read', 'sales.read'] as const;
const names = [
    'shop_get_capabilities', 'sales_summary', 'report_vat', 'report_sales_breakdown',
    'order_list', 'order_get', 'product_list', 'inventory_balances', 'plu_get',
    'data_list_pending_orders', 'timeline_sales', 'timeline_get_range',
] as const;
export const essentialTools: ReadonlySet<string> = new Set(names);

export function essentialInstructions(): string {
    return getLang() === 'fr'
        ? 'Kash Essentiel donne accès en lecture seule à la boutique sélectionnée, aux ventes, aux commandes, aux stocks et aux rapports. Les dates suivent la journée commerciale de la boutique.'
        : 'Kash Essentiel provides read-only access to the selected shop, sales, orders, stock and reports. Dates follow the shop’s business day.';
}

const french: Record<typeof names[number], [string, string]> = {
    shop_get_capabilities: ['Vérifier la boutique et les autorisations',
        'Indique la boutique sélectionnée, sa devise, sa journée commerciale et les droits de lecture accordés.'],
    sales_summary: ['Consulter le bilan des ventes',
        'Présente les totaux et la répartition des ventes entre deux dates commerciales incluses. Les montants sont exprimés dans la devise indiquée.'],
    report_vat: ['Consulter la TVA par taux',
        'Détaille les bases et les montants de TVA signés entre deux dates incluses. Le rapport indique les éventuelles lignes non ventilées et les écarts d’arrondi.'],
    report_sales_breakdown: ['Ventiler les ventes nettes',
        'Regroupe les ventes par produit, rayon, canal ou heure locale. Les totaux portent sur le rapport entier. Le curseur next_cursor donne accès à la page suivante.'],
    order_list: ['Rechercher des ventes et des factures',
        'Recherche les commandes de la boutique, archives comprises. Les filtres portent notamment sur le numéro de facture, le produit, la date et l’état du règlement.'],
    order_get: ['Consulter le détail d’une vente',
        'Affiche l’historique d’une commande et les sections demandées parmi les lignes, les taxes, les remises et le solde.'],
    product_list: ['Rechercher des produits',
        'Filtre le catalogue par nom, code, fournisseur, rayon, stock ou date de péremption. Le résultat inclut toujours l’identifiant du produit.'],
    inventory_balances: ['Consulter les niveaux de stock',
        'Affiche les quantités actuelles, l’état du suivi, les alertes et la version de chaque niveau de stock.'],
    plu_get: ['Retrouver un produit',
        'Accepte un seul identifiant, code-barres ou code interne. Le stock vaut null si le suivi est désactivé pour la boutique et −1 pour un produit non suivi.'],
    data_list_pending_orders: ['Lister les commandes en attente',
        'Affiche les commandes en attente sans identifiants clients ni notes, au format JSON, CSV ou HTML.'],
    timeline_sales: ['Consulter les ventes dans le temps',
        'Présente les ventes nettes de la frise par journée commerciale, semaine ou mois. Un montant absent se distingue d’un montant nul.'],
    timeline_get_range: ['Consulter la période disponible',
        'Indique les dates de début et de fin de la frise ainsi que la journée commerciale en cours.'],
};

export function essentialFrenchMetadata(name: string) {
    return essentialTools.has(name) ? french[name as typeof names[number]] : undefined;
}

export const essentialClients: ReadonlySet<string> = new Set([
    'https://chatgpt.com/oauth/client.json', 'https://claude.ai/oauth/mcp-oauth-client-metadata',
    'https://chatgpt.com/oauth/Pc1EgopNpJWQ/client.json', // Kash Essentiel directory listing only.
]);
export function essentialScope(scope: string): boolean {
    return essentialScopes.some(value => value === scope);
}
