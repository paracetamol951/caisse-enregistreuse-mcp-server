// These instructions describe the existing hosted merchant contract. A boolean
// records the merchant's decision. It cannot grant an approval reserved for Kash.
export function merchantConfirmationFields(name: string, fr: boolean): Record<string, string> | undefined {
    const text = (en: string, french: string) => fr ? french : en;

    switch (name) {
        case 'agenda_appointment_create':
            return { confirm: text('Confirm the local slot, staff, customer, services and total before reserving the slot and creating an unpaid quote.',
                'Confirmer le créneau local, l’intervenant, le client, les prestations et le total avant de réserver et de créer un devis impayé.') };
        case 'agenda_appointment_update':
            return { confirm: text('Confirm the appointment, new local start and staff after checking availability.',
                'Après vérification des disponibilités, confirmer le rendez-vous, le nouvel horaire local et l’intervenant.') };
        case 'agenda_appointment_transition':
            return { confirm: text('Confirm the appointment and action at its current status. Cancellation or absence frees the slot.',
                'Confirmer le rendez-vous, son état actuel et l’action. Une annulation ou une absence libère le créneau.') };
        case 'client_add':
        case 'order_create':
        case 'order_edit': {
            const confirmWelcomeEmail = text('With email, confirm the address and possible automatic welcome email. Omit without email.',
                'Avec un e-mail, confirmer l’adresse et l’envoi automatique possible du courriel de bienvenue. Omettre sans e-mail.');
            if (name === 'client_add') return { confirmWelcomeEmail };
            return {
                confirmWelcomeEmail,
                confirmCustomerChange: text('Required with inline contact details. Confirm creation or a merge by phone or email. With idClient omit contact details and both flags.',
                    'Obligatoire avec des coordonnées. Confirmer la création ou la fusion par téléphone ou e-mail. Avec idClient, omettre les coordonnées et les deux confirmations.'),
            };
        }
        case 'client_edit':
            return { confirm: text('Confirm the shop, customer ID and exact contact changes. No welcome email is sent.',
                'Confirmer la boutique, l’identifiant client et les coordonnées à modifier. Aucun courriel de bienvenue ne sera envoyé.') };
        case 'client_delete':
            return { confirm: text('Confirm irreversible anonymization of this exact customer. The ID and accounting history remain.',
                'Confirmer l’anonymisation irréversible de ce client précis. Kash conserve son identifiant et son historique comptable.') };
        case 'customer_create':
            return { confirm: text('Check for duplicates, then confirm the new customer’s identity and contact details.',
                'Vérifier les doublons, puis confirmer l’identité et les coordonnées du nouveau client.') };
        case 'customer_update':
            return { confirm: text('Confirm the customer, changes and any fields to clear with null. Omitted fields stay unchanged.',
                'Confirmer le client, les modifications et les champs à effacer avec null. Les champs omis restent inchangés.') };
        case 'coupon_issue':
            return { confirm: text('Approve issuing this code with the selected discount, dates and usage limits.',
                'Confirmer l’émission de ce code, la réduction, la période et les limites d’utilisation.') };
        case 'personal_voucher_issue':
            return { confirm: text('Confirm the customer, fixed amount or percentage, minimum spend and expiry before issuing the voucher.',
                'Confirmer le client, le montant ou pourcentage, le minimum d’achat et l’échéance avant d’émettre le bon.') };
        case 'confirm_catalog_import':
        case 'confirm_customer_import':
            return { apply: text('Only after the merchant reviews all pages and approves these changes. Reuse the exact operationId and previewToken.',
                'Après examen de toutes les pages et accord du commerçant sur ces changements. Reprendre les mêmes operationId et previewToken.') };
        case 'product_create':
            return { confirm: text('Confirm the item, price, tax, unit, department and visibility. A visible item can go online immediately.',
                'Confirmer l’article, le prix, la TVA, l’unité, le rayon et la visibilité. Un article visible peut paraître immédiatement en ligne.') };
        case 'product_update':
            return { confirm: text('Confirm the exact changes at the current version, including any immediate online price or visibility change.',
                'Confirmer les changements sur la version actuelle, y compris tout effet immédiat sur le prix ou la visibilité en ligne.') };
        case 'product_archive':
            return { confirm: text('Confirm withdrawal from sale in store and online. Order and stock history remain.',
                'Confirmer le retrait de la vente en caisse et en ligne. L’historique des commandes et des stocks reste disponible.') };

        case 'order_create_json':
            return { confirm: text('Confirm the unpaid order type, customer, lines, prices, gross total and possible immediate stock reservation.',
                'Confirmer le type de commande impayée, le client, les lignes, les prix, le total TTC et la réservation immédiate possible du stock.') };
        case 'order_update':
            return { confirm: text('Confirm all line changes, any customer link or removal and the resulting gross total for the whole draft.',
                'Confirmer les lignes modifiées, tout rattachement ou détachement du client et le nouveau total TTC du brouillon entier.') };
        case 'order_transition':
            return {
                confirm: text('Confirm the order, current version, gross total and exact action. Obtain separate approval for stock and any invoice.',
                    'Confirmer la commande, la version, le total TTC actuel et l’action. Obtenir un accord distinct pour le stock et toute facturation.'),
                confirm_stock: text('Required for every action. Confirm its stock effects separately, including any change in reservations.',
                    'Obligatoire pour chaque action. Confirmer séparément ses effets sur le stock, y compris les changements de réservation.'),
                confirm_invoice: text('Only for action=validate. Require explicit approval to issue a numbered unpaid invoice. Omit otherwise.',
                    'Uniquement pour action=validate. Exiger l’accord explicite pour émettre une facture numérotée impayée. Omettre sinon.'),
                cash_register_id: text('Required open register for action=validate. Omit for all other actions.',
                    'Caisse ouverte obligatoire pour action=validate. Omettre pour toute autre action.'),
            };
        case 'order_line_preparation_update':
            return {
                confirm: text('Confirm the current ticket, station and exact line to mark ready.',
                    'Confirmer le ticket actuel, le poste et la ligne à marquer prête.'),
                confirm_stock: text('Confirm separately that marking this line ready may reduce stock.',
                    'Confirmer séparément que la préparation de cette ligne peut diminuer le stock.'),
            };
        case 'order_line_remove':
            return {
                confirm: text('Confirm this line and the gross total after removal. At least one line must remain.',
                    'Confirmer la ligne et le total TTC après retrait. Conserver au moins une ligne.'),
                confirm_stock: text('Confirm the stock effects of removing this line separately from its price.',
                    'Confirmer les effets du retrait de cette ligne sur le stock indépendamment du prix.'),
            };
        case 'order_draft_discard':
            return {
                confirm: text('Confirm discarding the entire unpaid draft at its current version and gross total.',
                    'Confirmer la suppression du brouillon impayé entier, sa version et son total TTC actuel.'),
                confirm_stock: text('Confirm the stock effects for all lines, including any release of reserved stock.',
                    'Confirmer les effets sur le stock de toutes les lignes, dont la libération des réservations éventuelles.'),
            };
        case 'order_payment_record':
            return { confirm: text('Approve the exact preview, register, methods, amounts already received, invoice effects and remaining balance.',
                'Confirmer la simulation exacte, la caisse, les moyens de paiement, les sommes déjà reçues, la facturation et le solde restant.') };
        case 'order_advance_record':
            return { confirm: text('Confirm the advance already received, method and open register. The order stays unvalidated.',
                'Confirmer l’avance déjà reçue, le moyen de paiement et la caisse ouverte. La commande reste non validée.') };
        case 'order_return_create':
            return { confirm: text('Approve the previewed lines, credit note, local refund record and restocking choices. No bank or terminal refund.',
                'Confirmer les lignes simulées, l’avoir, l’enregistrement du remboursement dans Kash et les remises en stock. Aucun remboursement bancaire ou sur terminal.') };
        case 'order_fulfillment_update':
            return { confirm: text('Confirm the order, new fulfillment method, slot, fee and resulting gross total.',
                'Confirmer la commande, le nouveau mode de remise, le créneau, les frais et le nouveau total TTC.') };
        case 'order_shipment_update':
            return { confirm: text('Confirm replacement of the full parcel list, quantities and weights. No dispatch or customer notification.',
                'Confirmer le remplacement de toute la liste des colis, les quantités et les poids. Aucun envoi ni notification au client.') };
        case 'delivery_transition':
            return { confirm: text('Confirm the courier, order and handoff action. Completing delivery records no payment.',
                'Confirmer le livreur, la commande et l’action de livraison. Terminer la livraison n’enregistre aucun règlement.') };

        case 'order_dispatch':
            return {
                confirm: text('Only after the merchant personally approves this document and recipient in Kash. Chat consent alone is insufficient.',
                    'Seulement après accord personnel du commerçant dans Kash sur le document et son destinataire. Un accord dans le chat ne suffit pas.'),
                preview_token: text('Use the exact approved preview on this connection. Stop if declined or expired.',
                    'Reprendre l’aperçu exact approuvé sur cette connexion. Arrêter en cas de refus ou d’expiration.'),
                idempotency_key: text('Keep the same key and arguments after a timeout. Check the original status before any resend.',
                    'Conserver la même clé et les mêmes paramètres après une attente sans réponse. Vérifier le statut initial avant tout nouvel envoi.'),
            };
        case 'purchase_order_dispatch':
            return {
                confirmation: text('Single-use confirmation from the approved preview for this order, version and channel.',
                    'Confirmation à usage unique de l’aperçu approuvé pour cette commande, cette version et ce canal.'),
                confirmed: text('Only after personal approval in Kash of the recipient, document, channel and any postal credits.',
                    'Seulement après accord personnel dans Kash sur le destinataire, le document, le canal et les éventuels crédits postaux.'),
            };
        case 'purchase_reminder_send':
            return {
                confirmations: text('One single-use confirmation per approved supplier group. Exclude all other groups.',
                    'Une confirmation à usage unique par groupe fournisseur approuvé. Exclure tous les autres groupes.'),
                confirmed: text('Only after personal approval in Kash of each supplier, message and list of overdue orders.',
                    'Seulement après accord personnel dans Kash pour chaque fournisseur, le message et les commandes en retard.'),
            };
        case 'mailbox_request_send':
        case 'mailbox_request_reply':
            return { request_key: text('Random 32–64 lowercase hexadecimal characters. Check status with the same key and identical arguments to avoid a second draft.',
                'De 32 à 64 caractères hexadécimaux aléatoires en minuscules. Vérifier le statut avec la même clé et les mêmes paramètres pour éviter un second brouillon.') };
        case 'mailbox_delete_folder':
            return { confirm: text('Confirm the exact folder to delete. Messages move back to the inbox.',
                'Confirmer le dossier à supprimer. Ses messages retournent dans la boîte de réception.') };
        case 'mailbox_update_message':
            return { replied: text('Changes the replied flag only. Sends no reply and preserves reply history.',
                'Modifie uniquement la mention de réponse, sans envoyer de message ni effacer l’historique des réponses.') };

        case 'production_recipe_replace':
            return { confirmed: text('Confirm the entire replacement recipe and removed ingredients. Existing batches and stock stay unchanged.',
                'Confirmer la recette de remplacement complète et les ingrédients retirés. Les lots existants et le stock restent inchangés.') };
        case 'production_batch_create':
            return { confirmed: text('Approve the previewed quantities of materials to consume and finished products to add to stock.',
                'Confirmer les quantités simulées de matières à consommer et de produits finis à ajouter au stock.') };
        case 'production_batch_correct':
            return { confirmed: text('Confirm all corrected totals. Omitted lines are removed and stock changes by the differences.',
                'Confirmer tous les totaux corrigés. Les lignes omises sont supprimées et les écarts sont appliqués au stock.') };
        case 'production_batch_cancel':
            return { confirmed: text('Confirm reversal of this batch once. Materials return to stock and finished products are withdrawn.',
                'Confirmer l’annulation unique du lot. Les matières reviennent en stock et les produits finis en sont retirés.') };
        case 'stock_receive':
            return { confirmed: text('Confirm products, units, quantities and costs. Add this delivery only once, without a purchase order.',
                'Confirmer les articles, unités, quantités et coûts. Enregistrer une seule fois cette livraison sans commande fournisseur.') };
        case 'stock_receipt_correct':
            return { confirmed: text('Confirm all line totals and zero-pack removals. Differences affect stock and the linked order.',
                'Confirmer les totaux de chaque ligne et les suppressions à zéro colis. Les écarts modifient le stock et la commande liée.') };
        case 'stock_receipt_cancel':
            return { confirmed: text('Approve reversing this entire receipt and adjusting the linked order. Stock must still be available.',
                'Confirmer l’annulation de toute la réception et l’ajustement de la commande liée. Le stock doit rester disponible.') };
        case 'purchase_direct_receive':
            return { confirmed: text('Confirm packs, destinations and costs. This posts the receipt immediately. Do not receive the same goods again.',
                'Confirmer les colis, destinations et coûts. La réception est enregistrée immédiatement. Ne pas réceptionner deux fois la même livraison.') };
        case 'purchase_material_initialize':
            return { confirmed: text('Confirm the one-time opening quantity, unit and optional total stock value before any movement.',
                'Confirmer la quantité initiale, l’unité et la valeur totale éventuelle du stock. Initialisation unique avant tout mouvement.') };
        case 'purchase_material_value':
            return { confirmed: text('Confirm the observed quantity, unit and average unit cost before tax. Quantity stays unchanged.',
                'Confirmer la quantité observée, l’unité et le coût moyen HT par unité. La quantité reste inchangée.') };
        case 'purchase_order_replace_draft':
            return { confirmed: text('Confirm full replacement of the current draft, including quantities, prices and removed lines.',
                'Confirmer le remplacement complet du brouillon actuel, y compris les quantités, prix et lignes supprimées.') };
        case 'purchase_order_cancel':
            return { confirmed: text('Confirm cancellation of this entire order before any receipt. Check for deliveries first.',
                'Confirmer l’annulation de toute la commande avant la première réception. Vérifier les livraisons au préalable.') };
        case 'purchase_order_mark_sent':
            return { confirmed: text('Confirm the order was already sent outside Kash. Starts tracking without sending anything.',
                'Confirmer que la commande a déjà été envoyée hors de Kash. Le suivi démarre sans aucun envoi.') };
        case 'purchase_order_receive':
            return { confirmed: text('Confirm the previewed lines and quantities at this order version. Adds stock once. Never duplicate via direct receipt.',
                'Confirmer les lignes et quantités de l’aperçu pour cette version du bon. Le stock augmente. Ne pas doubler par une réception directe.') };
        case 'purchase_order_close_remainder':
            return { confirmed: text('Confirm the outstanding quantities will never arrive. Closes the remainder without adding stock.',
                'Confirmer que les quantités restantes ne seront jamais livrées. Clôture du reliquat sans entrée en stock.') };
        case 'purchase_order_reopen_remainder':
            return { confirmed: text('Confirm reopening the full outstanding balance of this purchase order. This does not record a delivery.',
                'Confirmer la réouverture du reliquat de cette commande fournisseur. Aucune réception n’est enregistrée.') };
        case 'supplier_archive':
            return { confirmed: text('Confirm removing this supplier from future orders. Existing records remain.',
                'Confirmer le retrait du fournisseur pour les nouvelles commandes. Les données existantes restent disponibles.') };
        case 'supplier_create':
            return { allowDuplicate: text('Set only after reviewing matches and confirming this is a distinct supplier.',
                'Activer uniquement après vérification des doublons et confirmation qu’il s’agit d’un fournisseur distinct.') };
        case 'purchase_expense_create':
            return {
                confirmed: text('Required for payment=paid or allowDuplicate=true. Confirm each applicable condition separately, including that any similar bill is distinct. No funds move.',
                    'Obligatoire pour payment=paid ou allowDuplicate=true. Selon le cas, confirmer le paiement déjà effectué, la dépense distincte ou les deux. Aucun transfert de fonds.'),
                allowDuplicate: text('Only after comparison with the existing bill confirms a distinct expense.',
                    'Uniquement si la comparaison avec le justificatif existant confirme une dépense distincte.'),
            };
        case 'purchase_expense_mark_paid':
            return { confirmed: text('Confirm supplier, full amount, date and method of the payment already made. No transfer is initiated.',
                'Confirmer le fournisseur, le montant intégral, la date et le moyen de paiement déjà utilisé. Aucun virement n’est déclenché.') };
        case 'purchase_expense_attachment_add':
            return { confirmed: text('Confirm the expense and exact file to attach. Existing attachments remain.',
                'Confirmer la dépense et le fichier précis à joindre. Les autres pièces sont conservées.') };
        case 'timeline_archive_event':
            return { confirmed: text('Confirm the event title and date before archiving it.',
                'Confirmer le titre et la date de l’événement avant son archivage.') };
        case 'timeline_restore_event':
            return { confirmed: text('Confirm the archived event and date before restoring it to the active timeline.',
                'Confirmer l’événement archivé et sa date avant de le rétablir dans la chronologie active.') };
        case 'timeline_archive_group':
            return { confirmed: text('Confirm the group and event count. Historical links to the group remain.',
                'Confirmer le groupe et le nombre d’événements. Les liens historiques avec le groupe sont conservés.') };
        case 'timeline_update_event':
            return { confirmed: text('Required for register_ids=[] because the event will apply to all registers in the shop.',
                'Obligatoire pour register_ids=[] car l’événement s’appliquera à toutes les caisses de la boutique.') };
    }
}
