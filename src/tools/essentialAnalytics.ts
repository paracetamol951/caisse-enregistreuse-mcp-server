import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { getLang } from '../i18n/index.js';
import { analyticsScopes } from '../support/kashEssential.js';
import { AnalysisReadError, AnalysisReads } from '../support/essentialAnalysisReads.js';
import { analysisContext, comparisonContext, checkPeriodInput, comparePeriods, currentPeriod,
    comparisonFields, periodFields, InvalidPeriod } from '../support/essentialPeriods.js';
import { compareOutput, compareSales, overview, overviewOutput } from '../support/essentialSalesAnalysis.js';
import { productDirection, productMetric, productPerformance, productPerformanceOutput } from '../support/essentialProductAnalysis.js';
import { withProductNames } from '../support/essentialReads.js';
import { stockRecommendations, stockRecommendationsOutput } from '../support/essentialStockAnalysis.js';
import { salesPatterns, salesPatternsOutput } from '../support/essentialPatterns.js';
import { partnerCursor, registerOAuthPartnerTools, type PartnerOAuthOptions, type PartnerTool } from '../support/partnerDomainTools.js';
import { inventoryID } from './inventory.js';

type Name = keyof typeof analyticsScopes;
type Text = [english: string, french: string];
const text = ([en, fr]: Text) => getLang() === 'fr' ? fr : en;

function analysis<I extends z.ZodRawShape>(
    name: Name, title: Text, description: Text, input: I, output: z.ZodObject,
    run: (reads: AnalysisReads, args: z.infer<z.ZodObject<I>>) => Promise<unknown>,
): PartnerTool {
    const scopes = [analyticsScopes[name]];
    return {
        name, scopes,
        register(server, resolve, oauth, _unavailable, essential) {
            if (!oauth || !essential) throw new Error('Analytics require Kash Essentiel');
            const localTitle = text(title);
            const tool = server.registerTool(name, {
                title: localTitle, description: text(description),
                annotations: { title: localTitle, readOnlyHint: true, destructiveHint: false,
                    openWorldHint: false, idempotentHint: true },
                _meta: { securitySchemes: [{ type: 'oauth2', scopes }] },
                inputSchema: input as z.ZodRawShape, outputSchema: output.shape,
            }, async args => {
                const connection = await resolve(args);
                if (connection.isError) return connection;
                try {
                    const value = await run(new AnalysisReads(connection), args as z.infer<z.ZodObject<I>>);
                    const data = output.parse(value);
                    return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] };
                } catch (error) {
                    if (error instanceof AnalysisReadError) return error.result;
                    const message = error instanceof InvalidPeriod
                        ? text(['Use a preset or two inclusive dates up to today (1–360 days). The baseline must end before the selected period.',
                            'Choisir une période ou deux dates incluses jusqu’à aujourd’hui (1 à 360 jours). La comparaison doit porter sur une période antérieure.'])
                        : text(['Cannot calculate a reliable result from these reports. Try a shorter period or retry later.',
                            'Le calcul ne peut pas être établi de façon fiable. Réduire la période ou réessayer plus tard.']);
                    return { isError: true, content: [{ type: 'text', text: message }] };
                }
            });
            tool.inputSchema = z.strictObject(input);
        },
    };
}

const coverage = z.object({
    groups: z.number().int().nonnegative(), rows_read: z.number().int().nonnegative(), complete: z.boolean(),
});
const performanceOutput = comparisonContext.extend({
    ...productPerformanceOutput.shape,
    current_coverage: coverage, previous_coverage: coverage,
});
const patternsOutput = analysisContext.extend(salesPatternsOutput.shape);
const limit = z.number().int().min(1).max(50).optional();

export function registerEssentialAnalytics(server: McpServer, options: PartnerOAuthOptions) {
    if (!options.essential) throw new Error('Analytics require Kash Essentiel');
    const dates = {
        period: periodFields.period.describe(text([
            'Shop business dates. Weeks start Monday. This week/month includes today so far. Last N days exclude today. Omit for custom dates.',
            'Journées de la boutique. La semaine commence lundi. Semaine et mois en cours incluent aujourd’hui. Les N derniers jours excluent aujourd’hui. Omettre pour des dates précises.'])),
        from: periodFields.from.describe(text(['First business date inclusive. Also supply to.', 'Première journée commerciale incluse. Donner aussi to.'])),
        to: periodFields.to.describe(text(['Last date inclusive. Up to 360 days.', 'Dernière journée incluse. Maximum 360 jours.'])),
        cash_register_id: periodFields.cash_register_id.describe(text(['Omit for all registers. −9 webshop, −99 web service.',
            'Omettre pour toutes les caisses. −9 boutique en ligne, −99 service web.'])),
    };
    const comparison = {
        ...dates,
        previous_from: comparisonFields.previous_from.describe(text(['Optional earlier baseline start, inclusive. Supply both baseline dates.',
            'Début inclus de la période antérieure. Fournir aussi previous_to.'])),
        previous_to: comparisonFields.previous_to.describe(text(['Optional earlier baseline end, inclusive. Otherwise use the equivalent previous week/month or preceding days.',
            'Fin incluse de la période antérieure. Par défaut, semaine ou mois précédent comparable, sinon les jours précédents à durée égale.'])),
    };
    const tools = [
        analysis('business_overview', ['Business overview', 'Faire le bilan du commerce'],
            ['Overview for a business period, today by default. Includes net sales, signed refunds, average gross ticket and up to ten registers. includes_open_day indicates provisional totals.',
                'Bilan de la journée ou de la période, aujourd’hui par défaut. Ventes nettes, remboursements signés, panier moyen brut et dix premières caisses. Le champ includes_open_day indique des totaux provisoires.'],
            dates, overviewOutput, async (reads, args) => {
                checkPeriodInput(args);
                const clock = await reads.clock(args.cash_register_id);
                const current = currentPeriod(args, clock.business_day, 'today');
                return overview({ ...clock, current }, await reads.sales(clock, current));
            }),
        analysis('sales_compare', ['Compare sales periods', 'Comparer les ventes de deux périodes'],
            ['Changes in sales, ticket counts, gross ticket averages and refunds. Defaults to this week versus the same weekdays last week. equal_duration indicates comparable spans. Percent is null for a nonpositive baseline.',
                'Écarts de ventes, nombre de tickets, panier moyen brut et remboursements. Par défaut, semaine en cours et mêmes jours de la semaine passée. Le champ equal_duration compare les durées. Pourcentage absent si la base est nulle ou négative.'],
            comparison, compareOutput, async (reads, args) => {
                checkPeriodInput(args);
                const clock = await reads.clock(args.cash_register_id);
                const periods = comparePeriods(args, clock.business_day, 'this_week');
                const [current, previous] = await Promise.all([reads.sales(clock, periods.current), reads.sales(clock, periods.previous)]);
                return compareSales({ ...clock, ...periods }, current, previous);
            }),
        analysis('product_performance', ['Compare product performance', 'Repérer les hausses et baisses par produit'],
            ['Changes in net sales or quantities ranked by absolute difference. Defaults to this month versus the same days last month. Up to 400 groups per period. The complete flag indicates coverage. Current names require catalog.read.',
                'Classement des écarts de ventes nettes ou de quantités par valeur absolue. Par défaut, mois en cours et mêmes jours du mois passé. Jusqu’à 400 groupes par période. Le champ complete indique la couverture. Noms actuels avec catalog.read.'],
            { ...comparison,
                metric: productMetric.optional().describe(text(['Defaults to net sales. Use quantity for units.', 'Ventes nettes par défaut. Choisir quantity pour les unités.'])),
                direction: productDirection.optional().describe(text(['Declines, gains or all changes (default).', 'Baisses, hausses ou tous les écarts (par défaut).'])),
                limit: limit.describe(text(['Maximum number of products, default 10.', 'Nombre maximal de produits, 10 par défaut.'])),
            }, performanceOutput, async (reads, args) => {
                checkPeriodInput(args);
                const clock = await reads.clock(args.cash_register_id);
                const periods = comparePeriods(args, clock.business_day, 'this_month');
                const [a, b] = await Promise.all([reads.products(clock, periods.current), reads.products(clock, periods.previous)]);
                const result = productPerformance(a, b, {
                    metric: args.metric ?? 'net_sales_amount', direction: args.direction ?? 'all', limit: args.limit ?? 10,
                });
                const describe = (period: typeof a) => ({ groups: period.groups, rows_read: period.rows.length, complete: period.complete });
                return { ...clock, ...periods, ...result,
                    data: await withProductNames(result.data, reads.labels()),
                    current_coverage: describe(a), previous_coverage: describe(b) };
            }),
        analysis('stock_recommendations', ['Review restocking priorities', 'Identifier les articles à réapprovisionner'],
            ['Stock priorities per page with next_cursor even for empty results. Untracked stock is separate from shortages. The gap measures the threshold shortfall only. No demand forecast or supplier orders.',
                'Priorités par page selon le stock et le seuil. Le curseur next_cursor peut exister sur une page vide. Les stocks non suivis sont distincts des ruptures. L’écart au seuil ne fixe pas la quantité à commander. Aucune commande fournisseur.'],
            { product_id: inventoryID.optional(), department_id: z.number().int().nonnegative().optional(), supplier_id: inventoryID.optional(),
                alerts_only: z.boolean().optional().describe(text([
                    'Use true for a large catalogue. Only tracked products at or below threshold will be examined. Omit to also check tracking.',
                    'Pour un grand catalogue, choisir true pour cibler les articles suivis au seuil ou en dessous. Omettre pour vérifier aussi le suivi.'])),
                limit: limit.describe(text(['Products examined per page, default 50.', 'Produits examinés par page, 50 par défaut.'])),
                cursor: partnerCursor.optional().describe(text(['Copy pagination.next_cursor with the same filters.', 'Recopier pagination.next_cursor avec les mêmes filtres.'])),
            }, stockRecommendationsOutput.extend({ alerts_only: z.boolean() }), async (reads, { cursor, limit, alerts_only, ...filters }) => {
                const page = await reads.balances({
                    ...filters, at_or_below_threshold: alerts_only ? 'true' : undefined,
                }, { limit: limit ?? 50, cursor });
                return { ...stockRecommendations(page, !!cursor), alerts_only: alerts_only ?? false };
            }),
        analysis('sales_patterns', ['Analyze weekdays and local hours', 'Analyser les ventes par jour et par heure'],
            ['Weekday averages including zero-sale dates and local hourly totals over the last 28 completed days by default. Order counts include refunds and do not measure footfall. totals_match compares available report totals.',
                'Par défaut, 28 journées terminées. Moyennes par jour de semaine, jours sans vente inclus, et totaux par heure locale. Les pièces incluent les avoirs et ne mesurent pas les visiteurs. Le champ totals_match compare les totaux disponibles.'],
            dates, patternsOutput, async (reads, args) => {
                checkPeriodInput(args);
                const clock = await reads.clock(args.cash_register_id);
                const current = currentPeriod(args, clock.business_day, 'last_28_days');
                const [sales, hours] = await Promise.all([reads.sales(clock, current), reads.hours(clock, current)]);
                return { ...clock, current, ...salesPatterns(sales, hours) };
            }),
    ];
    registerOAuthPartnerTools(server, tools, options);
}
