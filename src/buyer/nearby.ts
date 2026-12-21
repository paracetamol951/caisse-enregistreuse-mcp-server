import { createHash } from 'node:crypto';
import type { Shop } from './directory.js';
import type { Catalogue } from './catalogue.js';

export type Selection = Record<string, { profile: string; products: Record<string, string> }>;

// Hash only parsed, schema-ordered feed data. No visitor input, private records or query parameters.
const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');

export function profileDigest(shop: Shop): string {
    // The ordering state, hours and municipality centroid change independently of the listing.
    const { online_hours, online_ordering, point, ...profile } = shop;
    return digest([profile, shop.location_precision === 'exact' ? point : null]);
}

export function productDigest(data: Catalogue, product: Catalogue['products'][number]): string {
    // Include all options, even those beyond the first display page. A changed option invalidates
    // every approved product using it. Timestamps and unrelated products do not affect approval.
    return digest([data.shop_id, data.currency, product, product.group_ids.map(id => data.groups[id])]);
}

export function nearbySelection(selection: Selection) {
    return {
        shop(shop: Shop) {
            const approval = selection[shop.shop_id];
            return !!approval && Object.keys(approval.products).length > 0
                && shop.store_url.startsWith('https://') && approval.profile === profileDigest(shop);
        },
        catalogue(data: Catalogue): Catalogue {
            const approved = selection[data.shop_id]?.products;
            const groups: Catalogue['groups'] = {};
            const products = data.products.filter(product => {
                const expected = approved?.[product.product_id];
                if (!expected || expected !== productDigest(data, product)) return false;
                for (const id of product.group_ids) groups[id] = data.groups[id];
                return true;
            });
            return { ...data, products, groups };
        },
    };
}

export function nearbyEnabled(env: NodeJS.ProcessEnv): boolean {
    const mode = env.MCP_BUYER_NEARBY ?? '0';
    if (mode === '0') return false;
    if (mode !== '1' || (env.MCP_BUYER_OAUTH_ENABLED ?? '0') !== '0'
        || env.MCP_BUYER_OAUTH_SERVICE_TOKEN || env.MCP_BUYER_OAUTH_TEST_ORIGIN) {
        throw new Error('Kash Nearby requires a dedicated public buyer process without OAuth.');
    }
    return true;
}
