---
paths:
  - "tools/m59-never-sell*.mjs"
  - "tools/m59-depot*.mjs"
  - "tools/fleetscripts/depot-haul.mjs"
  - "substrate/never-sell.example.json"
  - "substrate/farm-strategies.example/*island-depot*.mjs"
---
# Never-sell and the depot farm

Argument and commands: [economy, never sold](../../docs/m59-economy.md#never-sold-the-depot-reagents-substratenever-selljson-m59-never-sellmjs)
and [the depot farm](../../docs/m59-economy.md#the-depot-farm-farm-haul-count-island-depot--depot-haul-m59-depot-farmmjs-m59-depotmjs).

- **Never add the never-sell list to `protectedItemNames()`.** That list is also the deposit filter and the
  giveable larder; a name in it cannot be put in a chest or given (the 2026-09-17 unsellable-and-undepositable
  deadlock). Disposal sites use `dropProtectedNames()`; sales use `inventorySalePlan` and `saleBlocked`.
- **A new sell or drop path must consult `isNeverSold`** (or go through `sellOne`, whose `saleBlocked` already does).
  `m59-never-sell-test.mjs` source-checks the known disposal sites; add yours to it.
- **Tests that exercise sales must point `M59_NEVER_SELL_FILE` at a scratch path**, or this checkout's own
  `substrate/never-sell.json` decides them (island-sale and make-space tests do).
- **Keep the farms' loot list and never-sell in step.** A looted reagent missing from never-sell is sold at the
  next keeper sale; one on never-sell but not looted is never picked up. `m59-depot-test.mjs` pins the example pair.
- **Deposits are counted off the pack, never off the request.** `depositedBetween(before, after)`; a ledger row
  that says 704 got something must be a pack that lost it while standing in 704.
- **A chest holds 24,000 bulk.** Do not size any target as if the depot could hold Goal B; it is a flow.
