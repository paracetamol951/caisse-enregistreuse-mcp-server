#!/bin/bash
# Called in the pinned build container, with the source archive mounted read-only.
set -euo pipefail
cd /work
tar -xf /inputs/source.tar
cmp /inputs/package-lock.json package-lock.json
cmp /inputs/package.json package.json
node --version
npm --version
npm run build
node --import tsx --test --test-concurrency=2 --test-reporter=tap "tests/*.test.mjs" > /results/tests.tap
tail -n 10 /results/tests.tap
npm run release:permissions > /results/permissions.tap
tail -n 12 /results/permissions.tap
node scripts/tool-inventory.mjs > /results/inventory.json
node scripts/release/build.mjs /runtime/candidate
cd /runtime/candidate
sha256sum --quiet -c SHA256SUMS
cd /work
node scripts/release/check.mjs /runtime/candidate /results/contracts.json
# No archive is written before the catalogue comparison succeeds.
cd /runtime/candidate
tar --sort=name --mtime=@0 --owner=0 --group=0 -cf /results/runtime.tar SHA256SUMS merchant essential buyer nearby
