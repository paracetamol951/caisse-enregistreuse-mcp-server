export const KASH_CLIENT_GUIDE = `
# Kash customer guide

Start with kash://guide/customers. Check tools/list before choosing managed or legacy tools. Their field names differ.

## Managed customer tools
Search with customer_list and read possible matches with customer_get. Confirm each change before setting confirm to true.
Use customer_create with external_id, idempotency_key and fields. Use customer_update with customer_id, a fresh idempotency_key and expected_version from customer_get data.version.
Inside fields, use nom, prenom, email, telephone, telephone2, rcs, numtva, codeBarre, adresseligne1, adresseligne2, commentaireadresse, codepostal, ville or pays.
Keep phone numbers and barcodes as strings. Omit fields to leave them unchanged. Use null to clear a field on update. Consent settings are excluded.
Read the saved customer in data. After a timeout, retry with the exact same arguments. For a version conflict, read the customer again and review the change.

## Identity fields for client_add and client_edit

- title: honorific or type label (e.g. "Mr", "Mrs", "Company", "Association")
- name: first name
- surname: last name
- email: check for matches before creating a customer. More than one record can share an address.
- birthDate: date of birth in YYYY-MM-DD format or Unix timestamp

## Contact

- phone: primary phone number
- phone2: secondary phone number
- barcode: loyalty card barcode used to identify the customer at the register

## Address

- addressline1: street address line 1
- addressline2: street address line 2 (apartment, building, etc.)
- postcode: postal / ZIP code
- city: city
- country: country name or ISO code
- adressComment: delivery instructions (e.g. "Ring bell B", "Leave at door")
- lat / lng: GPS coordinates for delivery zone checks or map display. Use only if needed and authorized.

## Business / Company Fields

Use these when the customer is a legal entity rather than an individual.

- registrationNumber: company registration number (SIRET in France, or equivalent)
- VATnum: intra-community VAT number (for B2B invoicing)
- identificationID: national ID or passport number (for regulated sectors)
- activityCode: accounting activity code for export to accounting software

## Notes

- commentPrivate: internal staff-only note (never shown to the customer)
- commentPublic: note visible to the customer (e.g. on delivery slips or invoices)

## Segmentation

- clientGroupID: assign the customer to a group/segment (e.g. "VIP", "Wholesale")
  Retrieve available groups from data_list_clients or the back-office.
- position: sort order within the customer list (lower = displayed first)

## Moderation

- blacklist: set to 1 to flag a customer as blacklisted
  Blacklisted customers remain in the system but are flagged visually at POS.
  Use commentPrivate to document the reason.

## Customer changes

MUST:
1. Use customer_list by email or SIRET before creating a customer. Read each candidate with customer_get.
   If only data_list_clients is available, check the returned directory for matches.
   When several customers match, ask the user to confirm the intended customer.
2. Never create a client without at least one identifying field (email, phone, or name).
3. Confirm the intended customer and exact change before creating, linking, deleting or flagging a record. Blacklisting and deletion have different effects.
4. Use only the requested fields. Verify business identifiers supplied by the user before saving them.
`.trim();
