---
paths:
  - "tools/m59-outfit*.mjs"
  - "tools/m59-supply*.mjs"
  - "tools/m59-bank*.mjs"
  - "tools/m59-smartloot*.mjs"
  - "tools/m59-loadout*.mjs"
  - "tools/m59-economy*.mjs"
  - "tools/m59-sell*.mjs"
  - "tools/m59-shop*.mjs"
  - "docs/m59-economy.md"
---
# Money, merchants and supply

*Loaded by Claude Code when a file matching `paths` above is read or edited. Moved verbatim from the root `CLAUDE.md` on 2026-12-08, which now carries only what every session needs; `node tools/m59-claudemd.mjs --check` holds that line. Add to this file, not to the root.*

Money, merchants and supply — [`docs/m59-economy.md`](../../docs/m59-economy.md):

- "Buys anything" is usually a ROBBERY. Skivlat takes what you hand him and gives nothing back; selling is an allowlist.
- A smith does not buy mushrooms, and offering him one is a successful call that returns a silence.
- Exactly two merchants hold a real inventory and can run out — of stock and of shelf space.
- A bank balance is prose, sent once; a withdrawal states the amount handed over, not the new balance. There is no bank in Barloque.
- A character that cannot RECEIVE is nearly always full — read `pack.percent` and `pack.binding`, not `carrying`.
- `trade` lies in both directions. Use `supply`, which verifies the receiver actually holds the goods.
- A hand-over that completes the handshake and moves nothing is usually a malformed id list, not a full pack — the test is the TAG, not whether there is more than one.
- A cursed weapon can never be put down: wielding one is the only irreversible mistake here.
- A loadout is an OVERLAY — silence means the behaviour that was already there, and a named want is not satisfied by the family.
- A guild want is an END STATE, not an errand, which is what makes it safe to give to twenty-one characters.
- Four containers, four different rules, and only the pack has two ceilings.
- A trip that cannot fix the thing that opened it will run for ever, and every lap reports success.
