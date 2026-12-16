import { z } from 'zod';
import { definePartnerTool } from '../support/partnerDomainTools.js';

const csv = z.string().min(1).max(1048576)
    .refine(text => text.includes(';') && !text.includes('\0') && Buffer.byteLength(text) <= 1048576,
        'Provide the semicolon-separated CSV contents, up to 1 MiB.')
    .describe('UTF-8 CSV text in export order, up to 500 records. Keep the text unchanged, including the BOM and line endings. URLs and paths are unsupported.');
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const count = z.number().int().nonnegative();
const existing = z.object({ id: z.string().regex(/^[1-9][0-9]{0,18}$/), name: z.string() });
const preview = z.object({
    file_sha256: digest, version: digest, omissions_ignored: z.literal(true),
    counts: z.object({ add: count, update: count, unchanged: count, protected: count, delete_candidates: count }),
    items: z.object({
        add: z.array(z.object({ name: z.string() })).max(500),
        update: z.array(existing.extend({ before: z.string(), changed: z.array(z.string()) })).max(500),
        protected: z.array(existing).max(200), delete_candidates: z.array(existing).max(200),
    }),
});

export const purchaseSupplierFileTools = [
    definePartnerTool('supplier_import_preview', 'Preview a supplier CSV import',
        'Review additions and updates without changing suppliers. Columns are id;name;address1;address2;postal_code;city;country;email;phone;vat_number;registration_number;lead_days. Leave id blank for additions. Omitted suppliers are always retained, with up to 200 examples per category. Only the partner API can apply the reviewed import.',
        ['suppliers.read', 'suppliers.write'], { csv }, { data: preview },
        ({ csv }) => ({
            path: '/suppliers/import-preview', body: { csv },
            errorMessages: {
                invalid_supplier_csv: 'Check the export format, row count and supplier IDs in the selected shop.',
                request_too_large: 'Split the supplier file into smaller CSV files, each up to 1 MiB.',
                purchase_unavailable: 'Check the shop administrator permissions and supplier settings.',
            },
        }), { strict: true }),
];
