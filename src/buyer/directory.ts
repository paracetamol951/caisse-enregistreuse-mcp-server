import { z } from 'zod';

const origin = 'https://caisse.enregistreuse.fr';
const maxBytes = 4 * 1024 * 1024;
export const shopId = z.string().regex(/^[1-9][0-9]{0,9}$/);
export const service = z.enum(['emporter', 'sur-place', 'livraison', 'expedition', 'drive', 'comptoir', 'retrait']);
const weekday = z.enum(['monday','tuesday','wednesday','thursday','friday','saturday','sunday']);
const publicUrl = z.string().max(2048).refine(value => {
    if (!/^https?:\/\/[^\s\\]+$/i.test(value) || !URL.canParse(value)) return false;
    const url = new URL(value);
    return !url.username && !url.password && !url.search && !url.hash;
});

// Strip unrecognised fields at the boundary. The feed never contains a visitor's location.
const profile = z.object({
    shop_id: shopId, name: z.string().min(1).max(260), city: z.string().min(1).max(180),
    country: z.string().max(180), country_code: z.string().regex(/^([A-Z]{2})?$/),
    category: z.string().max(100), activity: z.string().max(180),
    profile_url: z.string().regex(/^https:\/\/caisse\.enregistreuse\.fr\/commerces\/[1-9][0-9]{0,9}-[a-z0-9-]{1,95}\/$/),
    store_url: publicUrl, website_url: publicUrl.nullable(),
    services: z.array(service).max(7),
    online_ordering: z.enum(['open','closed','catalog_only']),
    online_hours: z.object({
        mode: z.enum(['always','closed','weekly','when_connected','unknown']),
        today: weekday,
        week: z.partialRecord(weekday, z.array(z.string().regex(/^\d\d:\d\d-\d\d:\d\d$/)).max(48)),
    }),
    location_precision: z.enum(['exact','municipality','unknown']),
    point: z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180)]).nullable(),
    street: z.string().max(260).optional(), postcode: z.string().max(32).optional(),
}).refine(shop => shop.profile_url.startsWith(origin + '/commerces/' + shop.shop_id + '-')
    && (shop.location_precision === 'unknown') === (shop.point === null)
    && (shop.location_precision === 'exact' || (shop.street === undefined && shop.postcode === undefined)));

export type Shop = z.infer<typeof profile>;
const feed = z.object({
    version: z.literal(1), partial: z.boolean(), valid_for_ms: z.number().int().min(0).max(15000),
    shops: z.array(profile).max(5000),
});
type Feed = z.infer<typeof feed>;

export function feedUrl(path: '/shop-directory-feed.php' | '/shop-catalog-feed.php', base = origin): URL {
    if (base !== origin && !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(base)) {
        throw new Error('Invalid buyer directory origin');
    }
    return new URL(path, base);
}

export async function readFeed(url: URL, maxBytes: number): Promise<unknown> {
    const response = await fetch(url, {
        headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (response.status !== 200 || !response.body || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')
        || Number(response.headers.get('content-length')) > maxBytes) {
        await response.body?.cancel();
        throw new Error('Directory unavailable');
    }
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of response.body) {
        size += part.byteLength;
        if (size > maxBytes) throw new Error('Directory response too large');
        parts.push(Buffer.from(part));
    }
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

// One process-wide snapshot and at most one HTTP request, irrespective of searches or shop IDs.
// PHP owns consent, hours and the long-lived cache. No stale fallback after the advertised deadline.
export function createDirectory(base = origin, now = () => performance.now(), include?: (shop: Shop) => boolean) {
    const url = feedUrl('/shop-directory-feed.php', base);
    let current: Feed | undefined;
    let pending: Promise<Feed> | undefined;
    let expires = 0;
    let retryAt = 0;
    return async (): Promise<Feed> => {
        const started = now();
        if (current && started < expires) return current;
        if (started < retryAt) throw new Error('Directory unavailable');
        if (!pending) {
            pending = readFeed(url, maxBytes).then(raw => {
                const data = feed.parse(raw);
                if (include) data.shops = data.shops.filter(include);
                current = data;
                expires = started + data.valid_for_ms;
                return data;
            }).catch(error => {
                current = undefined;
                retryAt = now() + 10000;
                throw error;
            }).finally(() => { pending = undefined; });
        }
        return pending;
    };
}

export type Directory = ReturnType<typeof createDirectory>;
