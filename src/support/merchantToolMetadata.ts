import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { getLang } from '../i18n/index.js';
import { merchantFrenchTitles, merchantFrenchDescriptions } from './merchantFrench.js';
import { essentialRegisterAlias, essentialToolMetadata } from './kashEssential.js';
import { merchantConfirmationFields } from './merchantConfirmationHelp.js';
import { merchantDateHelp } from './merchantDateHelp.js';

// Each type selects one grant. Only payments combines two read scopes.
export const exportPermissions = 'sales → reports.read, sales_lines → sales.read, payments → sales.read + payments.read, vat → reports.read, purchase_orders → purchase_orders.read, expenses → expenses.read, catalog → catalog.read, customers → customers.read';

// Hosted merchant descriptions are independent of the STDIO workflow. Keep
// dependencies, confirmations and side effects explicit without routing calls
// to other tools. The task guide documents how the operations fit together.
const descriptions: Readonly<Record<string, string>> = {
    timeline_get_range: 'Timeline bounds include history_from and exclude history_to. The today field is the current business day in the connected shop.',
    data_list_products: "Browse the unfiltered product list with prices, barcodes, departments, stock, effective thresholds and their sources. Buying prices depend on shop settings. Continue with nextCursor.",
    account_show_infos: "Read the connected shop’s settings, including receipt options, tax and delivery details and enabled features. Invoice prerequisites include shopName, adressline1 and companyRegistrationNum. Change shop settings in Kash.click.",
    client_add: "Add a basic contact using only name, email or phone after checking for duplicates. With email, confirm the address and possible automatic welcome email first. Use Kash for mandatory billing details.",
    client_edit: "Edit only the name, email or phone of a contact by id. Set confirm=true after approval of the shop, customer and exact changes. Omitted fields stay unchanged. No welcome email is sent.",
    data_list_clients: "Browse the contact directory page by page without search filters. Requires customers.read. JSON, CSV and HTML expose the same fields. Continue with nextCursor.",
    data_list_pending_orders: "Browse the current pending queue without a date range in JSON, CSV or HTML. Notes are omitted. Customer IDs require customers.read.",
    order_detail: "Read one sale and its lines together by order_id, without notes. Customer details require customers.read and document links require invoices.read. This view supplies no edit version.",
    client_delete: "Irreversibly anonymize the customer after the merchant confirms the exact customer ID. Accounting records and the ID are retained.",
    mailbox_delete_folder: "Delete the confirmed folder and move its messages back to the inbox. Messages are retained.",
    delivery_quote: "Estimate delivery eligibility, minimum, fee and total for a known amount, zone_id and scheduled_at. Confirm the price at checkout.",
    data_list_delivery_men: "Browse the shop’s courier directory as text fields in JSON, CSV or HTML.",
    data_list_delivery_zones: "List configured delivery zones. Fees and order minimums at a particular time require a separate quote.",
    order_create: "Create an unpaid quote from items, optionally with a table or guest count. Confirm lines. Omit payment or use 0 or -2. Use idClient for an existing contact. Inline details can create or merge a customer and trigger a welcome email. Never retry through a different tool.",
    order_edit: "After confirmation, append items or change the table or guest count on an unpaid draft. Items add lines without replacing existing quantities. Use payment -2 or 0. Inline details can create or merge a customer and trigger a welcome email. Invoicing and payment are separate.",
    export_sales_async: "Queue a CSV of validated sales with reports.read. Use local business dates, from inclusive and to exclusive, up to 366 days. Set confirm=true only after the merchant confirms the shop, period and optional register. Save the operation ID. Retry only with the same idempotencyKey and arguments.",
    export_data_async: `Queue a CSV or JSONL export. Set confirm=true only after approval of the shop, type, format and filters. Save the operation ID and type. Customer files open privately in Kash. Required scopes by type — ${exportPermissions}.`,
    prepare_catalog_import: "Queue a catalog CSV preview with catalog.read. Review all pages and errors before asking for approval. Applying changes separately requires catalog.write on the same connection.",
    prepare_customer_import: "Queue a UTF-8 customer CSV preview with customers.read. Include id for updates. Empty cells preserve existing values. Omit address comments. Review all rows before approval. Applying changes also requires customers.write on the same connection.",
    confirm_catalog_import: "Apply only the approved preview with apply=true and catalog.write. For templateVersion=2 also require catalog.read and an active manager or administrator. Prices and visibility can change online when the import completes.",
    confirm_customer_import: "Apply only the approved customer preview with apply=true, its operationId and previewToken. Requires customers.read and customers.write and an active manager or administrator.",
    get_async_operation: "Check status, summary and errors on the original shop connection. Keep the same operationId, operationKind and operationType. Wait for succeeded before retrieving an export. For imports, awaiting_confirmation returns a private previewToken for the reviewed changes.",
    get_async_operation_result: "Use the original connection, operationId, operationKind and operationType. For a succeeded export, read the file or manifest by part. Show private customer links only to the merchant, one per file or part. Never fetch or forward them. For import previews or outcomes, pass nextAfter as after until null.",
    purchase_material_create: "Create a uniquely named material with zero stock. Opening stock is recorded separately.",
    purchase_material_value: "Set the average purchase price before tax per stock unit after confirmation. Requires the observed quantity and unit. Stock is unchanged.",
    purchase_expense_mark_paid: "Record when and how an expense was paid in full after confirming the amount, supplier and current version. This initiates no bank transfer and cannot record partial settlement.",
    purchase_order_dispatch_preview: "Review channel, test mode and postal credits without sending. Show approval_url only to the merchant. Never open or forward it. A null link allows review only. Approval expires within ten minutes.",
    purchase_order_dispatch: "Send only after personal approval in Kash. Postal mail costs credits. A confirmed draft becomes an order. Check pending or unknown outcomes before any retry with the same key and arguments.",
    purchase_reminder_preview: "Group overdue orders by supplier without sending. Show each approval_url only to the merchant. Never open or forward it. A null link allows review only. Approval expires within ten minutes.",
    purchase_reminder_send: "Send one email per supplier group only after personal approval in Kash for that group. Check each pending or unknown outcome before any retry with the same key and arguments.",
    stock_receive: "For products delivered without a purchase order, confirm and add quantities in stock units by productID. Untracked stock starts at zero. Costs apply only to this receipt. Record the delivery once, even if another receipt method is available. Retry only with the same key and quantities.",
    purchase_order_create_draft: "Prepare a draft for an active supplier with purchase_orders.write. No stock or price changes and nothing is sent. For materialID, use packs and price per pack with materials.read. Supply the latest offerVersion or a suggestionVersion, which also requires purchase_orders.read.",
    purchase_order_replace_draft: "Replace all draft lines with purchase_orders.write after confirming changes and removals. For materialID, verify packs and price per pack with materials.read. Supply the latest offerVersion or a suggestionVersion, which also requires purchase_orders.read.",
    purchase_order_receipt_preview: "Preview line IDs, packs and quantities with purchase_orders.read and receipts.read. Set destination=material for raw materials, which also requires materials.read. No stock is reserved.",
    purchase_order_receive: "For a linked purchase order, post confirmed preview quantities by orderLineID against the reviewed version. Requires purchase_orders.read and receipts.write, plus materials.write for destination=material. Stock increases and remaining quantities stay open. Never also post a direct receipt.",
    purchase_direct_receive: "Without a purchase order, confirm packs, packSize and destinations. Never also add these goods as a second stock receipt. Requires receipts.write plus catalog.write for article and materials.write for material. Costs require purchase_costs.write. Article unitBuyingPriceHT is per stock unit and leaves the product price unchanged. Material purchaseCost is the line total, unknown if omitted. A none line records only a label. Retry with the original key and data.",
    timeline_archive_group: "Archive a group after confirming the event count. Historical event links remain intact.",
    agenda_appointment_create: "Reserve an available appointment after confirmation of local time, staff, customer, services and calculated total. Creates an unpaid quote.",
    agenda_appointment_transition: "Confirm the current appointment status and exact action. Cancellation or absence releases the slot. Stock and deposit stay unchanged. Check planned messages in the receipt.",
    customer_list: "Search for a customer or duplicates by name (q), email, phone, SIRET, barcode or groupID. All supplied filters must match. Review every page and resolve ambiguous matches before creating a record.",
    order_list: "Search current and archived orders by invoiceNumber, orderID, customer, product, payment or settlement. Use dateBasis for business, creation, planned or validation dates. Invoice numbers differ from order IDs. The status=validated filter selects validated sales. The end date is exclusive.",
    order_document_list: "For one orderID, find available commercial documents, their document IDs and the current order version before requesting a PDF link.",
    order_document_download: "Get a private Kash PDF link for one orderID and documentID using the current version. The pdf ID identifies an invoice or credit note. Show the link only to the merchant for up to 10 minutes. Never fetch or forward it.",
    order_transition: "Confirm the current total and action (confirm=true) and stock effects (confirm_stock=true). Only action=validate issues a numbered unpaid invoice and requires confirm_invoice=true and cash_register_id. No payment is recorded.",
    order_line_remove: "Remove one editable line from an eligible unpaid draft. Confirm the line, current version, remaining total and stock effects. Keep at least one line. For unsupported drafts, use Kash.",
    order_draft_discard: "Discard an eligible unpaid draft after confirming its current version, gross total and stock effects. For a full cancellation of a validated sale, use the cash register.",
    payment_get: "Inspect one known payment_id for its sale, allocation, masked reference and any linked reversal.",
    order_return_create: "Issue a credit note for a previewed return after confirming the credit, local refund record and stock effects. No bank or terminal refund is initiated. For a sale cancellation, use the cash register.",
    order_line_preparation_update: "Confirm the ticket, station and line (confirm=true) and the possible stock deduction (confirm_stock=true) before marking it ready. Other stations can keep the ticket open.",
    order_fulfillment_update: "Change the fulfillment method after confirming the current order, new method, time, fee and resulting gross total.",
    order_shipment_update: "Replace the current shipment details after confirming line quantities and parcel weights. This action neither ships parcels nor notifies customers.",
    product_options: "Read ordered product or department choices for cart pricing. A selection has one choice per reached group and stops at an ending choice.",
    product_create: "Create one product after checking for duplicates and confirming its price, tax, department, unit and online visibility. An enabled storefront may display it immediately unless hidden. Stock starts untracked.",
    product_update: "Update only confirmed fields of one product at its current version. Price and visibility changes can affect the online shop immediately. Omitted fields and stock quantities stay unchanged.",
    product_archive: "Withdraw a product from sale, including the online shop, after checking active uses and confirming the change. Historical orders and stock records are retained.",
    order_dispatch_preview: "Preview the document, quota and test mode without sending. Show approval_url only to the merchant. Never open or forward it. A null link allows review only. Approval expires within ten minutes.",
    order_dispatch: "Email the document only after personal approval in Kash. Stop if declined or expired. The accepted status confirms submission only. Check unknown outcomes before acting. Never resend automatically or change keys after a timeout.",
    customer_create: "Create a customer with a stable external_id and structured fields such as billing address or registration number. Check duplicates and confirm the identity and details first. Returns the saved record and version.",
    customer_update: "Edit a customer by customer_id and expected_version, including address or business details. Confirm the changes. Omitted fields stay unchanged and null clears a field. Consent fields are excluded.",
    order_create_json: "Save a priced catalog cart as an unpaid quote or open order with external_id and expected_total. Confirm the type, customer, lines, gross total and possible immediate stock reservation. Payment is separate. Never duplicate an uncertain submission through another tool.",
    order_update: "Set an existing line’s new positive quantity with set_quantity, add lines or change the customer on an eligible draft. Confirm the resulting gross total and use the lines-only snapshot_version. Removing a line requires separate stock approval and a dedicated action.",
    order_payment_record: "Record only money already received, after approval of the exact preview. Even a partial first ordinary payment validates and numbers an eligible draft. Full settlement closes the sale. No bank or terminal charge.",
    mailbox_request_send: "Draft an email via the Kash.click Mailbox API. Exclude private links. Show approval_url only to the merchant. Never open or forward it. The merchant approves the recipient and text in Kash to trigger sending.",
    mailbox_request_reply: "Draft a reply via the Kash.click Mailbox API. Exclude private links. Show approval_url only to the merchant. Never open or forward it. The merchant approves the recipient and text in Kash to trigger sending.",
    timeline_create_event: "Record an event on its business date through the Kash.click Partner API for activity timelines. A unique idempotency_key is required unless both external identifiers are supplied.",
    timeline_update_event: "Edit supplied fields of an active event through the Kash.click Partner API for activity timelines. Clearing register_ids requires confirmation and applies the event to the whole establishment.",
    order_payment_preview: "Simulate the payment without recording or charging anything. Show the balance, validation and closure before and after. Even a partial first ordinary payment validates and numbers an eligible draft when recorded.",
    order_advance_record: "Record an advance already received without validating the order. Confirm an amount strictly below the balance, an open register and a method of type 80–83. No external charge.",
    purchase_expense_create: "Record a bill without moving stock. Defaults to due. Require confirmed=true for payment=paid (also needs expenses.settle and paidOn) or allowDuplicate=true after checking the other bill. No funds are transferred.",
    customer_get: "Read one customer by customerID, including billing and delivery addresses and the current version for edits. A masked field may contain a value. Leave it unchanged.",
    order_get: "Read order history by orderID, distinct from the invoice number. Select only needed sections with include. For draft edits request only the lines section and use the resulting snapshot_version. Customer and document sections require customers.read and invoices.read respectively.",
    calculate_cart: "Price catalog lines, packs or menus before saving. Review gross total, taxes, rules and fees for the customer, register and zone. This simulation creates no order and reserves no stock.",
    sales_summary: "For turnover, use gross sales, refunds, net sales and counts by business day or register. Includes amounts applied by payment method. Dates are inclusive. Amounts are decimal strings in the reported currency.",
    report_sales_breakdown: "For rankings or sales mix, group net sales by product, department, seller, channel or local hour with axis. The seller axis requires settings.read. Business dates are inclusive. Totals cover all groups. The summary.complete flag indicates coverage. Pages continue via next_cursor. For products, key identifies the item and product_name is its current name when available with catalog.read.",
    report_vat: "For tax by rate, read signed VAT and taxable bases for inclusive business dates. Check summary.complete, unallocated rows and rounding before interpreting historical totals.",
    timeline_sales: "For a trend over time, read cached net sales by business day, week or month. The interval is automatic. The end date is exclusive. The covered_days and days fields indicate coverage. A null amount is missing and differs from zero.",
    payment_list: "Find individual payments by local payment date, orderID, customer, method or register. Includes signed amounts, splits, change, tips and linked reversals where recorded. Payment dates can differ from sale dates.",
    receivable_list: "Find invoices still due across the shop or for one customer. Filter by due date or overdue status. Amounts reflect payments and applied credit. Check the due-date basis before a reminder.",
    customer_statement: "Explain one customer’s balance from invoices and payments over a local date range. Check summary.complete and unreconciled entries before a reminder. Current store credit is separate.",
    list_invoice_documents: "For one invoice_id, check PDF or Factur-X availability and linked credit notes. Accounting transmission status requires accounting_transmissions.read. This lookup sends nothing.",
    purchase_order_pdf: "Get a private PDF link for a supplier purchase order by orderID. Show it only to the merchant for up to 10 minutes. Never fetch or forward it. The order stays unchanged.",
    mailbox_get: "Check the shop mailbox address, availability and overall message counts. No message ID or search is needed.",
    mailbox_list_messages: "Search inbox or sent messages by box, date, status or user-supplied text. Returns IDs and states. The merchant reads message content privately in Kash.",
    mailbox_get_message: "For one message id and box, get its status, attachment IDs and a private reading link for the merchant. Never open or forward the link. The read flag stays unchanged.",
    mailbox_list_replies: "Trace outgoing reply attempts for one received message using message_id, including failed attempts. This history sends nothing.",
    mailbox_open_attachment: "Use the attachment id and box to give the merchant a private download link valid in their Kash session for up to 10 minutes. Keep message and attachment IDs distinct. Never open or forward the link.",
    plu_get: "Look up one product with exactly one of id, barcode or internalReference. Keep leading zeros. Resolve ambiguous codes by ID. The stock_state field distinguishes a stockout from disabled tracking (null) or an untracked item (-1). Buying price depends on access, settings and licence.",
    product_list: "Search the catalog by name, code, supplier, department, stock or expiry. Select fields for each match. The product ID is always included. The stock_state field explains stock_quantity. Selecting buying_price requires purchase_costs.read.",
    inventory_balances: "Check current stock, tracking, alerts and balance versions. The atOrBelowThreshold=true filter includes stock at or below threshold. With tracked=false the quantity is unknown. With active restocking and purchase_orders.read, includeExpected=true shows incoming quantities separately.",
    product_dependencies: "Check one product’s active uses, archive eligibility and current version before editing or withdrawing it. Some reasons require additional permissions.",
    courier_list: "Find courier IDs and shop membership status for assigning deliveries.",
    data_list_cashboxes: "Find physical or virtual shop registers and their status before choosing a register for a sale or payment.",
    timeline_list_cash_registers: "Find register IDs available for timeline filters and event links.",
    delivery_list: "Find orders for handoff by courier, zone, pickup point, method, status or time. The queue omits addresses and instructions.",
    shipment_list: "Track packing by shop-local date, progress, lines left to pack, parcel counts and weights. Sent shipments are excluded by default. Carrier tracking is separate.",
    order_fulfillment_get: "Inspect the handoff method, slot, fee, total, status and fulfillment version for one order before changing delivery arrangements. Request the address only when needed with customers.read.",
    order_shipment_get: "Check one order’s remaining quantities to pack, parcel contents, weights and shipment version before changing parcels. Request the shipping address only when needed with customers.read.",
    fulfillment_availability: "Find available handoff slots for a cart and delivery method over up to seven local days. Check exclusions. No slot or stock is reserved.",
};

// French deployments use the same permission names and request fields.
const french: Readonly<Record<string, string>> = {
    agenda_appointment_create: "Confirmer le créneau local disponible, l’intervenant, le client, les prestations et le total calculé. La réservation crée un devis impayé.",
    agenda_appointment_update: "Vérifier la disponibilité avec le même order_id. Confirmer le nouvel horaire local, le changement d’intervenant ou les deux avant de modifier le rendez-vous.",
    agenda_appointment_transition: "Confirmer l’état actuel du rendez-vous et l’action précise. Une annulation ou une absence libère le créneau. Le stock et l’acompte restent inchangés. Vérifier les messages prévus dans le résultat.",
    coupon_issue: "Émettre un code promotionnel lié à une réduction existante après accord sur ses conditions. Exige un administrateur ou responsable actif. En cas de reprise, garder la même clé et les mêmes paramètres.",
    personal_voucher_issue: "Émettre un bon nominatif après accord sur le client et les conditions du bon. Exige un administrateur ou responsable actif. En cas de reprise, garder la même clé et les mêmes paramètres.",
    customer_create: "Créer une fiche client avec un external_id stable et des champs structurés, dont adresse de facturation ou numéro d’immatriculation. Vérifier les doublons et confirmer l’identité et les données. Renvoie la fiche et sa version.",
    customer_update: "Modifier une fiche par customer_id et expected_version, y compris l’adresse ou les données d’entreprise. Confirmer les changements. Les champs omis restent inchangés et null efface une valeur. Les consentements sont exclus.",
    delivery_transition: "Confirmer le livreur et l’action de prise en charge, de libération ou de fin de livraison. Terminer la livraison n’enregistre aucun paiement.",
    mailbox_update_message: "Modifier la mention de lecture ou de réponse. Cette action conserve l’historique des réponses et n’envoie aucun message.",
    order_update: "Fixer la nouvelle quantité positive d’une ligne existante avec set_quantity, ajouter des lignes ou changer le client d’un brouillon éligible. Confirmer le nouveau total TTC et utiliser la version snapshot_version obtenue avec les seules lignes. Un retrait exige une action distincte et un accord sur le stock.",
    order_fulfillment_update: "Confirmer la commande, le nouveau mode de remise, le créneau, les frais et le nouveau total TTC avant modification.",
    order_shipment_update: "Remplacer les informations d’expédition après accord sur les quantités par ligne et le poids des colis. Cette opération n’expédie aucun colis et ne prévient pas le client.",
    production_recipe_replace: "Confirmer le remplacement intégral de la recette à sa version actuelle. Les lots existants et le stock restent inchangés.",
    production_batch_create: "Confirmer les quantités de la simulation. Les matières sont consommées et les produits finis ajoutés au stock ensemble. Reprendre la même recette et sa version ou les mêmes quantités réelles.",
    production_batch_correct: "Confirmer toutes les quantités corrigées à la dernière version. Les lignes omises sont supprimées. Seuls les écarts modifient le stock.",
    production_batch_cancel: "Confirmer l’annulation du lot. Les matières reviennent en stock et les produits finis sont retirés si le stock suffit. Une seule annulation possible par lot.",
    stock_receipt_correct: "Confirmer les nouveaux totaux de toutes les lignes actives. Indiquer zéro colis pour retirer une ligne. Les écarts modifient le stock et la commande liée.",
    stock_receipt_cancel: "Confirmer l’annulation de la réception entière si les quantités sont encore disponibles. Kash ajuste la commande liée et conserve l’historique.",
    purchase_expense_attachment_add: "Confirmer la dépense et le fichier PDF, JPEG ou PNG de 5 Mio maximum. Utiliser la référence privée de POST /purchase-expense-files pour la même boutique et le même opérateur. Les pièces existantes restent disponibles. Exclure les URL et chemins de fichier.",
    purchase_expense_mark_paid: "Confirmer le montant intégral, le fournisseur et la version actuelle avant d’enregistrer la date et le mode de règlement d’une dépense déjà payée. Aucun virement déclenché. Les règlements partiels sont exclus.",
    purchase_material_initialize: "Confirmer le stock initial avant tout mouvement. Initialisation unique. Le montant stockValue est la valeur totale HT et exige purchase_costs.write. Omettre si le coût est inconnu.",
    purchase_material_value: "Confirmer la quantité et l’unité observées avant de fixer le coût moyen HT par unité de stock. La quantité reste inchangée.",
    purchase_order_cancel: "Confirmer l’annulation de la commande fournisseur avant toute réception. Après une livraison partielle, examiner séparément le reliquat.",
    purchase_order_close_remainder: "Confirmer que le solde de la commande partiellement reçue ne sera jamais livré. La clôture du reliquat n’ajoute aucun stock.",
    purchase_order_reopen_remainder: "Confirmer la remise en attente de livraison du reliquat abandonné. Enregistrer séparément toute réception réelle.",
    purchase_order_mark_sent: "Confirmer que la commande a déjà été envoyée hors de Kash. Le suivi des livraisons démarre sans envoi de courriel ni de courrier postal.",
    supplier_create: "Vérifier les fournisseurs existants avant de créer une fiche active. N’utiliser allowDuplicate=true qu’après confirmation d’un fournisseur distinct.",
    supplier_archive: "Après accord, retirer le fournisseur des nouvelles commandes. Les données existantes sont conservées.",
    timeline_archive_event: "Confirmer le titre et la date avant d’archiver un événement actif.",
    timeline_archive_group: "Confirmer le groupe et le nombre d’événements avant l’archivage. Les liens historiques restent intacts.",
    timeline_restore_event: "Vérifier et faire confirmer l’événement archivé avant de le rétablir.",
    timeline_update_event: "Modifier les champs fournis d’un événement actif via Kash.click Partner API. Vider register_ids exige une confirmation et étend l’événement à toutes les caisses de l’établissement.",
    account_show_infos: "Consulte les paramètres de la boutique, les options de ticket, la fiscalité, les livraisons et les fonctions actives. Les prérequis de facturation incluent shopName, adressline1 et companyRegistrationNum. Modifiez les réglages dans Kash.click.",
    stock_receive: "Sans bon de commande, confirmer puis ajouter les quantités en unités de stock par productID. Un stock non suivi démarre à zéro. Coûts limités à la réception. Enregistrer la livraison une seule fois, même si une autre méthode est disponible. Reprendre uniquement avec la même clé et les mêmes quantités.",
    purchase_order_create_draft: "Préparer un brouillon pour un fournisseur actif avec purchase_orders.write, sans envoi ni changement de stock ou de prix. Pour materialID, indiquer le nombre de colis et le prix par colis avec materials.read. Fournir l’offre actuelle (offerVersion) ou la suggestion (suggestionVersion), qui exige aussi purchase_orders.read.",
    purchase_order_replace_draft: "Remplacer toutes les lignes avec purchase_orders.write après confirmation des modifications et suppressions. Pour materialID, vérifier les colis et le prix par colis avec materials.read. Fournir l’offre actuelle (offerVersion) ou la suggestion (suggestionVersion), qui exige aussi purchase_orders.read.",
    purchase_order_receipt_preview: "Vérifier les lignes du bon, les colis et les quantités avec purchase_orders.read et receipts.read. Pour les matières premières, utiliser destination=material avec materials.read en plus. Aucun stock réservé.",
    purchase_order_receive: "Avec un bon de commande, enregistrer les quantités confirmées de l’aperçu par orderLineID pour la version vérifiée. Exige purchase_orders.read et receipts.write, plus materials.write pour destination=material. Le stock augmente et les reliquats restent ouverts. Ne pas doubler par une réception directe.",
    purchase_direct_receive: "Sans bon de commande, confirmer les colis, leur contenu (packSize) et les destinations. Ne jamais doubler cette réception par une autre entrée en stock. En plus de receipts.write, article exige catalog.write et material exige materials.write. Les coûts exigent purchase_costs.write. unitBuyingPriceHT est le coût HT par unité sans modifier la fiche article. purchaseCost est le total de la ligne matière, inconnu si omis. Une ligne none ne porte qu’un libellé. Reprendre avec la même clé et les mêmes données.",
    client_add: "Ajouter un contact simple avec nom, prénom, e-mail ou téléphone après vérification des doublons. Avec un e-mail, confirmer l’adresse et l’envoi possible du courriel de bienvenue. Saisir dans Kash les données de facturation obligatoires.",
    client_edit: "Modifier uniquement le nom, le prénom, l’e-mail ou le téléphone du contact par id. Utiliser confirm=true après accord sur la boutique, le client et les changements précis. Champs omis inchangés. Aucun courriel de bienvenue.",
    export_sales_async: "Exporter les ventes validées en CSV avec reports.read. Utiliser les dates commerciales locales, from inclus et to exclu, sur 366 jours maximum. Utiliser confirm=true uniquement après accord sur la boutique, la période et la caisse éventuelle. Conserver l’identifiant de l’opération. En cas de reprise, garder la même idempotencyKey et les mêmes paramètres.",
    export_data_async: `Lancer un export CSV ou JSONL. Utiliser confirm=true uniquement après accord sur la boutique, le type, le format et les filtres. Conserver l’identifiant et le type. Les fichiers clients s’ouvrent en privé dans Kash. Droits par type — ${exportPermissions}.`,
    prepare_catalog_import: "Préparer un aperçu du CSV d’articles avec catalog.read. Examiner toutes les pages et erreurs avant de demander l’accord. L’application des changements exige ensuite catalog.write sur la même connexion.",
    prepare_customer_import: "Préparer un aperçu du CSV clients UTF-8 avec customers.read. Indiquer id pour modifier une fiche. Les cellules vides préservent les valeurs. Exclure les commentaires d’adresse. Vérifier toutes les lignes avant accord. L’application exige aussi customers.write sur la même connexion.",
    confirm_catalog_import: "Appliquer uniquement l’aperçu approuvé avec apply=true et catalog.write. Pour templateVersion=2, il faut aussi catalog.read et un responsable ou administrateur actif. Les prix et la visibilité peuvent changer en ligne dès la fin du traitement.",
    confirm_customer_import: "Appliquer uniquement l’aperçu clients approuvé avec apply=true, son operationId et son previewToken. Exige customers.read et customers.write ainsi qu’un responsable ou administrateur actif.",
    get_async_operation: "Consulter l’état, le bilan et les erreurs sur la connexion d’origine. Conserver operationId, operationKind et operationType. Attendre succeeded pour récupérer un export. Pour un import, awaiting_confirmation fournit le previewToken privé de l’aperçu à vérifier.",
    get_async_operation_result: "Reprendre la connexion, operationId, operationKind et operationType d’origine. Après succeeded, récupérer le fichier ou les parties du manifeste. Montrer les liens privés des exports clients au seul commerçant, un par fichier ou partie. Ne jamais les ouvrir ni les transférer. Pour les aperçus et résultats d’import, passer nextAfter dans after jusqu’à null.",
    product_create: "Crée un article après vérification des doublons et confirmation du prix, de la TVA, du rayon, de l’unité et de la visibilité. Sauf masquage, la boutique en ligne active peut l’afficher immédiatement. Stock initial non suivi.",
    product_update: "Modifie les champs confirmés d’un article à sa version courante. Le prix et la visibilité peuvent changer immédiatement en ligne. Les champs omis et les quantités en stock restent inchangés.",
    data_list_clients: "Parcourir le répertoire des contacts page par page, sans filtre de recherche. Exige customers.read. Mêmes champs en JSON, CSV et HTML. Poursuivre avec nextCursor.",
    data_list_pending_orders: "Parcourir les commandes actuellement en attente sans préciser de période, en JSON, CSV ou HTML. Les notes sont exclues. Les identifiants clients exigent customers.read.",
    order_detail: "Consulter en une fois une vente et ses lignes par order_id, sans notes. Les coordonnées exigent customers.read et les liens vers les documents exigent invoices.read. Cette vue ne fournit pas de version pour modifier la commande.",
    client_delete: "Anonymise définitivement le client après confirmation de son identifiant par le commerçant. Kash conserve cet identifiant et l’historique comptable.",
    mailbox_delete_folder: "Supprime le dossier confirmé et replace ses messages dans la boîte de réception. Les messages sont conservés.",
    delivery_quote: "Pour un montant connu, une zone (zone_id) et un horaire (scheduled_at), estimer l’éligibilité à la livraison, le minimum, les frais et le total. Vérifier le prix à la commande.",
    product_archive: "Retire un article de la vente, y compris en ligne, après vérification de ses utilisations et confirmation. Les commandes et l’historique de stock sont conservés.",
    order_create_json: "Enregistrer un panier chiffré du catalogue en devis ou commande ouverte impayée avec external_id et expected_total. Confirmer le type, le client, les lignes, le total TTC et la réservation immédiate possible du stock. Règlement séparé. En cas de doute sur le résultat, ne jamais répéter l’opération avec un autre outil.",
    data_list_delivery_men: "Parcourir le répertoire des livreurs de la boutique sous forme de champs texte en JSON, CSV ou HTML.",
    data_list_delivery_zones: "Liste les zones de livraison. Les frais et le minimum de commande à une heure donnée nécessitent une estimation distincte.",
    order_create: "Créer un devis impayé avec les lignes items, avec table ou nombre de couverts si utile. Confirmer les lignes. Omettre payment ou utiliser 0 ou -2. Utiliser idClient pour un client existant. Des coordonnées peuvent créer ou fusionner une fiche et déclencher un courriel de bienvenue. Ne jamais réessayer avec un autre outil.",
    order_edit: "Après accord, compléter un brouillon impayé ou changer la table ou le nombre de couverts. Les lignes de items s’ajoutent sans remplacer les quantités existantes. Utiliser payment à -2 ou 0. Des coordonnées peuvent créer ou fusionner une fiche et déclencher un courriel de bienvenue. Facturation et règlement séparés.",
    order_line_remove: "Retire une ligne modifiable d’un brouillon impayé éligible. Confirmer la ligne, la version, le total restant et les effets sur le stock. Garder au moins une ligne. Traiter les autres cas dans Kash.",
    order_draft_discard: "Supprime un brouillon impayé éligible après confirmation de sa version, du total TTC et des effets sur le stock. Annuler une vente validée en caisse.",
    order_return_create: "Émet un avoir pour un retour simulé après confirmation du montant, du règlement local et des effets sur le stock. Aucun remboursement bancaire ou sur terminal. Pour annuler une vente, utiliser la caisse.",
    order_transition: "Confirmer l’action et le total actuel (confirm=true), puis les effets sur le stock (confirm_stock=true). Seule la validation (action=validate) émet une facture numérotée impayée et exige confirm_invoice=true et cash_register_id. Aucun règlement enregistré.",
    order_line_preparation_update: "Confirmer le ticket, le poste et la ligne (confirm=true) ainsi que la sortie de stock possible (confirm_stock=true) avant de la marquer prête. Le ticket peut rester ouvert pour les autres postes.",
    order_payment_preview: "Simuler le règlement sans l’enregistrer ni débiter le client. Montrer le solde, la validation et la clôture avant et après. Même partiel, le premier règlement ordinaire valide et numérote un brouillon éligible lors de l’enregistrement.",
    order_payment_record: "Enregistrer uniquement les sommes déjà reçues après accord sur la simulation exacte. Même partiel, le premier règlement ordinaire valide et numérote un brouillon éligible. Le règlement intégral clôt la vente. Aucun débit bancaire ou sur terminal.",
    order_advance_record: "Enregistrer une avance déjà reçue en laissant la commande non validée. Confirmer un montant strictement inférieur au solde, une caisse ouverte et un moyen de type 80 à 83. Aucun débit externe.",
    order_dispatch_preview: "Présenter le document, le quota et le mode test sans envoi. Montrer approval_url au seul commerçant, sans ouvrir ni transférer le lien. Si le lien est null, consultation seule. Accord valable dix minutes au maximum.",
    order_dispatch: "Envoyer le document par e-mail uniquement après accord personnel dans Kash. Arrêter en cas de refus ou d’expiration. Le statut accepted confirme uniquement la prise en charge. Vérifier tout statut unknown. Aucun renvoi automatique ni changement de clé après un délai dépassé.",
    purchase_order_dispatch_preview: "Présenter le canal, le mode test et le coût postal sans envoi. Montrer approval_url au seul commerçant, sans ouvrir ni transférer le lien. Si le lien est null, consultation seule. Accord valable dix minutes au maximum.",
    purchase_order_dispatch: "Envoyer uniquement après accord personnel dans Kash. Le courrier postal consomme des crédits. Le brouillon confirmé devient une commande. Vérifier tout statut pending ou unknown avant toute reprise avec la même clé et les mêmes paramètres.",
    purchase_reminder_preview: "Regrouper les retards par fournisseur sans envoi. Montrer chaque approval_url au seul commerçant, sans ouvrir ni transférer le lien. Si le lien est null, consultation seule. Accord valable dix minutes au maximum.",
    purchase_reminder_send: "Envoyer un e-mail par groupe fournisseur uniquement après accord personnel dans Kash pour ce groupe. Vérifier chaque statut pending ou unknown avant toute reprise avec la même clé et les mêmes paramètres.",
    mailbox_request_send: "Préparer un e-mail via Kash.click Mailbox API, sans lien privé dans le message. Montrer approval_url au seul commerçant, sans ouvrir ni transférer le lien. Son accord sur le destinataire et le texte dans Kash déclenche l’envoi.",
    mailbox_request_reply: "Préparer une réponse via Kash.click Mailbox API, sans lien privé dans le message. Montrer approval_url au seul commerçant, sans ouvrir ni transférer le lien. Son accord sur le destinataire et le texte dans Kash déclenche l’envoi.",
    purchase_expense_create: "Enregistrer une dépense sans mouvement de stock. Par défaut, elle reste à payer. Exiger confirmed=true pour payment=paid (avec expenses.settle et paidOn) ou allowDuplicate=true après vérification du doublon. Aucun transfert de fonds.",
    customer_list: "Rechercher un client ou un doublon par nom (q), e-mail, téléphone, SIRET, code-barres ou groupID. Les filtres se cumulent. Vérifier toutes les pages et lever les ambiguïtés avant toute création.",
    customer_get: "Lire une fiche par customerID, avec les adresses de facturation et de livraison et la version à utiliser pour une modification. Un champ masqué peut être renseigné. Le laisser intact.",
    order_list: "Rechercher dans les commandes actuelles et archivées par invoiceNumber, orderID, client, article, paiement ou solde. Choisir avec dateBasis la date commerciale, de création, prévue ou de validation. Le numéro de facture est distinct de la référence de commande. Avec status=validated, seules les ventes validées sont incluses. Fin exclue.",
    order_get: "Lire l’historique par orderID, distinct du numéro de facture. Limiter include aux sections utiles. Pour modifier un brouillon, demander uniquement la section lines et reprendre snapshot_version. Les sections client et documents exigent respectivement customers.read et invoices.read.",
    calculate_cart: "Chiffrer des articles, lots ou menus avant enregistrement. Vérifier le total TTC, les taxes, les règles et les frais selon le client, la caisse et la zone. La simulation ne crée aucune commande et ne réserve aucun stock.",
    sales_summary: "Pour le chiffre d’affaires, consulter ventes brutes, remboursements, ventes nettes et nombres d’opérations par journée commerciale ou caisse. Inclut les montants affectés par moyen de paiement. Dates incluses. Montants en chaînes décimales dans la devise indiquée.",
    report_sales_breakdown: "Pour un classement ou une répartition, ventiler les ventes nettes par article, rayon, vendeur, canal ou heure locale avec axis. L’axe vendeur exige settings.read. Dates commerciales incluses. Totaux sur tous les groupes. Le champ summary.complete indique la couverture, next_cursor la suite. Pour un article, key est l’identifiant et product_name son nom actuel si disponible avec catalog.read.",
    report_vat: "Pour la TVA par taux, consulter les bases et taxes signées entre deux dates commerciales incluses. Vérifier summary.complete, les lignes non ventilées et les écarts d’arrondi avant d’interpréter l’historique.",
    timeline_sales: "Pour suivre une tendance, consulter les ventes nettes en cache par journée commerciale, semaine ou mois. Le pas est automatique. Fin exclue. Les champs covered_days et days indiquent la couverture. Un montant null est inconnu, distinct de zéro.",
    payment_list: "Retrouver les règlements par date locale de paiement, orderID, client, moyen ou caisse. Inclut montants signés, paiements fractionnés, monnaie rendue, pourboires et annulations liées si disponibles. La date de paiement peut différer de celle de la vente.",
    payment_get: "Examiner un règlement identifié par payment_id, la vente associée, l’affectation du montant, la référence masquée et toute annulation liée.",
    receivable_list: "Lister les factures restant à payer pour la boutique ou un client. Filtrer par échéance ou retard. Les montants tiennent compte des paiements et crédits imputés. Vérifier le calcul de l’échéance avant une relance.",
    customer_statement: "Expliquer le solde d’un client à partir de ses factures et règlements sur une période locale. Vérifier summary.complete et les écritures non rapprochées avant une relance. Le crédit disponible est indiqué séparément.",
    list_invoice_documents: "Pour une facture désignée par invoice_id, vérifier les PDF ou Factur-X disponibles et les avoirs liés. Le suivi de transmission comptable exige accounting_transmissions.read. Cette consultation ne déclenche aucun envoi.",
    order_document_list: "Pour un orderID, repérer les documents commerciaux disponibles, leurs identifiants et la version actuelle de la commande avant de demander un lien PDF.",
    order_document_download: "Obtenir un lien PDF privé Kash avec orderID, documentID et la version actuelle. La valeur pdf désigne une facture ou un avoir. Montrer le lien valable au plus 10 minutes au seul commerçant, sans ouvrir ni transférer le lien.",
    purchase_order_pdf: "Obtenir un lien PDF privé pour un bon de commande fournisseur par orderID. Montrer le lien valable au plus 10 minutes au seul commerçant, sans ouvrir ni transférer le lien. Le bon reste inchangé.",
    mailbox_get: "Vérifier l’adresse, la disponibilité et les compteurs globaux de la messagerie de la boutique, sans recherche ni identifiant de message.",
    mailbox_list_messages: "Rechercher des messages reçus ou envoyés par boîte (box), date, état ou texte fourni par le commerçant. Renvoie les identifiants et les états. Le commerçant lit le contenu en privé dans Kash.",
    mailbox_get_message: "Avec l’identifiant id et la boîte box d’un message, obtenir son état, les identifiants de pièces jointes et un lien de lecture privé pour le commerçant. Ne jamais ouvrir ni transférer le lien. L’état de lecture reste inchangé.",
    mailbox_list_replies: "Retrouver les tentatives de réponse à un message reçu par message_id, y compris les échecs. Cette consultation ne déclenche aucun envoi.",
    mailbox_open_attachment: "Utiliser l’identifiant id de la pièce jointe et la boîte box pour obtenir un lien privé valable au plus 10 minutes dans la session Kash du commerçant. Distinguer cet identifiant de celui du message. Ne jamais ouvrir ni transférer le lien.",
    plu_get: "Retrouver un seul article avec un seul critère parmi id, barcode et internalReference. Garder les zéros initiaux. En cas d’ambiguïté, utiliser l’identifiant. Le champ stock_state distingue une rupture du stock non suivi (null ou -1). Prix d’achat selon droits, réglages et licence.",
    product_list: "Rechercher des articles par nom, code, fournisseur, rayon, stock ou péremption. Choisir les champs avec fields. L’identifiant est toujours inclus. Le suivi de stock_quantity est précisé par stock_state. Le champ buying_price exige purchase_costs.read.",
    data_list_products: "Parcourir la liste des articles sans filtre, avec prix, codes-barres, rayons, stocks, seuils effectifs et origine des seuils. Les prix d’achat dépendent des réglages de la boutique. Poursuivre avec nextCursor.",
    inventory_balances: "Consulter les quantités en stock, le suivi, les alertes et les versions. Le filtre atOrBelowThreshold=true inclut les articles au seuil et en dessous. Avec tracked=false, la quantité est inconnue. Avec le réassort actif et purchase_orders.read, includeExpected=true indique séparément les quantités attendues.",
    product_dependencies: "Vérifier les utilisations en cours, la possibilité d’archivage et la version actuelle d’un article avant modification ou retrait. Certains motifs exigent des droits supplémentaires.",
    courier_list: "Retrouver les identifiants des livreurs et leur statut dans la boutique pour affecter une livraison.",
    data_list_cashboxes: "Consulter les identifiants et états des caisses physiques ou virtuelles de la boutique pour choisir une caisse de vente ou de règlement.",
    timeline_list_cash_registers: "Trouver les identifiants de caisse utilisables pour filtrer la chronologie ou rattacher un événement.",
    delivery_list: "Retrouver les commandes à remettre par livreur, zone, point de retrait, mode, état ou horaire. La liste exclut les adresses et instructions.",
    shipment_list: "Suivre la préparation des colis par date locale, avancement, lignes à emballer, nombre de colis et poids. Les envois expédiés sont exclus par défaut. Le suivi du transporteur est distinct.",
    order_fulfillment_get: "Vérifier le mode de remise, le créneau, les frais, le total, l’état et la version avant de modifier la livraison d’une commande. Demander l’adresse uniquement si nécessaire avec customers.read.",
    order_shipment_get: "Consulter les quantités à emballer, le contenu et le poids des colis et la version d’expédition d’une commande avant de modifier les colis. Demander l’adresse uniquement si nécessaire avec customers.read.",
    fulfillment_availability: "Chercher des créneaux de remise disponibles pour un panier et un mode de livraison sur sept jours locaux au maximum. Vérifier les exclusions. Aucune réservation de créneau ou de stock.",
};

// Describe the public discovery copy only. The shared Zod schemas also serve STDIO.
function merchantInputSchema({ name, inputSchema }: Tool, fr: boolean, fields?: Record<string, string>): Tool['inputSchema'] {
    switch (name) {
        case 'export_sales_async':
            fields = { ...fields, confirm: fr
                ? "Après accord explicite sur la boutique, les dates et la caisse éventuelle."
                : "Only after explicit approval of the shop, business dates and optional register." };
            break;
        case 'export_data_async':
            fields = {
                confirm: fr
                    ? "Après accord explicite sur la boutique, le type, le format, la période éventuelle et les filtres."
                    : "Only after explicit approval of the shop, type, format, applicable dates and filters.",
                parameters: fr
                    ? "Sans dates pour catalog ({} ou department_id) et customers ({} ou group_id si les groupes sont actifs). Sinon, YYYY-MM-DD, from inclus et to exclu, 366 jours maximum (360 pour vat). Journées commerciales pour sales, sales_lines et vat, dates locales de règlement pour payments (filtre cashbox_id pour ces quatre types). Dates de commande pour purchase_orders (supplier_id) et du justificatif pour expenses (status)."
                    : "No dates for catalog ({} or department_id) or customers ({} or group_id if groups are enabled). Otherwise use YYYY-MM-DD, from inclusive and to exclusive, up to 366 days (360 for vat). Use business days for sales, sales_lines and vat, local payment dates for payments (optional cashbox_id for all four). Use order dates for purchase_orders (supplier_id) and document dates for expenses (status).",
            };
            break;
        case 'confirm_catalog_import':
            fields = { templateVersion: fr
                ? "Reprendre la version de l’aperçu. Pour la version 2, fournir 2 et vérifier catalog.read en plus de catalog.write."
                : "Match the preview version. For version 2, pass 2 and check catalog.read in addition to catalog.write." };
            break;
        case 'get_async_operation':
        case 'get_async_operation_result':
            fields = { operationType: fr
                ? `Reprendre le type initial. Un import accepte catalog ou customers. Par défaut, sales pour un export et catalog pour un import. Droits de lecture par type — ${exportPermissions}.`
                : `Repeat the original type. Imports accept catalog or customers. Defaults to sales for exports and catalog for imports. Read scopes by type — ${exportPermissions}.` };
            break;
    }

    const confirmations = merchantConfirmationFields(name, fr);
    if (!fields && !confirmations) return inputSchema;
    const properties = { ...inputSchema.properties };
    for (const [field, description] of Object.entries({ ...fields, ...confirmations })) {
        const schema = properties[field];
        if (schema && typeof schema === 'object') properties[field] = { ...schema, description };
    }
    return { ...inputSchema, properties };
}

// Shared names do not imply shared permissions. Start from the full input schema
// and only enrich field help. In particular keep seller, costs, client and document scopes.
function merchantFields(tool: Tool, fr: boolean, dates?: Record<string, string>) {
    const { name, inputSchema } = tool;
    const fields = { ...dates };
    if (['business_overview','sales_compare','product_performance','sales_patterns'].includes(name)) {
        Object.assign(fields, merchantDateHelp('sales_summary', fr)?.fields);
    }
    const alias = essentialRegisterAlias(name);
    if (alias || name === 'sales_summary') {
        fields.cash_register_id = fr ? 'Caisse sélectionnée. Sans filtre, toutes les caisses. −9 pour la boutique en ligne, −99 pour le service web.'
            : 'Register filter. Defaults to all registers. −9 for the webshop, −99 for the web service.';
        if (alias) fields[alias] = fr ? 'Ancien nom du filtre cash_register_id. Deux identifiants différents sont refusés.'
            : 'Legacy name for cash_register_id. Conflicting register IDs are rejected.';
    }
    if (name === 'inventory_balances' || name === 'product_list') {
        fields.stockStatus = fr ? 'untracked sans suivi, out en rupture, low sous le seuil avec quantité positive, ok au seuil ou au-dessus.'
            : 'untracked for no tracking, out for stockouts, low for positive stock below threshold, ok at or above threshold.';
    }
    if (name === 'report_sales_breakdown') {
        fields.top = fr ? 'Classement par ventes nettes. Sans top, toutes les pages sont disponibles pour un classement par quantité.'
            : 'Ranking by net sales. Without top all pages are available for a quantity ranking.';
    }
    if (['order_list','product_list','inventory_balances','report_sales_breakdown'].includes(name) && inputSchema.properties?.cursor) {
        fields.cursor = fr ? 'Valeur de pagination.next_cursor pour les mêmes filtres. Un curseur null marque la fin.'
            : 'Value of pagination.next_cursor with the same filters. A null cursor marks the end.';
    }
    return Object.keys(fields).length ? fields : undefined;
}

export function merchantToolMetadata(tool: Tool, essential = false): Tool {
    const fr = getLang() === 'fr';
    if (essential) return essentialToolMetadata(tool, fr);
    const dates = merchantDateHelp(tool.name, fr);
    const title = fr ? merchantFrenchTitles[tool.name] ?? tool.title : tool.title;
    const translated = fr ? merchantFrenchDescriptions[tool.name] ?? french[tool.name] : undefined;
    const description = dates?.description ?? translated ?? descriptions[tool.name] ?? tool.description;
    return {
        ...tool, title, description, inputSchema: merchantInputSchema(tool, fr, merchantFields(tool, fr, dates?.fields)),
        annotations: { ...tool.annotations, title: title ?? tool.annotations?.title },
    };
}
