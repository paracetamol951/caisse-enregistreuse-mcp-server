import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

export function isMerchantDocumentUrl(value: unknown, issuer: string): value is string {
    const prefix = issuer + '/oauth/order-document?ref=';
    return typeof value === 'string' && value.startsWith(prefix) && /^[a-f0-9]{80,2048}$/.test(value.slice(prefix.length));
}

export function merchantFileFields(issuer: string) {
    const prefix = issuer + '/oauth/merchant-file?ref=';
    return {
        open_url: z.string().refine(value => value.startsWith(prefix) && /^[a-f0-9]{80,2048}$/.test(value.slice(prefix.length))),
        expires_at: z.iso.datetime().refine(value => {
            const ttl = Date.parse(value) - Date.now();
            return ttl > 0 && ttl <= 630_000; // Ten minutes plus clock skew.
        }),
    };
}

export type MerchantView = {
    issuer: string;
    name: string;
    scopes: ReadonlySet<string>;
    format: unknown;
};

// Legacy workers vary column types by shop and by API version. Accept scalar
// values only. A new PHP column must be reviewed before it reaches either view.
const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]).optional();
function fields(names: string) {
    return Object.fromEntries(names.trim().split(/\s+/).map(key => [key, scalar]));
}

const client = z.object(fields('id nom prenom email telephone civilite'));
const article = z.object(fields(
    'id idcommande idplu idrayon nom quantite prix prixunitaire prixinitial prixfinal prixht prixttc ' +
    'tva tauxtva tauxtva2 idtva totaltva montantTvaDeductible tauxreduction montantreduction reduction totalreduction ' +
    'total position preparation idarticleparent idparent poids unite remise montant sousTotal totalHT totalTTC ' +
    'idDeclinaison0 idDeclinaison1 idDeclinaison2 idDeclinaison3 idDeclinaison4'
));
const detail = z.object({
    ...fields('id orderID alivrer choixlivraison datecreation datevaleur datevalidation dureePrepa dureePrepaOK ' +
        'expediee factureEnvoyee idcaisse idinterne idmodepaiement idtable idutilisateur livraisonTerminee ' +
        'modepaiement montantpaye nbarticles numbippeur numcouverts pointsfidelite preparation ' +
        'prixfinal prixinitial readyprepa remboursement terminee titre totalreduction totaltva typetva'),
    // PHP preserves the article IDs as numeric array keys, including on archived orders.
    articles: z.union([z.array(article), z.record(z.string().regex(/^-?\d+$/), article)]).nullish(),
    idcompteclient: scalar, client: client.nullish(),
    document_url: z.string().optional(),
});
const method = z.object(fields('id name')).nullish();
const order = z.object({
    ...fields('id totalPrice paidAmount invoiceNumber preparation prepared completed valueDate creationDate ' +
        'content tableID'),
    devliveryMethod: method, deliveryMethod: method,
    client: z.object(fields('id name email phone')).nullish(),
});
const settings = z.object(fields(
    'shopID shopName email companyRegistrationNum taxRegistrationNum adressline1 postCode city country lat lng ' +
    'phone urlwebsite defaultAccountingChapter pdffooter receiptHeader receiptFooter defaultVatID currency language ' +
    'pricesAreProvidedTaxIncluded deliv_tablePlan deliv_takeAway deliv_drivethru deliv_deliver deliv_bar deliv_relayDeposit ' +
    'deliv_default receipt_showVat receipt_showShopName receipt_showCashbox receipt_showSeller receipt_showClient ' +
    'receipt_showAddress receipt_showCompanyRegistrationNum receipt_showClientSurname receipt_showClientPhone ' +
    'receipt_showGlobalVat receipt_showComment receipt_showPricesBeforeTaxes orderRequires_deliveryChoice ' +
    'orderRequires_name orderRequires_surname orderRequires_address orderRequires_email orderRequires_phone ' +
    'orderRequires_date orderRequires_CompanyRegistrationNum orderRequires_comment enable_stock enable_barcodes ' +
    'enable_departments enable_departmentsGroups enable_credits enable_descriptionsForItems enable_variations ' +
    'enable_delivShop enable_relayDeposit enable_descriptionForVariations enable_dateOfConsumption enable_coupons ' +
    'enable_weightForItems isWebShopEnabled webShopLang webShopCol1 webShopCol2 webShopCol3 webShopColT1 webShopColT2 webShopColT3'
));

const tables = {
    data_list_clients: z.object(fields(
        'id datecreation nom prenom email telephone telephone2 adresseligne1 adresseligne2 ' +
        'codepostal ville pays numtva rcs codeBarre smsaccord smsmarketingaccord emailaccord emailMarketingaccord ' +
        'idgroupeclient codeComptable Position'
    )),
    data_list_pending_orders: z.object(fields(
        'id idcompteclient prixfinal montantpaye idinterne choixlivraison preparation prepared terminee ' +
        'datevaleur datecreation contenuclair idtable'
    )),
    data_list_users: z.object(fields('id nom droits state version')),
};
export function protectedList(name: string): name is keyof typeof tables {
    return Object.hasOwn(tables, name);
}

const paging = { partial: z.literal(true).optional(), nextCursor: z.string().optional() };
function tableOutput(row: z.ZodObject) {
    return z.object({ data: z.union([z.array(row), z.string()]), ...paging });
}
export const essentialPendingOrders = tableOutput(tables.data_list_pending_orders.omit({ idcompteclient: true }));
const outputs: Readonly<Record<string, z.ZodObject>> = {
    data_list_clients: tableOutput(tables.data_list_clients),
    data_list_pending_orders: tableOutput(tables.data_list_pending_orders),
    data_list_users: tableOutput(tables.data_list_users),
    data_list_orders: z.object({ data: z.array(order), ...paging }),
    order_detail: detail,
    account_show_infos: settings,
};

// Discovery advertises the union of possible fields. Effective access is
// evaluated anew on every call, even on a replay or a later page.
export function merchantReadOutput(name: string): z.ZodObject | undefined {
    if (Object.hasOwn(outputs, name)) return outputs[name];
}

function csvCell(value: string) {
    // Preserve numeric amounts and neutralize formulas in customer-provided text.
    if (/^\s*[=+@-]/.test(value) && !/^[+-]?\d+(\.\d+)?$/.test(value)) value = "'" + value;
    return '"' + value.replaceAll('"', '""') + '"';
}

function htmlCell(value: string) {
    return '<td>' + value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') + '</td>';
}

function renderTable(rows: Record<string, unknown>[], columns: string[], format: 'html' | 'csv') {
    const render = format === 'csv'
        ? (values: string[]) => values.map(csvCell).join(',') + '\r\n'
        : (values: string[]) => '<tr>' + values.map(htmlCell).join('') + '</tr>';
    const body = render(columns) + rows.map(row => render(columns.map(key => String(row[key] ?? '')))).join('');
    return format === 'html' ? '<table>' + body + '</table>' : body;
}

export function merchantReadResult(view: MerchantView, data: Record<string, unknown>): CallToolResult {
    const { name, scopes, format } = view;
    const contacts = scopes.has('customers.read');
    if (name === 'order_detail') {
        if (!contacts) {
            delete data.client;
            delete data.idcompteclient;
        }
        if (!scopes.has('invoices.read') || !isMerchantDocumentUrl(data.document_url, view.issuer)) {
            delete data.document_url;
        }
    }
    if (name === 'data_list_orders' && !contacts) {
        for (const row of data.data as z.infer<typeof order>[]) delete row.client;
    }
    if (protectedList(name)) {
        // A preformatted upstream string cannot be checked against the column list.
        if (!Array.isArray(data.data)) throw new Error('Expected structured Kash rows');
        const rows: Record<string, unknown>[] = data.data;
        if (name === 'data_list_pending_orders' && !contacts) {
            for (const row of rows) delete row.idcompteclient;
        }
        if (format === 'csv' || format === 'html') {
            const columns = Object.keys(tables[name].shape).filter(key =>
                (contacts || key !== 'idcompteclient') && (!rows.length || rows.some(row => Object.hasOwn(row, key))));
            data.data = renderTable(rows, columns, format);
        }
    }
    const value = data.data ?? data;
    const text = typeof value === 'string' ? value : JSON.stringify(data.partial ? data : value, null, 2);
    const prefix = data.partial ? 'Partial list. Pass structuredContent.nextCursor as cursor.\n' : '';
    return {
        content: [{ type: 'text', text: prefix + (text.length > 40000 ? text.slice(0, 40000) + '…(truncated)' : text) }],
        structuredContent: data,
    };
}
