// Discovery text for the hosted merchant catalog. Never convert caller-supplied dates here.
type DateHelp = { description?: string; fields?: Record<string, string> };

export function merchantDateHelp(name: string, fr: boolean): DateHelp | undefined {
    const text = (en: string, french: string) => fr ? french : en;

    // Calendar boundaries must follow the shop clock even on a 23- or 25-hour day.
    function exclusiveRange(basis: string, limit = '') {
        return {
            from: text('Inclusive start, YYYY-MM-DD. ', 'Début inclus, YYYY-MM-DD. ') + basis,
            to: text('Exclusive end, YYYY-MM-DD. Use the date after the last day wanted.',
                'Fin exclue, YYYY-MM-DD. Indiquer le lendemain du dernier jour souhaité.') + limit,
        };
    }

    switch (name) {
        case 'shop_get_capabilities':
            return { description: text(
                'Verify the connected shop, currency and permissions before changes. Check unavailable actions. For relative dates use the shop timezone. For sales today use business_day, which starts at opening_time.',
                'Vérifier la boutique, la devise et les droits avant toute modification. Consulter les actions indisponibles. Interpréter les dates relatives dans le fuseau de la boutique (timezone). Pour les ventes du jour, utiliser business_day qui commence à opening_time.') };
        case 'sales_summary':
        case 'report_vat':
        case 'report_sales_breakdown':
            return { fields: {
                from: text('First business date, inclusive (YYYY-MM-DD). Use the shop timezone and opening_time.',
                    'Première date commerciale incluse (YYYY-MM-DD). Utiliser le fuseau et l’heure d’ouverture de la boutique.'),
                to: text('Last business date, inclusive (YYYY-MM-DD). Up to 360 days. For one day use the same date, e.g. from=2026-11-25 and to=2026-11-25.',
                    'Dernière date commerciale incluse (YYYY-MM-DD). Maximum 360 jours. Pour une journée, utiliser la même date, par exemple from=2026-11-25 et to=2026-11-25.'),
            } };
        case 'report_get':
            return {
                description: text(
                    'Get an HTML report of sales, order counts, departments, VAT and payments. Omit all dates for yesterday in the shop timezone. Use y for a year, y and m for a month, or y, m and d for a day.',
                    'Consulter le rapport HTML des ventes, commandes, rayons, taxes et paiements. Sans date, obtenir la veille dans le fuseau de la boutique. Utiliser y pour une année, y et m pour un mois ou y, m et d pour un jour.'),
                fields: {
                    y: text('Year (2010–9999). With a month, defaults to the current shop year.',
                        'Année (2010–9999). Avec un mois, la valeur par défaut est l’année en cours dans la boutique.'),
                    m: text('Month (1–12). Required when d is set.', 'Mois (1 à 12). Obligatoire si d est renseigné.'),
                    d: text('Valid day of the selected month (1–31). Omit for the full month.',
                        'Jour valide du mois choisi (1 à 31). Omettre pour le mois entier.'),
                },
            };
        case 'order_list':
            return { fields: {
                ...exclusiveRange(text('All date bases use the shop opening time.', 'Chaque borne correspond à l’ouverture de la boutique.'),
                    text(' For November 25 use from=2026-11-25 and to=2026-11-26.', ' Pour le 25 novembre, utiliser from=2026-11-25 et to=2026-11-26.')),
                dateBasis: text('Default business uses the value date for validated sales and creation for open orders. Choose created, planned or validated to filter by that event.',
                    'Par défaut, business utilise la date de valeur des ventes validées et la création des commandes ouvertes. Choisir created, planned ou validated pour filtrer sur cet événement.'),
            } };
        case 'data_list_orders':
            return {
                description: text(
                    'List orders by value time for validated sales or creation time for pending orders. Start inclusive, end exclusive. Notes are omitted. Customer details require customers.read.',
                    'Lister les ventes validées par date de valeur ou les commandes en attente par date de création. Début inclus, fin exclue. Notes exclues. Les coordonnées exigent customers.read.'),
                fields: {
                    from_date_ISO8601: text('Inclusive ISO 8601 start with Z or offset. For a local calendar day, e.g. 2026-11-25T00:00:00+01:00.',
                        'Début ISO 8601 inclus avec Z ou décalage. Pour un jour civil local, par exemple 2026-11-25T00:00:00+01:00.'),
                    to_date_ISO8601: text('Exclusive ISO 8601 end with Z or offset. For a calendar day use the next local midnight, e.g. 2026-11-26T00:00:00+01:00. Check each offset across clock changes.',
                        'Fin ISO 8601 exclue avec Z ou décalage. Pour le jour civil, utiliser le minuit local suivant, par exemple 2026-11-26T00:00:00+01:00. Vérifier le décalage à chaque borne lors du changement d’heure.'),
                },
            };
        case 'export_sales_async':
            return { fields: exclusiveRange(text('Use business dates in the shop timezone starting at opening_time.',
                'Dates commerciales dans le fuseau de la boutique, à partir de l’heure d’ouverture.'),
                text(' Up to 366 days. For November 25 use from=2026-11-25 and to=2026-11-26.', ' Maximum 366 jours. Pour le 25 novembre, utiliser from=2026-11-25 et to=2026-11-26.')) };
        case 'mailbox_list_messages':
        case 'mailbox_list_replies':
            return { fields: {
                from: text('Inclusive UTC start. YYYY-MM-DD starts at midnight. For a shop-local day convert local midnight to UTC (YYYY-MM-DDTHH:mm:ssZ).',
                    'Début UTC inclus. YYYY-MM-DD commence à minuit UTC. Pour un jour de la boutique, convertir minuit local en UTC (YYYY-MM-DDTHH:mm:ssZ).'),
                to: text('A UTC date (YYYY-MM-DD) includes that entire day. A UTC timestamp (YYYY-MM-DDTHH:mm:ssZ) is exclusive. For a local day convert the next local midnight to UTC.',
                    'Une date UTC (YYYY-MM-DD) inclut la journée entière. Un horodatage UTC (YYYY-MM-DDTHH:mm:ssZ) est exclu. Pour un jour local, convertir le minuit local suivant en UTC.'),
            } };
        case 'payment_list':
            return { fields: exclusiveRange(text('Local payment date in the shop timezone.', 'Date du règlement dans le fuseau de la boutique.')) };
        case 'customer_statement':
            return { fields: exclusiveRange(text('Shop-local invoice and payment dates.', 'Dates locales de facturation et de règlement de la boutique.')) };
        case 'receivable_list':
            return { fields: {
                dueFrom: text('First local due date, inclusive (YYYY-MM-DD).', 'Première date locale d’échéance incluse (YYYY-MM-DD).'),
                dueTo: text('First local due date to exclude (YYYY-MM-DD).', 'Première date locale d’échéance exclue (YYYY-MM-DD).'),
            } };
        case 'product_list':
            return { fields: {
                expiryFrom: text('First local product expiry date, inclusive (YYYY-MM-DD).', 'Première date locale de péremption incluse (YYYY-MM-DD).'),
                expiryTo: text('First local product expiry date to exclude (YYYY-MM-DD).', 'Première date locale de péremption exclue (YYYY-MM-DD).'),
            } };
        case 'timeline_sales':
        case 'timeline_event_growth':
        case 'timeline_list_events':
            return { fields: exclusiveRange(text('Use the shop business day.', 'Utiliser la journée commerciale de la boutique.'),
                text(' Up to 20 years.', ' Maximum 20 ans.')) };
        case 'timeline_create_event':
        case 'timeline_update_event':
            return { fields: {
                business_date: text('Shop business date (YYYY-MM-DD).', 'Date commerciale de la boutique (YYYY-MM-DD).'),
                occurred_at: text('If known, give the instant in Unix seconds since 1970-01-01 UTC.', 'Si connu, indiquer l’instant en secondes Unix depuis le 01/01/1970 UTC.'),
            } };
        case 'agenda_appointment_list':
            return { fields: exclusiveRange(text('Shop-local appointment date.', 'Date locale du rendez-vous dans la boutique.'),
                text(' Up to 93 days.', ' Maximum 93 jours.')) };
        case 'agenda_availability':
            return { fields: {
                ...exclusiveRange(text('Use the shop calendar.', 'Utiliser le calendrier local de la boutique.'),
                    text(' Up to 42 days.', ' Maximum 42 jours.')),
                timezone: text('If provided, must match the shop timezone exactly.', 'Si renseigné, reprendre le fuseau exact de la boutique.'),
            } };
        case 'agenda_appointment_create':
        case 'agenda_appointment_update':
            return { fields: { start: text('Copy the available start in shop-local time (YYYY-MM-DDTHH:mm:ss), without Z or offset.',
                'Recopier le début du créneau disponible en heure locale de la boutique (YYYY-MM-DDTHH:mm:ss), sans Z ni décalage.') } };
        case 'preparation_order_list':
            return { fields: {
                from: text('Inclusive shop-local start (YYYY-MM-DDTHH:mm:ss), without Z or offset.',
                    'Début inclus en heure locale de la boutique (YYYY-MM-DDTHH:mm:ss), sans Z ni décalage.'),
                to: text('Exclusive shop-local end (YYYY-MM-DDTHH:mm:ss), without Z or offset.',
                    'Fin exclue en heure locale de la boutique (YYYY-MM-DDTHH:mm:ss), sans Z ni décalage.'),
            } };
        case 'delivery_list':
            return { fields: {
                from: text('Inclusive handoff start in RFC 3339 with seconds and Z or the applicable UTC offset.',
                    'Début du créneau inclus en RFC 3339 avec secondes et Z ou décalage UTC applicable.'),
                to: text('Exclusive handoff end in RFC 3339 with seconds and Z or the offset at the end of the range.',
                    'Fin du créneau exclue en RFC 3339 avec secondes et Z ou décalage UTC de fin de période.'),
            } };
        case 'order_fulfillment_update':
        case 'delivery_quote':
            return { fields: { scheduled_at: text('Use the selected slot in RFC 3339 with seconds set to 00 and Z or the UTC offset at that instant.',
                'Reprendre le créneau choisi en RFC 3339 avec les secondes à 00 et Z ou le décalage UTC valable à cet instant.') } };
        case 'fulfillment_availability':
            return { fields: {
                from: text('First shop-local date, inclusive (YYYY-MM-DD). The entire range must fit within 31 days including today.',
                    'Première date locale incluse (YYYY-MM-DD). La période entière doit tenir dans les 31 jours à compter d’aujourd’hui dans la boutique.'),
                days: text('Count 1–7 calendar days including from. Defaults to 1.', 'Compter 1 à 7 jours civils, jour de départ inclus. Par défaut, 1.'),
            } };
        case 'shipment_list':
            return { fields: exclusiveRange(text('Shop-local scheduled date.', 'Date prévue dans le fuseau de la boutique.')) };
        case 'production_batch_list':
            return { fields: exclusiveRange(text('Date recorded in the shop calendar.', 'Date locale d’enregistrement dans la boutique.')) };
        case 'purchase_order_list':
            return { fields: exclusiveRange(text('Shop-local purchase order date.', 'Date locale de commande fournisseur.')) };
        case 'stock_receipt_list':
            return { fields: exclusiveRange(text('Shop-local date of receipt.', 'Date locale de réception du stock.')) };
        case 'purchase_expense_list':
            return { fields: exclusiveRange(text('Expense document date in the shop calendar.', 'Date du justificatif dans le calendrier de la boutique.')) };
        case 'purchase_expense_create':
        case 'purchase_expense_mark_paid':
            return { fields: {
                documentDate: text('Date on the invoice or receipt (YYYY-MM-DD).', 'Date de la facture ou du reçu (YYYY-MM-DD).'),
                dueOn: text('Payment due date (YYYY-MM-DD).', 'Échéance du règlement (YYYY-MM-DD).'),
                paidOn: text('Actual payment date (YYYY-MM-DD).', 'Date effective du règlement (YYYY-MM-DD).'),
            } };
        case 'coupon_issue':
            return { fields: {
                valid_from: text('First valid shop-local day, inclusive (YYYY-MM-DD).', 'Premier jour de validité inclus dans la boutique (YYYY-MM-DD).'),
                valid_until: text('Expires at the start of this shop-local date (YYYY-MM-DD), exclusive. To include a full day, use the next date.',
                    'Expiration à minuit au début de cette date locale exclue (YYYY-MM-DD). Pour inclure un jour entier, indiquer le lendemain.'),
            } };
        case 'personal_voucher_issue':
            return { fields: { expires_on: text('Last valid shop-local day, inclusive (YYYY-MM-DD). Omit or pass null for no expiry.',
                'Dernier jour local de validité inclus (YYYY-MM-DD). Omettre ou indiquer null pour une validité sans échéance.') } };
    }
}
