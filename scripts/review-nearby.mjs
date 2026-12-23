// Read-only. Inspect each candidate, then copy only approved hashes into nearby-selection.json.
import { createDirectory } from '../build/buyer/directory.js';
import { createCatalogues } from '../build/buyer/catalogue.js';
import { profileDigest, productDigest } from '../build/buyer/nearby.js';

const [id, ...ids] = process.argv.slice(2);
if (!/^[1-9]\d{0,9}$/.test(id) || !ids.length || ids.some(n => !/^[1-9]\d{0,18}$/.test(n))) {
    throw new Error('Usage: node scripts/review-nearby.mjs SHOP_ID PRODUCT_ID [PRODUCT_ID...]');
}
const result = await createCatalogues(createDirectory())(id);
if (!result || result.data.partial) throw new Error('No complete public catalogue for that shop.');
const { shop, data } = result;
const products = {};
const groups = {};
const items = [];
for (const pid of new Set(ids)) {
    const product = data.products.find(p => p.product_id === pid);
    if (!product) throw new Error('Missing product ' + pid);
    items.push(product);
    for (const key of product.group_ids) groups[key] = data.groups[key];
    products[pid] = productDigest(data, product);
}
// Print the reviewed content and fingerprints together. Never approve a live feed automatically.
const { point, ...summary } = shop;
const listing = shop.location_precision === 'exact' ? shop : summary;
console.log(JSON.stringify({ listing, currency:data.currency, items, groups,
    candidate: { [id]: { profile:profileDigest(shop), products } } }, null, 2));
