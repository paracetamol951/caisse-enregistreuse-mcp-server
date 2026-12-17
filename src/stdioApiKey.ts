import { acknowledgementSchema, checkedWorkerResult } from './support/workerOutputs.js';
import { version } from './runtime.js';
import { t } from './i18n/index.js';
// __I18N_READY__
﻿// src/stdio.ts
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z, ZodTypeAny } from 'zod';
import { registerPrompts } from './prompts/index.js';
// ⬇️ IMPORTANT : garde bien les suffixes ".js" car le build ESM référencera build/*.js
import { registerAuthTools } from './tools/auth.js';
import { registerSalesTools } from './tools/sales.js';
import { registerDataTools } from './tools/data.js';
import { setSessionAuth, getSessionAuth } from './context.js';
import { registerVatTools } from './tools/vats.js';
import { registerCatalogTools } from './tools/catalog.js';
import { registerResources } from './resources/index.js';
import { guideInstructions, registerGuide } from './resources/guide.js';
import { registerClientTools } from './tools/clients.js';
import { registerPaymentModeTools } from './tools/payment_modes.js';
import { registerStdioAsyncOperationTools } from './tools/asyncOperations.js';
import { cartQuoteToolName, registerStdioCartQuoteTool } from './tools/cartQuote.js';
import { registerStdioDiscountVoucherTools } from './tools/discountVouchers.js';
import { registerStdioLoyaltyGiftCardTools } from './tools/loyaltyGiftCards.js';
import { invoiceDocumentsToolName, registerStdioPartnerReadTools, salesSummaryToolName } from './tools/partnerReads.js';
import { registerStdioStockTools } from './tools/stock.js';
import { registerStdioPurchaseTools } from './tools/purchases.js';
import { registerStdioTimelineTools } from './tools/timeline.js';
import { registerStdioAgendaTools } from './tools/agenda.js';
import { registerStdioMerchantReads } from './tools/merchantReads.js';
import { registerStdioMerchantWrites } from './tools/merchantWrites.js';

// ==== Session globale (STDIO: une seule connexion) ====
type AuthState = { ok: boolean; SHOPID?: string; APIKEY?: string; scopes?: string[] };

/** Vérifie qu'un objet est un ZodRawShape (Record<string, ZodTypeAny>) */
function isZodRawShape(x: unknown): x is Record<string, ZodTypeAny> {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
    for (const v of Object.values(x as Record<string, unknown>)) {
        if (!v || typeof v !== 'object' || !(v as any)._def) return false;
    }
    return true;
}

/** Normalise en ZodRawShape ; log si correction appliquée */
function ensureZodRawShape(
    maybeShape: unknown,
    kind: 'inputSchema' | 'outputSchema',
    toolName: string
): Record<string, ZodTypeAny> {
    if (isZodRawShape(maybeShape)) return maybeShape;
    process.stderr.write(`[caisse][patch] ${kind} absent/non-ZodRawShape → {} pour ${toolName}\n`);
    return {};
}

export async function startApiKeyStdio() {
    const envShop = process.env.SHOPID ?? process.env.MCP_SHOPID;
    const envKey = process.env.APIKEY ?? process.env.MCP_APIKEY;
    if (!getSessionAuth() && envShop && envKey) {
        setSessionAuth({ ok: true, SHOPID: envShop, APIKEY: envKey, scopes: ['*'] });
        process.stderr.write('[caisse][auth] Session initialisée depuis variables d’environnement.\n');
    }
    // --- Logs de contexte ---
    try {
        // @ts-ignore
        const __dir = typeof __dirname !== 'undefined' ? __dirname : '(no __dirname)';
        process.stderr.write(`[caisse][path] __dirname=${__dir}\n`);
        process.stderr.write(`[caisse][env] API_BASE=${process.env.API_BASE ?? ''} \n`);
    } catch { }

    // --- Création du serveur MCP ---
    const profile = /^kash_[a-f0-9]{64}$/.test(process.env.KASH_PARTNER_API_KEY ?? '') ? 'managedStdio' : 'stdio';
    const server = new McpServer({
        name: 'caisse-enregistreuse-api',
        version,
    }, { instructions: guideInstructions(profile) });
    

    // --- Wrapper registerTool : forcera inputSchema/outputSchema en ZodRawShape ---
    const registeredToolNames: string[] = [];
    registeredToolNames.push(...registerStdioAsyncOperationTools(server));
    if (registerStdioCartQuoteTool(server)) registeredToolNames.push(cartQuoteToolName);
    registeredToolNames.push(...registerStdioDiscountVoucherTools(server));
    registeredToolNames.push(...registerStdioLoyaltyGiftCardTools(server));
    if (registerStdioPartnerReadTools(server)) registeredToolNames.push(salesSummaryToolName, invoiceDocumentsToolName);
    registeredToolNames.push(...registerStdioStockTools(server));
    registeredToolNames.push(...registerStdioPurchaseTools(server));
    registeredToolNames.push(...registerStdioTimelineTools(server));
    registeredToolNames.push(...registerStdioAgendaTools(server));
    registeredToolNames.push(...registerStdioMerchantReads(server));
    registeredToolNames.push(...registerStdioMerchantWrites(server));
    const _registerTool = (server as any).registerTool.bind(server);

    (server as any).registerTool = function (
        name: string,
        meta: {
            title?: string;
            description?: string;
            inputSchema?: Record<string, ZodTypeAny>;
            outputSchema?: Record<string, ZodTypeAny>;
            annotations?: any;
            _meta?: Record<string, unknown>;
        } = {},
        handler: any
    ) {
        meta.inputSchema = ensureZodRawShape(meta.inputSchema, 'inputSchema', name);

        // Si un outputSchema est fourni mais pas conforme, on le normalise.
        if (meta.outputSchema !== undefined) {
            meta.outputSchema = ensureZodRawShape(meta.outputSchema, 'outputSchema', name);
        }

        registeredToolNames.push(name);
        const output = acknowledgementSchema(name);
        if (output) {
            return _registerTool(name, { ...meta, outputSchema: output.shape }, async (...args: unknown[]) =>
                checkedWorkerResult(await handler(...args), output, false));
        }
        return _registerTool(name, meta, handler);
    };

    // --- Enregistrement des outils métier ---
    try {
        registerAuthTools(server);
        registerSalesTools(server);
        registerDataTools(server);
        registerVatTools(server);
        registerCatalogTools(server);
        //registerAccountTools(server);
        registerClientTools(server);
        registerPaymentModeTools(server);

        registerPrompts(server);    // in stdio.ts

        registerGuide(server, profile);
        registerResources(server);

        process.stderr.write(`[caisse][info] Tools enregistrés : ${JSON.stringify(registeredToolNames)}\n`);
    } catch (e: any) {
        process.stderr.write(`[caisse][error] Echec registerXTools: ${e?.stack || e}\n`);
    }

    // --- Tool "ping" minimal (inputSchema sous forme de shape, pas z.object) ---
    (server as any).registerTool(
        'ping',
        {
            title: t('tools.ping.title'),
            description: t('tools.ping.description'),
            inputSchema: { msg: z.string().optional() }, // ✅ ZodRawShape
        },
        async ({ msg }: { msg?: string }) => ({
            content: [{ type: 'text', text: `pong${msg ? ': ' + msg : ''}` }],
            structuredContent: { ok: true, echo: msg ?? null },
        })
    );

    process.stderr.write(`[caisse][info] Tools finaux: ${JSON.stringify(registeredToolNames)}\n`);

    // --- Démarrage en STDIO ---
    const transport = new StdioServerTransport();
    await server.connect(transport);
    process.stderr.write(`[caisse][info] Server started and connected successfully (stdio)\n`);
}

