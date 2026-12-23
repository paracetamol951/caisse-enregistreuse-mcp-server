# Deferred stock journal tools

The inventory-journal.patch file is based on 833306e and retains the TypeScript registrations, schemas and transport tests for the deferred stock journal. It is excluded from npm packages and the Docker build. The active connector still reads balances and records purchase receipts.

Before reintroducing these operations, check journal support and capability names in the PHP API. Review the patch against the current connector, including the count of tools in the OAuth test. Update the negative assertions in the discovery test, the guides, examples and counts in the README together with any future activation. Build and verify all profiles locally.

## Deferred merchant tool selection

The merchant-personalization.patch file records a separate prototype based on 6ce2b5e. It depends on matching PHP authorization changes and a database migration. It is excluded from all runtime packages. Do not apply it to a live checkout.

To inspect the prototype, use a fresh detached worktree at the recorded base and run git apply --check on the patch there. Before integrating any of it, reconcile both protocol versions, per-shop consent, the optional Claude catalogue and the current monitoring expectations. Recheck all five profiles using synthetic data.
