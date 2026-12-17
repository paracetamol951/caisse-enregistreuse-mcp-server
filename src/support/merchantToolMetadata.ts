import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { getLang } from '../i18n/index.js';

// Hosted merchant descriptions are independent of the STDIO workflow. Keep
// dependencies, confirmations and side effects explicit without routing calls
// to other tools. The task guide documents how the operations fit together.
const descriptions: Readonly<Record<string, string>> = {
    data_list_products: "List product prices, barcodes, departments, stock levels, effective thresholds and their sources. Buying prices depend on shop settings. nextCursor retrieves the next page.",
    account_show_infos: "Read the connected shop’s settings, including receipt options, tax and delivery details and enabled features. Invoice prerequisites include shopName, adressline1 and companyRegistrationNum.",
    plu_edit: "Edit the supplied fields of an existing catalog item by ID.",
    dept_edit: "Edit the supplied fields of an existing department by ID.",
    dept_group_edit: "Edit an existing department group by ID.",
    variation_add: "Create a variation type, such as Size or Color. A title is required. Choices are separate records.",
    variation_edit: "Rename a variation type by ID.",
    variation_choice_edit: "Edit the supplied fields of an existing variation choice by ID.",
    client_add: "Add a new customer after checking for duplicates. Optional fields include contact, company and tax information, notes, barcode, birth date and blacklist status.",
    client_edit: "Edit the supplied fields of an existing customer by ID.",
    client_delete: "Anonymize a customer by ID. Kash removes identifying details but retains the accounting record and its ID.",
    data_list_delivery_men: "List couriers as text fields for the connected shop. OAuth supports JSON, CSV and HTML.",
    data_list_delivery_zones: "List configured delivery zones. Fees and order minimums at a particular time require a separate quote.",
    payment_mode_add: "Add a payment method with a title. Optional settings include type, accounting chapter, amount limits and cashboxLock. A lock of 0 covers all cash registers.",
    payment_mode_delete: "Permanently remove a payment method by its ID after confirmation.",
    order_create: "Create an order with catalog, department or free-form lines. For an existing customer, supply only idClient. An omitted payment, 0 or -2 saves an unpaid quote. A positive method ID records a payment already received. Invoice issuance requires verified shopName, adressline1 and companyRegistrationNum. Confirm the document and any payment first. Returns document links and may include a payment link for an unpaid order.",
    order_edit: "Edit an existing order by ID after confirmation. Payment -2 keeps an unpaid quote, -1 issues an unpaid invoice and a positive method ID validates the order and records a payment already received. paymentAmount specifies a partial payment and defaults to the full balance. Items append to unvalidated orders. Validated orders accept payments only. Returns the order ID and document links, with an optional payment link.",
    order_delete_draft: "Delete an unvalidated, unpaid order by its ID after confirmation.",
    order_remove_draft_line: "Remove a complete line from an unpaid, unvalidated order and recalculate totals. articles[].id identifies the line. A heading line removes the complete pack or menu.",
    export_data_async: "Queue an explicitly requested data export for up to 366 days, or 360 days for VAT. The operation yields a file or manifest.",
    prepare_catalog_import: "Queue a catalog CSV analysis with a paginated preview. Applying the import is a separate step requiring user approval.",
    purchase_material_create: "Create a uniquely named material with zero stock. Opening stock is recorded separately.",
    purchase_material_value: "Set the average purchase price before tax per stock unit after confirmation. Requires the observed quantity and unit. Stock is unchanged.",
    purchase_expense_mark_paid: "Record when and how an expense was paid after the user confirms the full amount, supplier and current version. Partial settlements and bank transfers are unsupported.",
    purchase_order_dispatch: "Send a previewed purchase order or receipt to the approved supplier. Postal dispatch consumes credits. A confirmed draft becomes an order. Pending or unknown outcomes require status reconciliation before any new send. Retries require the original key and arguments.",
    purchase_reminder_send: "Email each explicitly approved supplier group once. Kash rechecks eligibility. Pending or unknown outcomes require status reconciliation before any new send. Retries require the original key and arguments.",
    purchase_direct_receive: "Record a delivery without a Kash order after confirming destinations and packs. Article unitBuyingPriceHT is per stock unit. Updating the buying price requires explicit approval. Material purchaseCost is the line total and omission leaves valuation unknown. A none line records a label only. This already records stock. Duplicate receipts would double count. Retries require the original key and data.",
    timeline_archive_group: "Archive a group after confirming the event count. Historical event links remain intact.",
    agenda_appointment_create: "Reserve an available appointment after confirmation of local time, staff, customer, services and calculated total. Creates an unpaid quote.",
    customer_list: "Find possible duplicates by customer filters. Matching records may span several pages. Verify the customer's identity before creating a new record.",
    order_list: "Find orders in the connected shop, including archived orders. Filters include invoice, customer, product, payment and date.",
    order_document_list: "List available PDF formats, document identifiers and the current order version for one order.",
    order_document_download: "Retrieve a verified PDF up to 4 MiB as an embedded resource using an available document ID and the order version. A PDF ID identifies an invoice or credit note.",
    order_transition: "Change an order’s state after confirming the current total and stock effects. Only validation issues an invoice and requires cash_register_id and confirm_invoice. This operation collects no payment.",
    order_line_remove: "Remove an editable line after confirming the recalculated total and stock effects. At least one line must remain.",
    payment_get: "Read the sale, allocation, masked reference and any linked reversal for one payment ID.",
    order_return_create: "Record a previewed return after confirming the exact credit, local refund and stock effects. The operation does not initiate a bank or terminal refund.",
    order_line_preparation_update: "Update one preparation line after verifying the station, current ticket and stock effects. Outstanding tasks at other stations can keep the ticket open.",
    order_fulfillment_update: "Change the fulfillment method after confirming the current order, new method, time, fee and resulting gross total.",
    order_shipment_update: "Replace the current shipment details after confirming line quantities and parcel weights. This action neither ships parcels nor notifies customers.",
    product_options: "Read ordered product or department choices for cart pricing. A selection has one choice per reached group and stops at an ending choice.",
    product_update: "Update only confirmed fields after checking product dependencies and the current version. Omitted fields stay unchanged. Supplier deliveries are recorded separately.",
    product_archive: "Withdraw a product from sale after checking dependencies and confirming the change. Historical orders and stock records are retained.",
    order_dispatch_preview: "Preview an available order PDF, recipient, subject, text, quota and test mode before explicit approval. The preview token expires in ten minutes.",
    customer_create: "Create a customer after a duplicate check and confirmation of identity and contact fields. Returns the saved record and version.",
    customer_update: "Change confirmed fields of the current customer record. Omitted fields stay unchanged and null clears a field. Consent fields are excluded.",
    order_create_json: "Create an unpaid document after confirming the type, customer, priced lines and gross total. Payments are recorded separately.",
    order_update: "Update an order using the current lines-only snapshot and line IDs. Requires recalculated totals and confirmation of the proposed changes.",
    order_payment_record: "Record an already received payment in Kash after approval of the preview, register, methods, actual amounts and resulting balance. This does not charge the customer.",
    mailbox_request_send: "Prepare one outgoing email through the Kash.click Mailbox API. The user must approve the recipient and text in Kash before delivery.",
    mailbox_request_reply: "Prepare one reply to an inbox message through the Kash.click Mailbox API. The user must approve the reply in Kash before delivery.",
    timeline_create_event: "Record an event on its business date through the Kash.click Partner API for activity timelines. A unique idempotency_key is required unless both external identifiers are supplied.",
    timeline_update_event: "Edit supplied fields of an active event through the Kash.click Partner API for activity timelines. Clearing register_ids requires confirmation and applies the event to the whole establishment.",
};

// These worker tools already have French descriptions on French deployments.
const french: Readonly<Record<string, string>> = {
    account_show_infos: "Consulte les paramètres de la boutique, les options de ticket, la fiscalité, les livraisons et les fonctions actives. Les prérequis de facturation incluent shopName, adressline1 et companyRegistrationNum.",
    plu_edit: "Modifie les champs fournis d’un article du catalogue identifié par son ID.",
    dept_edit: "Modifie les champs fournis d’un rayon identifié par son ID.",
    dept_group_edit: "Modifie un groupe de rayons existant à partir de son ID.",
    variation_add: "Crée un type de variation à partir de son titre, par exemple Taille ou Couleur. Les choix sont enregistrés séparément.",
    variation_edit: "Renomme un type de variation existant à partir de son ID.",
    variation_choice_edit: "Modifie les champs fournis d’un choix de variation existant à partir de son ID.",
    client_add: "Ajoute un client après vérification des doublons. Les champs facultatifs comprennent les coordonnées, la société, les données fiscales, les notes, le code-barres, la date de naissance et le statut de blocage.",
    client_edit: "Modifie les champs fournis pour un client existant identifié par son ID.",
    client_delete: "Anonymise le client désigné. Kash conserve son identifiant et son historique comptable.",
    data_list_delivery_men: "Liste les livreurs de la boutique sous forme de champs texte. OAuth accepte les formats JSON, CSV et HTML.",
    data_list_delivery_zones: "Liste les zones de livraison. Les frais et le minimum de commande à une heure donnée nécessitent une estimation distincte.",
    payment_mode_add: "Ajoute un moyen de paiement avec un intitulé. Le type, le compte comptable, les limites de montant et la restriction de caisse sont facultatifs. La valeur 0 de cashboxLock couvre toutes les caisses.",
    payment_mode_delete: "Supprime définitivement le moyen de paiement désigné après confirmation.",
    order_create: "Crée une commande avec des articles du catalogue, des lignes de rayon ou des lignes libres. Pour un client existant, seul idClient est nécessaire. Le champ payment absent, à 0 ou à -2 enregistre un devis non payé. Un identifiant positif enregistre un règlement déjà reçu. Vérifier shopName, adressline1 et companyRegistrationNum avant facturation. Confirmer le document et tout règlement au préalable. Renvoie les liens du document et éventuellement un lien de paiement pour une commande impayée.",
    order_edit: "Modifie une commande après confirmation. Avec payment à -2, le devis reste impayé. La valeur -1 valide une facture sans règlement. Un identifiant positif valide la commande et enregistre un règlement déjà reçu. paymentAmount précise un montant partiel, sinon le solde entier est enregistré. Les lignes sont ajoutées aux commandes non validées. Une commande validée n’accepte que des règlements. Renvoie l’identifiant, les liens du document et éventuellement un lien de paiement.",
    order_delete_draft: "Supprime sur confirmation une commande non validée et impayée à partir de son identifiant.",
    order_remove_draft_line: "Retire une ligne entière d’une commande non validée et impayée, puis recalcule les totaux. articles[].id désigne la ligne. Le retrait de la ligne principale supprime le pack ou le menu entier.",
};

export function merchantToolMetadata(tool: Tool): Tool {
    const description = (getLang() === 'fr' ? french[tool.name] : undefined)
        ?? descriptions[tool.name] ?? tool.description;
    return {
        ...tool, description,
        annotations: { ...tool.annotations, title: tool.annotations?.title ?? tool.title },
    };
}
