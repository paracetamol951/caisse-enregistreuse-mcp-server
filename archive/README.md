# Deferred stock journal tools

The internal patch retains the TypeScript registrations, schemas and transport tests for the deferred stock journal. It is excluded from npm packages and the Docker build. The active connector still reads balances and records purchase receipts.

Before reintroducing these operations, check journal support and capability names in the PHP API. Review the patch against the current connector, including the count of tools in the OAuth test. Update the negative assertions in the discovery test, the guides, examples and counts in the README together with any future activation. Build and verify all profiles locally.
