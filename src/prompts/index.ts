import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

export function registerPrompts(server: McpServer | any) {

    server.registerPrompt(
        'authenticate',
        {
            title: 'Authenticate with a Kash shop',
            description: 'Step-by-step guide to log in to a Kash shop via email OTP and initialise the session.',
            argsSchema: {
                email: z.string().email().describe('Email address linked to the Kash account'),
            },
        },
        ({ email }: { email: string }) => ({
            messages: [{
                role: 'user',
                content: {
                    type: 'text',
                    text: `Please authenticate me with my Kash account using the email "${email}".

Follow these steps:
1. Call auth_request_otp with email="${email}" and keep the returned challengeId. Include the accountID if I provided it.
2. Ask me to enter the OTP code I received by email.
3. Call auth_login_with_otp with the email, challengeId and code. Include the accountID if known.
4. Confirm whether the session opened. If Kash requires an account selection, ask me for the account ID and request a new code for it.`,
                },
            }],
        })
    );

    server.registerPrompt(
        'record-sale',
        {
            title: 'Record a new sale',
            description: 'Guided workflow to create a complete sale: find products, identify the client, choose payment method, and submit.',
            argsSchema: {
                items_description: z.string().describe('Natural-language description of what was sold (e.g. "2 coffees and 1 croissant")'),
                payment_method: z.string().optional().describe('Payment method name or ID (e.g. "cash", "card"). Leave empty to create an unpaid quote.'),
            },
        },
        ({ items_description, payment_method }: { items_description: string; payment_method?: string }) => ({
            messages: [{
                role: 'user',
                content: {
                    type: 'text',
                    text: `Please record a new sale for: "${items_description}"${payment_method ? ` with payment method ${payment_method}` : ' (unpaid quote)'}.

Steps:
1. Use shop_get_capabilities if available and confirm the shop. Search with product_list or data_list_products.
2. For catalog items with order_create_json available, call calculate_cart. Confirm the items, customer, type and gross total. Save the arguments with external_id and a new idempotency_key, then call order_create_json with confirm set to true and expected_total equal to totals.gross.
3. If the user specifies an advance that keeps a quote open, read order_get with include ["lines"]. Confirm the amount already received, the open register and an advance method of type 80 through 83. Use order_advance_record with the snapshot_version as expected_version, confirm set to true, a distinct external_id and a new idempotency_key. Skip the ordinary payment step.
4. For an ordinary payment already received, call order_payment_preview. Show the register, amounts and balance. After confirmation call order_payment_record with that split, the preview version as expected_version, confirm set to true, a distinct external_id and a new idempotency_key.
5. Report the order ID and balance. After an uncertain result, retry only the same tool and arguments. Stop here if you used this workflow.

For a sale that requires the original order_create tool, use these steps instead.
1. Identify catalog items and quantities.
2. If a product cannot be matched, check data_list_departments. Confirm the substitute, price and handoff method before proceeding.
3. ${payment_method ? `Call data_list_payments_modes to find the ID for "${payment_method}".` : 'Leave payment unset to save as an unpaid quote.'}
4. Build the items array with the correct type ('catalog', 'dept', or 'free') and IDs.
5. Confirm the full sale and any amount already collected. Save a client-generated idempotencyKey (for example a UUID) and the full arguments before calling order_create. For a confirmed partial payment, include the positive amount collected as paymentAmount.
6. After a timeout or unknown result, retry with the same key and arguments. If the result is unresolved, check the order and its payments before starting another operation.
7. On success, confirm the sale and show the returned order ID. For a later payment, use order_edit on this ID with a distinct key.`,
                },
            }],
        })
    );

    server.registerPrompt(
        'daily-report',
        {
            title: 'Get daily sales report',
            description: 'Retrieve and summarise the sales report for a given date or yesterday.',
            argsSchema: {
                date: z.string().optional().describe('Date in YYYY-MM-DD format. Leave empty for yesterday\'s report.'),
            },
        },
        ({ date }: { date?: string }) => {
            let dateInstruction = 'Omit all date parameters to get yesterday\'s report.';
            if (date) {
                const [y, m, d] = date.split('-');
                dateInstruction = `Use y=${y}, m=${Number(m)}, d=${Number(d)}.`;
            }
            return {
                messages: [{
                    role: 'user',
                    content: {
                        type: 'text',
                        text: `Please fetch the sales report${date ? ` for ${date}` : ' for yesterday'}.

Steps:
1. Call report_get with ${dateInstruction}
2. Parse and summarise the HTML result: total revenue, number of orders, top departments, VAT breakdown, and payment methods.
3. Present the summary in a clear, readable format.`,
                    },
                }],
            };
        }
    );

    server.registerPrompt(
        'add-product',
        {
            title: 'Add a new product to the catalog',
            description: 'Guided workflow to create a product: choose department, VAT rate, price and optional variations.',
            argsSchema: {
                product_name: z.string().describe('Name of the product to add'),
                price: z.string().optional().describe('Selling price (e.g. "4.50")'),
            },
        },
        ({ product_name, price }: { product_name: string; price?: string }) => ({
            messages: [{
                role: 'user',
                content: {
                    type: 'text',
                    text: `Please add a new product called "${product_name}"${price ? ` priced at ${price}` : ''} to the catalog.

Steps:
1. Check existing products first. Call data_list_departments and ask me which department to use.
2. Call data_list_vats and verify which rate applies, including any department default.
3. Optionally call data_list_variations if this product has variants (size, colour, etc.).
4. Confirm the price, department and VAT with me before calling plu_add with title="${product_name}"${price ? `, price=${price}` : ''}, the chosen deptID, vatID, and any variationIDs.
5. Confirm the product was created and show its new ID.`,
                },
            }],
        })
    );
}
