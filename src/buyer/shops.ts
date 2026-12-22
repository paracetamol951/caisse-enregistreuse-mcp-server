import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { type Directory, type Shop, service, shopId } from './directory.js';

const text = z.string().trim().min(1).max(80);
const search = z.strictObject({
    query: text.optional().describe('Words in the name, town, country or activity. Example: café Bordeaux.'),
    city: text.optional().describe('Exact municipality, ignoring accents and punctuation.'),
    country_code: z.string().regex(/^[A-Za-z]{2}$/).optional(),
    activity: text.optional().describe('French activity or category, such as restauration, boulangerie or traiteur.'),
    service: service.optional(),
    open_now: z.boolean().optional().describe('Only shops currently taking online orders.'),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    radius_km: z.number().positive().max(500).optional().describe('Requires both coordinates. Distances are straight-line.'),
    offset: z.number().int().min(0).max(5000).optional(),
    limit: z.number().int().min(1).max(20).optional().describe('Default 10.'),
});
const townSearch = search.omit({ latitude: true, longitude: true, radius_km: true });
const detail = z.strictObject({ shop_id: shopId.describe('Public shop_id returned by search_shops.') });
type Search = z.infer<typeof search>;

export function normalize(value: string) {
    return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
        .replaceAll('œ', 'oe').replaceAll('æ', 'ae').replaceAll('ß', 'ss').replaceAll('ø', 'o')
        .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function cityKey(value: string) {
    return normalize(value).replace(/\bst\b/g, 'saint').replace(/\bste\b/g, 'sainte').replaceAll(' ', '');
}

function distanceKm(lat: number, lon: number, [y, x]: [number, number]) {
    const rad = Math.PI / 180;
    const a = Math.sin((y - lat) * rad / 2) ** 2
        + Math.cos(lat * rad) * Math.cos(y * rad) * Math.sin((x - lon) * rad / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(Math.min(1, a)));
}

function summary(shop: Shop, distance?: number) {
    const { shop_id, name, city, country, country_code, category, activity, profile_url, store_url,
        services, online_ordering, location_precision } = shop;
    return { shop_id, name, city, country, country_code, category, activity, profile_url, store_url,
        services, online_ordering, location_precision,
        ...(distance !== undefined && { distance_km: Math.round(distance * 10) / 10,
            distance_approximate: location_precision !== 'exact' }) };
}

function findShops(shops: Shop[], input: Search) {
    const { latitude, longitude, radius_km, limit = 10, offset = 0 } = input;
    const city = cityKey(input.city ?? '');
    const terms = normalize(input.query ?? '').split(' ').filter(Boolean);
    const activities = normalize(input.activity ?? '').split(' ').filter(Boolean);
    const matches: { shop: Shop; distance?: number }[] = [];
    for (const shop of shops) {
        if (input.city && cityKey(shop.city) !== city) continue;
        if (input.country_code && input.country_code.toUpperCase() !== shop.country_code) continue;
        if (input.service && !shop.services.includes(input.service)) continue;
        if (input.open_now && shop.online_ordering !== 'open') continue;
        const activity = normalize(shop.category + ' ' + shop.activity);
        if (!activities.every(term => activity.includes(term))) continue;
        const words = normalize([shop.name, shop.city, shop.country, activity].join(' '));
        if (!terms.every(term => words.includes(term))) continue;
        let distance;
        if (latitude !== undefined && longitude !== undefined) {
            if (!shop.point) continue;
            distance = distanceKm(latitude, longitude, shop.point);
            if (radius_km !== undefined && distance > radius_km) continue;
        }
        matches.push({ shop, distance });
    }
    // Preserve the French directory order for equal distances or searches without a point.
    if (latitude !== undefined) matches.sort((a, b) => a.distance! - b.distance!);
    return {
        total: matches.length,
        shops: matches.slice(offset, offset + limit).map(({ shop, distance }) => summary(shop, distance)),
        next_offset: offset + limit < matches.length ? offset + limit : null,
    };
}

export function result(data: Record<string, unknown>): CallToolResult {
    return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
}

export function failure(message: string): CallToolResult {
    return { isError: true, content: [{ type: 'text', text: message }] };
}

const unavailable = () => failure('Annuaire temporairement indisponible. Réessayez plus tard.');
export const readOnly = {
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    _meta: { securitySchemes: [{ type: 'noauth' }] },
};

// The Claude directory reads annotations.title. Preserve the general buyer contract.
export function publicToolMetadata(title: string, nearby: boolean) {
    return { ...readOnly, title, annotations: nearby ? { ...readOnly.annotations, title } : readOnly.annotations };
}

export function registerShopTools(server: McpServer, load: Directory, nearby = false) {
    const schema = nearby ? townSearch : search;
    const list = server.registerTool('search_shops', {
        ...publicToolMetadata('Rechercher des commerces', nearby),
        description: nearby
            ? 'Search participating shops by town, name or activity. Only selected shops are listed. Searches exclude personal addresses and GPS coordinates. Hours refer to online ordering.'
            : 'Search the public French Kash directory by name, activity, town or proximity. Use only coordinates provided or authorised by the user. Municipality distances refer to the town centre. Online ordering hours are not physical opening hours. Results may be partial.',
        inputSchema: schema.shape,
    }, async (input: Search) => {
        if ((input.latitude === undefined) !== (input.longitude === undefined)
            || (input.radius_km !== undefined && input.latitude === undefined)) {
            return failure('Indiquez ensemble latitude et longitude pour une recherche par proximité.');
        }
        if ([input.query, input.activity, input.city].some(value => value && !normalize(value))) {
            return failure('Précisez le nom du commerce, la commune ou l’activité.');
        }
        try {
            const { shops, partial } = await load();
            return result({ ...findShops(shops, input), partial });
        } catch { return unavailable(); }
    });
    list.inputSchema = schema;

    const get = server.registerTool('get_shop', {
        ...publicToolMetadata('Consulter une fiche commerce', nearby),
        description: 'Get a public Kash profile and links by shop_id. Hours refer to the online shop in local time. No exact address is available for municipality-only listings.',
        inputSchema: detail.shape,
    }, async ({ shop_id }) => {
        try {
            const { shops, partial } = await load();
            const shop = shops.find(row => row.shop_id === shop_id);
            if (!shop) return partial ? unavailable() : failure('Fiche indisponible dans l’annuaire public.');
            return result({ ...summary(shop), website_url: shop.website_url, online_hours: shop.online_hours,
                ...(shop.location_precision === 'exact' && shop.point && {
                    latitude: shop.point[0], longitude: shop.point[1], street: shop.street, postcode: shop.postcode,
                }) });
        } catch { return unavailable(); }
    });
    get.inputSchema = detail;
}
