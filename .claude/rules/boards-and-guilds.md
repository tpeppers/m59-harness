---
paths:
  - "tools/m59-page-chrome*.mjs"
  - "tools/m59-board*.mjs"
  - "tools/m59-planner*.mjs"
  - "tools/m59-guild*.mjs"
  - "tools/m59-compendium*.mjs"
  - "compendium/*.html"
  - "docs/m59-boards.md"
  - "docs/m59-guilds.md"
---
# Boards, the compendium, the planner, and guilds

*Loaded by Claude Code when a file matching `paths` above is read or edited. Moved verbatim from the root `CLAUDE.md` on 2026-12-08, which now carries only what every session needs; `node tools/m59-claudemd.mjs --check` holds that line. Add to this file, not to the root.*

Boards, the compendium and the planner — [`docs/m59-boards.md`](../../docs/m59-boards.md):

- Six boards share one tab bar in `m59-page-chrome.mjs`; a seventh written by hand is invisible from whichever copy nobody edited.
- A bank balance leaves a trace and a purse does not, so a column of dashes means no sample, not a broke fleet.
- The planner is the only page that can WRITE, and it shares its stat pane with the `/stats` board rather than copying it.

Guilds — [`docs/m59-guilds.md`](../../docs/m59-guilds.md):

- A guild command you lack the bit for is refused by TOTAL SILENCE. Check the bitmask the server handed you, before the send.
- Lieutenant is capped at 2 and lord is uncapped, so spread to lord; the refusal goes to the promoter and is invisible from the member's side.
- An invitation is an object in the invitee's pack that dies if either of them walks, and an inviter may hold only one.
