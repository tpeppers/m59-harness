---
paths:
  - "tools/m59-prism*.mjs"
  - "tools/fleetscripts/shadow-rift.mjs"
  - "tools/fleetscripts/prism-quest.mjs"
  - "docs/m59-shadow-rift.md"
---
# Prisms: sides, bindings, and which one is where

*Loaded by Claude Code when a file matching `paths` above is read or edited.*

- **Every prism is named "prism".** The side count is in the look text and the icon
  (`prism3/5/7.bgf`); the shadow-rift binding is only in the look text, and only the room NAME —
  the bound square reaches no client. A run that binds is the one witness of the square; record it
  (`m59-prism-registry.mjs`), it cannot be read back later.
- **A prism record is never keyed by object id.** Ids are renumbered by every save and recycled;
  `substrate/prism-registry.json` links observations by binding, holder and move rules, and its
  header says what it cannot know (unbound prisms of one side count are interchangeable to it).
- **"binding not read" is not UNBOUND.** A chest or vault reading carries the icon (sides), never
  the binding; only a look at a carried or floor prism says UNBOUND. Keep the three states apart.
- Report a prism's whereabouts as "last seen <where>, <age> ago" — `node tools/m59-prisms.mjs`.
  Docs: [`docs/m59-shadow-rift.md`](../../docs/m59-shadow-rift.md#which-prism-is-where--the-prism-registry).
