export function partnerApplicationMode(): boolean {
    return process.env.KASH_PARTNER_OAUTH_ACCESS_TOKEN !== undefined || process.env.KASH_PARTNER_OAUTH_SHOP_ID !== undefined;
}
