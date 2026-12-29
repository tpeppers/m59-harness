// /inventory — WHAT THE FLEET IS CARRYING, WITH ROOM TO ACTUALLY LIST IT.
//
// Split out of /economy on 2026-09-17 at the operator's request: "let's break apart Economy
// (food/money/banking -- w/carve out exception for elders/herbs as 'create food') separated from
// Inventory (inventory items, pack-filled %, guild chests), giving the inventory more room to
// actually list out (no '... and 20 more')."
//
// THE TRUNCATION WAS THE WHOLE PROBLEM. The economy page listed a pack as forty names and then
// "and 20 more", inside a `<details>` inside a table row — which is the right shape for a
// footnote and the wrong one for the question people were actually bringing to it. A pack meter
// at 97% is a question; the answer is the list, and an answer that stops at forty is not one.
// Nothing here caps a list.
//
// AND THE TWO PAGES ASK DIFFERENT QUESTIONS, which is the better reason to split them than
// length. /economy asks whether the chain from loot to vigor is flowing — shillings, the bank,
// and the two reagents that `create food` turns into vigor. That is why elderberry and herbs
// STAY THERE and are not repeated here: on this fleet they are not inventory, they are fuel, and
// a reader looking at the food chain should not have to hold two tabs open. This page asks the
// other question — what is in the packs, how full are they, and what is in the chests — and it
// is the page somebody opens when a hand-over failed or a pack will not take any more.
//
// MAGIC ITEMS ARE MARKED HERE AND EVERYWHERE ELSE A PACK IS LISTED. `magicTag` is in
// m59-page-chrome.mjs beside the tab bar, for the reason the tab bar is there: six boards render
// inventories and a seventh opinion about what magic means would be invisible from whichever
// copy nobody edited. What it will NOT do is guess — an item nobody has looked at has no
// description to show, and rendering that as a plain name would assert it is mundane. See
// `magicOf` in m59-magicsort.mjs for the three states and why the grade alone is not one of them.
import { economy } from './m59-economy.mjs';
import { resolveFleet } from './m59-fleetpath.mjs';
import { esc, ago, num, NAV, STYLE, magicTag } from './m59-page-chrome.mjs';
import { StorageCache, GUILD_CHEST_SLOTS, VAULT_BULK_MAX, CHEST_BULK_MAX,
         BOOKMAKERS_CHESTS, LEGACY_CHEST_HALL, hallName } from './m59-storage.mjs';
import { readVaultSnapshots } from './m59-strategy-stats.mjs';
import { loadLooks, loadList, magicOf } from './m59-magicsort.mjs';
import { guildPlan, normalisePlan } from './m59-guildwants.mjs';
import { evictionOrder } from './m59-chest-eviction.mjs';
import { GuildRegistry } from './m59-guild-registry.mjs';
import { hallChoices, pickHall, hallLabel } from './m59-hall-select.mjs';
import { packItemLabel } from './m59-prism-sides.mjs';
import { loadRegistry, boundText, sidesText, holderText } from './m59-prism-registry.mjs';

// WHICH PRISM IS BOUND WHERE (operator 2026-12-28), from substrate/prism-registry.json, which the
// broker's prism sweep keeps (m59-prism-registry.mjs; `node tools/m59-prisms.mjs` prints the same).
// Bound prisms one row each; the rest grouped by holder and side count. Every row is "as last seen".
export function prismSection({ load = () => loadRegistry(), now = Date.now() } = {}) {
  let reg;
  try { reg = load(); } catch (e) { return `<h2>Prisms</h2><div class="dim">the prism registry will not read: ${esc(e.message)}</div>`; }
  const rows = reg.list({ includeMissing: false, now });
  if (!rows.length) return `<h2>Prisms</h2><div class="dim">no prism recorded yet — the broker's prism sweep fills this from packs, vaults and chests.</div>`;
  const age = (t) => ago(t);
  const bound = rows.filter(p => p.bound);
  const groups = new Map();
  for (const p of rows.filter(x => !x.bound)) {
    const k = `${p.holder_key}|${p.sides ?? '?'}|${p.bound_known}`;
    const g = groups.get(k) ?? { p, n: 0, newest: 0 };
    g.n++; g.newest = Math.max(g.newest, p.observed_at ?? 0); groups.set(k, g);
  }
  const tr = (cells) => `<tr>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`;
  return `<h2>Prisms</h2>
  <div class="sub" style="margin-top:-.4rem">Every prism we know of, as last observed. A binding is read
    from a look at a carried prism (the room's name only), or recorded with its square by the shadow-rift
    run that made it; a chest or vault reading gives the side count (from the icon) but never the binding.
    Unbound prisms of one side count cannot be told apart. <code>node tools/m59-prisms.mjs</code>.</div>
  <table class="t"><thead><tr><th>prism</th><th>sides</th><th>bound</th><th>where, last seen</th><th>seen</th></tr></thead><tbody>
  ${bound.map(p => tr([esc(p.pid), esc(sidesText(p)), `<b>${esc(boundText(p))}</b>`, esc(holderText(p.holder)), esc(age(p.observed_at))])).join('')}
  ${[...groups.values()].sort((a, b) => (a.p.sides ?? 99) - (b.p.sides ?? 99)).map(g =>
     tr([`x${g.n}`, esc(sidesText(g.p)), esc(g.p.bound_known ? 'UNBOUND' : 'binding not read'), esc(holderText(g.p.holder)), esc(age(g.newest))])).join('')}
  </tbody></table>`;
}

const { label: FLEET_LABEL } = resolveFleet();

const EXTRA_STYLE = `
  .packs { display:grid; gap:1rem; }
  .pack-card { background:var(--panel); border:1px solid var(--line); border-radius:10px;
               padding:.8rem 1rem; }
  .pack-card.full { border-color:#bf616a; }
  .pack-card h3 { margin:0 0 .2rem 0; font-size:.95rem; display:flex; gap:.6rem;
                  align-items:baseline; flex-wrap:wrap; }
  .pack-card h3 .pct { font-variant-numeric:tabular-nums; font-size:.8rem; color:var(--dim); }
  .stores { display:grid; grid-template-columns:repeat(auto-fit,minmax(280px,1fr)); gap:.9rem;
            margin-top:.6rem; }
  .store h4 { margin:0 0 .3rem 0; font-size:.8rem; text-transform:uppercase;
              letter-spacing:.04em; color:var(--dim); }
  /* THE LIST IS THE POINT, so it gets the width and the wrapping rather than one clipped line. */
  .itemgrid { display:flex; flex-wrap:wrap; gap:.25rem .7rem; font-size:.82rem;
              line-height:1.5; }
  .itemgrid .it { white-space:nowrap; }
  .itemgrid .none { color:var(--dim); font-style:italic; white-space:normal; }
  .chests { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr)); gap:1rem; }
  .chest h4 { margin:.7rem 0 .25rem 0; font-size:.75rem; text-transform:uppercase;
              letter-spacing:.04em; color:var(--dim); }
  .evict { margin:0; padding-left:1.6rem; font-size:.8rem; line-height:1.45; }
  .evict .t { font-size:.7rem; color:var(--dim); }
  .hist { font-size:.78rem; line-height:1.45; }
  .hist .when { color:var(--dim); font-variant-numeric:tabular-nums; }
  .chest { background:var(--panel); border:1px solid var(--line); border-radius:10px;
           padding:.8rem 1rem; }
  .chest.empty { border-style:dashed; opacity:.72; }
  .chest h3 { margin:0 0 .3rem 0; font-size:.85rem; }
  .bar { height:6px; background:var(--line); border-radius:3px; overflow:hidden; margin:.35rem 0; }
  .bar > i { display:block; height:100%; background:#8fbcbb; }
  .bar.hatch { background:repeating-linear-gradient(45deg,var(--line),var(--line) 4px,
               transparent 4px,transparent 8px); }
  /* WHICH HALL. Links rather than a form, for the reason the economy page's bank tabs are links:
     the page has a 60-second refresh, a link can be bookmarked, and it needs no JavaScript. */
  .halls { display:flex; gap:.4rem; flex-wrap:wrap; align-items:center; margin:-.2rem 0 .5rem; }
  .halls .k { color:var(--dim); font-size:.72rem; text-transform:uppercase; letter-spacing:.06em;
              margin-right:.2rem; }
  .halls a { font-size:.82rem; padding:.3rem .8rem; border:1px solid var(--line); border-radius:999px;
             color:var(--dim); text-decoration:none; }
  .halls a:hover { color:var(--fg); }
  .halls a.on { background:var(--accent); border-color:var(--accent); color:#fff; }
`;

// 0-100 with a fixed scale, and null renders hatched rather than as zero — "nobody has looked"
// and "it is empty" are opposite facts about a store, and the same rule the economy page follows.
function bar(percent, title = '') {
  if (percent == null)
    return `<div class="bar hatch" title="${esc(title || 'nobody has looked')}"></div>`;
  const p = Math.max(0, Math.min(100, Number(percent)));
  return `<div class="bar" title="${esc(title)}"><i style="width:${p}%"></i></div>`;
}

/**
 * ONE STORE'S CONTENTS, IN FULL.
 *
 * No cap. The old list stopped at forty and said "and 20 more", which is the one thing this
 * page exists to stop doing. A stack shows its count; a magic item shows its marker and carries
 * its description in the tooltip.
 *
 * The empty cases are DIFFERENT and must not render alike: an empty pack is a fact, an unheld
 * character is the absence of one, and a row with no such field at all is a broker older than
 * this page. Same rule the hatched bar follows.
 */
function itemGrid(items, empty, ctx) {
  if (!items || !items.length)
    return `<div class="itemgrid"><span class="none">${esc(empty)}</span></div>`;
  return `<div class="itemgrid">${items.map(i => {
    const m = magicOf(i, ctx);
    const count = (i.amount ?? 1) > 1 ? ` <span class="dim">x${num(i.amount)}</span>` : '';
    // A PRISM PRINTS ITS SIDE COUNT, "prism (5-sided)" — the fleet row groups prisms by it and
    // says so in `label` (m59-prism-sides.mjs). Plain "prism" means nobody has read it yet; the
    // broker's prism sweep is already queued to look.
    const unread = i.label !== undefined && i.sides == null
      ? ' title="side count not read yet — the broker looks at each prism once"' : '';
    return `<span class="it"${unread}>${esc(packItemLabel(i))}${count}${magicTag(m)}</span>`;
  }).join('')}</div>`;
}

// BOTH VAULTS, EACH UNDER ITS OWN HEADING. Obert Cair'bre's and Itzal cha'Nosak's are separate
// stores with separate 3000-bulk ceilings, read on separate trips, so each carries its own
// fullness and its own age. How a reading was placed is said when it is not a recorded room —
// see `vaultReadings` in m59-storage.mjs.
const VAULT_LABEL = { 114: 'mainland vault', 2005: 'island vault' };
const SOURCE_SAID = {
  room: '',
  vaultman: ' · placed by the vaultman the keeper named',
  snapshot: ' · from the keeper\'s vault-run snapshot',
  inferred: ' · room not recorded; mainland by construction (read before the island vault was readable)',
};
function vaultStore(v, ctx) {
  const r = v.reading;
  return `<div class="store">
    <h4>${esc(VAULT_LABEL[v.room] ?? `vault ${v.room}`)}</h4>
    <div class="dim" style="font-size:.74rem">${esc(v.npc)} · ${esc(v.where)} (${v.room})${r
      ? ` · ${num(r.fullness.bulk)} of ${num(VAULT_BULK_MAX)} bulk (${r.fullness.percent}%)
         · read ${esc(ago(r.observed_at))}${esc(SOURCE_SAID[r.source] ?? '')}` : ''}</div>
    ${itemGrid(r?.items, 'never read — a vault states its contents only when somebody asks this vaultman for a withdrawal list', ctx)}
  </div>`;
}
function unplacedStore(u, ctx) {
  return `<div class="store">
    <h4>vault, which one unknown</h4>
    <div class="dim" style="font-size:.74rem">${num(u.fullness.bulk)} bulk · read ${esc(ago(u.observed_at))}
      · nothing recorded which vaultman this came from, so it is not filed under either</div>
    ${itemGrid(u.items, 'empty', ctx)}
  </div>`;
}

// A RANKING, NOT A LOG. Nothing evicts from a guild chest yet: the server never does
// (chest.kod:29) and nothing in this repository withdraws by this order. So the card says
// "would give up first", and the history underneath says "left between readings", which is
// all two readings of a chest can know. See m59-chest-eviction.mjs.
const EVICT_SHOWN = 12;
function chestCard(ch, planItems, history, ctx) {
  const f = ch.fullness;
  const pctCls = f.percent >= 90 ? 'bad' : f.percent >= 70 ? 'warn' : '';
  const ev = evictionOrder(ch, planItems);
  const rows = ev.rows.slice(0, EVICT_SHOWN);
  const more = ev.rows.length - rows.length;
  const evictList = !ev.rows.length
    ? `<div class="dim" style="font-size:.78rem">nothing: every stack is within its plan target</div>`
    : `<ol class="evict">${rows.map(r => `<li>${esc(r.name)} <span class="dim">x${num(r.evict)}</span>
         <span class="t">· ${r.tier} · ${r.bulk == null ? 'bulk unknown' : `${num(r.bulk)} bulk`}
         · ${r.value_each == null ? 'no price' : `${num(r.value_each)} each`}</span></li>`).join('')}</ol>
       ${more > 0 ? `<details><summary class="dim" style="font-size:.75rem">and ${more} more, in order</summary>
         <ol class="evict" start="${EVICT_SHOWN + 1}">${ev.rows.slice(EVICT_SHOWN).map(r =>
           `<li>${esc(r.name)} <span class="dim">x${num(r.evict)}</span>
            <span class="t">· ${r.tier}</span></li>`).join('')}</ol></details>` : ''}
       <div class="dim" style="font-size:.72rem;margin-top:.2rem">evicting all of it frees
         ${num(ev.freeable_bulk)} bulk${ev.unknown_bulk.length ? ` plus ${ev.unknown_bulk.length}
         item(s) the weight table cannot size` : ''} · ${planItems ? `${planItems.length} planned item(s) kept to target`
         : 'no guild plan names this chest'}</div>`;
  const hist = !history.length
    ? `<div class="dim" style="font-size:.78rem">no change seen between readings yet. The history
         starts with the first re-reading after this was deployed.</div>`
    : `<div class="hist">${history.map(h => {
        const out = h.left.map(x => `${esc(x.name)} x${num(x.amount)}`).join(', ');
        const inn = h.arrived.map(x => `${esc(x.name)} x${num(x.amount)}`).join(', ');
        return `<div><span class="when">${esc(ago(h.at))}</span>
          ${out ? `<span class="bad">out</span> ${out}` : ''}${out && inn ? ' · ' : ''}${inn
          ? `<span class="dim">in</span> ${inn}` : ''}</div>`;
      }).join('')}</div>`;
  return `<div class="chest"><h3>${esc(ch.slot)}
      <span class="${pctCls}" style="font-weight:normal">${f.percent}%</span></h3>
    ${bar(f.percent, `${f.bulk} of ${f.max} bulk`)}
    <div class="dim" style="font-size:.75rem">${num(f.bulk)} of ${num(f.max)} bulk
      · ${num(f.max - f.bulk)} free · ${ch.items.length} stack(s)
      ${f.exact ? '' : ` · LOWER BOUND, ${f.unweighed.length} name(s) not in the weight table`}
      · read ${esc(ago(ch.observed_at))}</div>
    ${itemGrid(ch.items, 'empty', ctx)}
    <h4>would give up first</h4>
    ${evictList}
    <h4>left or arrived between readings</h4>
    ${hist}
  </div>`;
}

// ONE HALL AT A TIME, AND THE PAGE SAYS WHICH. A roster may hold several guilds, allied, each with
// its own hall, and a chest is named by its square -- "r18c6" is a chest in more than one hall -- so
// the chests, the plan they are ranked against and the history all have to come from ONE hall or the
// eviction order is computed against somebody else's plan. `hall` is the `?hall=<room>` the board
// server passed through; m59-hall-select.mjs picks the default the same way the planner does.
//
// RENT IS NOT ON THIS PAGE when there is one hall, because it never was (it is money, and lives on
// /economy). With more than one hall it is shown under the picker, because "whose hall is this and
// can it be filled" is then the first thing a reader needs and the guild's name alone does not say.
function rentLine(rent) {
  if (!rent) return 'rent not read';
  if (rent.in_guild === false) return 'the reader belonged to no guild';
  const due = rent.due ?? (rent.credit != null ? -rent.credit : null);
  const what = due == null ? 'rent unparsed' : due > 0 ? `owes ${num(due)} rent` : due < 0 ? `rent credit ${num(-due)}` : 'no rent owed';
  return `${what} · asked ${ago(rent.observed_at)}`;
}

export function renderInventory({ hours = 168, live = null, characters = null, hall = null } = {}) {
  const e = economy({ sinceMs: hours * 3600 * 1000, live, characters });
  const storage = new StorageCache();
  let halls = [];
  try { halls = hallChoices({ store: storage, registry: new GuildRegistry({ dir: storage.dir }) }); }
  catch { halls = []; }
  const pick = pickHall(halls, hall);
  const HALL = pick.room;
  const here = halls.find(c => c.room === HALL) ?? { room: HALL, name: hallName(HALL), guild: null, allies: [], rent: null };
  // The picker appears only when there is a choice to make -- or when the request named a hall that
  // is not one of the known ones, so there is a way back. One hall looks exactly as it always did.
  const showPicker = halls.length > 1 || (pick.explicit && !halls.some(c => c.room === HALL));
  const chests = storage.allChests({ room: HALL });

  // READ ONCE, FOR THE WHOLE PAGE. The look cache and the keep list are files; opening them per
  // item would be a few thousand reads to render one board.
  const ctx = { looks: loadLooks(), list: loadList() };
  // THE PLAN IS READ ONCE and its problems are not this page's to print: /planner owns them. A
  // missing plan is null, and a chest with no plan ranks every stack as unplanned, which is true.
  let plan = null;
  try { const raw = guildPlan(HALL); plan = !raw ? null : raw.chests instanceof Map ? raw : normalisePlan(raw); }
  catch { plan = null; }
  const planFor = (slot) => plan?.chests.get(slot) ?? null;

  const liveOf = new Map((live || []).map(x => [x.character, x]));
  // The keeper's own vault-run snapshots name the vaultman, which places readings the cache
  // file did not tag with a room. Read once; a missing directory is an empty list.
  let snapshots = [];
  try { snapshots = readVaultSnapshots(); } catch { snapshots = []; }
  const rows = e.rows.map(r => {
    const vaults = storage.readVaults(r.character, { snapshots });
    return {
      character: r.character,
      l: liveOf.get(r.character) ?? null,
      vaults,
      vaultItems: [...vaults.vaults.flatMap(v => v.reading?.items ?? []), ...(vaults.unplaced?.items ?? [])],
    };
  });

  // WORST FIRST, because the reason somebody opens this page is that something would not fit.
  // A pack with no reading sorts last rather than as 0% — it is not the emptiest, it is unknown.
  const sorted = [...rows].sort((a, b) =>
    (b.l?.pack?.percent ?? -1) - (a.l?.pack?.percent ?? -1));

  const held = rows.filter(r => r.l?.pack).length;
  const tight = rows.filter(r => (r.l?.pack?.percent ?? 0) >= 90).length;
  const magicHeld = rows.reduce((n, r) => n +
    (r.l?.pack_items ?? []).filter(i => magicOf(i, ctx)).length +
    r.vaultItems.filter(i => magicOf(i, ctx)).length, 0);
  const unread = rows.reduce((n, r) => n +
    (r.l?.pack_items ?? []).filter(i => magicOf(i, ctx)?.grade === 'unidentified').length, 0);
  const vaultsRead = (room) => rows.filter(r => r.vaults.vaults.some(v => v.room === room && v.reading)).length;

  const packCards = sorted.map(({ character, l, vaults }) => {
    const pack = l?.pack ?? null;
    const full = (pack?.percent ?? 0) >= 90;
    const vaultPct = vaults.vaults.map(v => `${(VAULT_LABEL[v.room] ?? `vault ${v.room}`).replace(' vault', '')} ${
      v.reading ? `${v.reading.fullness.percent}%` : 'never read'}`).join(' · ');
    return `
    <div class="pack-card${full ? ' full' : ''}">
      <h3>${esc(character)}
        <span class="pct">${pack ? `pack ${pack.percent}% · ${pack.binding}-bound`
                                 : 'pack not read'}</span>
        <span class="pct">vaults: ${esc(vaultPct)}</span>
      </h3>
      ${bar(pack?.percent ?? null, pack
        ? `${pack.bulk} bulk / ${pack.weight} weight against ${pack.max}, ${pack.binding}-bound`
        : 'no live inventory for this character — a stored sample carries totals, not an item list')}
      <div class="stores">
        <div class="store">
          <h4>pack</h4>
          ${pack ? `<div class="dim" style="font-size:.74rem">${pack.bulk} bulk / ${pack.weight} weight
             against a ceiling of ${num(pack.max)} (1700 + might*20)${pack.exact ? ''
             : ' — LOWER BOUND, some items are not in the weight table'}</div>` : ''}
          ${itemGrid(l?.pack_items, !l
            ? 'no item list — this character is not being held by the broker right now, and a stored sample carries totals rather than names'
            : Array.isArray(l.pack_items) ? 'nothing in the pack'
            : 'the broker holding this character is running code that does not report the item list — restart it and this fills in', ctx)}
        </div>
        ${vaults.vaults.map(v => vaultStore(v, ctx)).join('')}
        ${vaults.unplaced ? unplacedStore(vaults.unplaced, ctx) : ''}
      </div>
    </div>`;
  }).join('');

  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Inventory — ${esc(FLEET_LABEL)} fleet</title>
<meta http-equiv="refresh" content="60">
<style>${STYLE}${EXTRA_STYLE}</style>
</head><body><div class="wrap">
  <h1>Inventory</h1>
  <div class="sub">Every pack, both vaults, every chest — listed in full · ${esc(FLEET_LABEL)} fleet
    · shillings, the bank and the two <a href="/economy">create food</a> reagents live on the
    Economy page, because on this fleet they are fuel rather than cargo</div>
  ${NAV('inventory')}

  <div class="cards">
    <div class="card"><div class="k">packs read</div><div class="v">${held}</div>
      <div class="n">of ${rows.length} character(s) · the rest are not being held right now</div></div>
    <div class="card"><div class="k">at or over 90%</div>
      <div class="v ${tight ? 'warn' : ''}">${tight}</div>
      <div class="n">a full pack refuses every hand-over, on WEIGHT, and says nothing</div></div>
    <div class="card"><div class="k">magic items held</div><div class="v">${magicHeld}</div>
      <div class="n">in packs and both vaults · hover any one for its description</div></div>
    <div class="card"><div class="k">vaults read</div>
      <div class="v">${vaultsRead(114)} / ${vaultsRead(2005)}</div>
      <div class="n">mainland / island, of ${rows.length} · each vault is its own ${num(VAULT_BULK_MAX)} bulk</div></div>
    <div class="card"><div class="k">awaiting a reveal</div>
      <div class="v ${unread ? 'warn' : ''}">${unread}</div>
      <div class="n">graded unidentified — ${unread ? `${unread * 3} orc teeth to read them all`
        : 'nothing in the fleet reads unidentified'}</div></div>
  </div>

  <h2>Every pack</h2>
  <div class="sub" style="margin-top:-.4rem">Fullest first, because the reason to open this page
    is usually that something would not fit. A character nobody is holding sorts LAST rather than
    as 0% — an unread pack is unknown, not empty. Nothing below is truncated.</div>
  <div class="packs">${packCards || '<div class="dim">no characters</div>'}</div>

  ${prismSection()}

  <h2>Guild chests${showPicker ? ` — ${esc(here.name)}` : ''}</h2>
  ${showPicker ? `<nav class="halls" aria-label="which guild hall">
    <span class="k">hall</span>${halls.map(c => `
    <a href="?hall=${c.room}&amp;hours=${esc(String(hours))}"${c.room === HALL ? ' class="on" aria-current="page"' : ''}
       title="${esc(`${c.chests} chest reading(s)${c.has_plan ? ' · has a plan' : ''}`)}">${esc(hallLabel(c))}</a>`).join('')}
  </nav>
  <div class="sub" style="margin-top:-.2rem">${esc(here.name)} (room ${HALL}) · ${here.guild
      ? `owned by <b>${esc(here.guild)}</b>${here.allies?.length ? ` · allied with ${esc(here.allies.join(', '))}` : ''}
         · ${esc(rentLine(here.rent))}`
      : 'nothing records which guild owns this hall'}${pick.invalid
      ? ` · <span class="warn">"${esc(pick.invalid)}" is not a guild hall room (701-715), so this is the default hall</span>` : ''}</div>` : ''}
  <div class="sub" style="margin-top:-.4rem">A chest is ${num(CHEST_BULK_MAX)} BULK and no
    weight limit at all (chest.kod:29) — so it is the one store in the game that a heavy
    haul does not fill. ${HALL === LEGACY_CHEST_HALL
      ? `The Bookmaker's hall builds ${BOOKMAKERS_CHESTS}
    (guildh14.kod:518,520,522) at r18c2, r18c6 and r20c4; a hall may hold ${GUILD_CHEST_SLOTS}.`
      : `${esc(here.name)} builds whatever its own guildh*.kod creates; a hall may hold ${GUILD_CHEST_SLOTS}.`}
    Each is named by the SQUARE it stands on rather than by a slot number — an object id is
    a handle the server recycles and a chest cannot move — so only chests somebody has
    actually looked inside appear here. There is no list of every square a chest could
    occupy, and inventing rows for the unopened ones would be inventing chests.
    <b>Nothing evicts from a chest yet</b> — a full one refuses the next deposit — so "would give
    up first" is the order the guild plan implies (not in this chest's plan, then above its
    target; least value per bulk first, unpriced last), and the history is what changed between
    two readings, whoever took it.</div>
  <div class="chests">
    ${chests.length === 0
      ? `<div class="chest empty"><h3>nothing looked in yet</h3>
           <div class="dim" style="font-size:.8rem">no chest in the hall has been opened.
           That is not the same as the hall being empty.</div></div>`
      : chests.map(ch => !ch.items
      ? `<div class="chest empty"><h3>${esc(ch.slot)}</h3>
           <div class="dim" style="font-size:.8rem">opened, but nothing has been read out of
           this chest. That is not the same as empty.</div></div>`
      : chestCard(ch, planFor(ch.slot), storage.readChestHistory(ch.slot, { limit: 8, room: HALL }), ctx)).join('')}
  </div>

  <div class="sub" style="margin-top:1.2rem">Magic markers come from the server's own rarity
    grade and from ${esc(ctx.list.source?.exists ? ctx.list.source.path : 'the committed default list')}.
    A description is shown when somebody has read one — ${
      Object.keys(ctx.looks.items ?? {}).length} item name(s) have been read so far, by
    <code>m59-reveal.mjs desk --look</code>. An item with nothing read carries no marker, which
    means "nothing is known", never "it is ordinary".${ctx.looks.unreadable
      ? ` <b>The look cache at ${esc(ctx.looks.source)} will not parse (${esc(ctx.looks.unreadable)}),
          so every tooltip below is missing its description.</b>` : ''}</div>
</div></body></html>`;
}
