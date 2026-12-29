// HAUL A FARMER'S DEPOT REAGENTS TO THE DEPOT HALL, AND COME BACK: the bank trip of a depot farm.
//
// Operator, 2026-12-29: "implement Goal B via farming rather than buying ... some assigned farming heroes stuff the
// guild hall chests with everything we need ... accumulate the reagents in the Wryn's Keep guild hall." A depot farmer
// (a farm strategy such as island-depot-shamans, substrate/farm-strategies.example/) loots the island reagents, which
// substrate/never-sell.json keeps from every merchant and every make-room drop (m59-never-sell.mjs). So its pack fills
// with them and its own sell trip is held ("full of kept stock"). This is the trip that empties it: read the pack, walk
// to the depot, put in every listed reagent it holds (less `keep`), walk back to where it started.
//
//   node tools/m59-fleet-repl.mjs  ->  dry depot-haul agents=t6
//                                      depot-haul agents=t6 keep=kriipa%20claw:20
//   node tools/m59-depot-farm.mjs --fleet prod --agents t6,t8 --watch      runs this for a farmer whose pack is full
//
// THE ROAD IS WHATEVER walk() GIVES. From Ko'catan the depot (704, entered from Jasper) is on the mainland. Until a
// walkable crossing exists in the router (the live player portal Ko'catan 2009 -> East Jasper 350 is being taught to it
// separately) that walk can fail without anybody being hurt: "router gave no hops". So the depot walk is OPTIONAL, and
// when it fails while the body is still on the island, the haul deposits in the island's own hall instead (`fallback`:
// default the Ko'catan hall recorded in substrate/storage/guild-halls.json, else one with chest readings, else 713,
// m59-depot.mjs islandHall) -- and records WHICH, so the ledger never claims a deposit in 704 that went to 713.
// `fallback=-1` turns that off: a failed depot walk then deposits nothing and walks home.
//
// EVERY RUN LEAVES RECEIPTS in substrate/depot-ledger.ndjson (gitignored): one `deposit` row per hall that took
// something, with the per-item amounts read off the pack before and after (never what was asked for), one `route` row
// when the depot walk failed, one `no_deposit` row when the run moved nothing. `node tools/m59-depot.mjs` sums them.
//
// THE DOOR IS THE SERVER'S: the depot admits members of its owner's guild and of the guilds THE OWNER lists as allies,
// rank SIR or better (ghall.kod:1039). A member of any other guild is refused at the door in silence ("guild door N
// could not be crossed") -- assign depot farmers from the guilds substrate/hall-depot.json names.
import { walk, verify, onlyWhen } from '../m59-fleetscript.mjs';
import { depositWithRecovery, defaultHall } from '../m59-hall-access.mjs';
import { parseStockTargets } from '../m59-hall-depot.mjs';
import { appendDepotReceipt, depositedBetween, haulPuts, islandHall } from '../m59-depot.mjs';
import { neverSoldNames } from '../m59-never-sell.mjs';

// The island's room range (m59-autopilot.mjs ISLAND_ROOMS; pinned equal by m59-depot-test). Not imported: that module
// is the keeper, and a script should not load it to compare two numbers.
export const ISLAND_RANGE = Object.freeze([2000, 2699]);
const onIsland = room => Number(room) >= ISLAND_RANGE[0] && Number(room) <= ISLAND_RANGE[1];

/** The items a haul carries: `items=` when given, else the never-sell list. */
export function haulItems(raw) {
  const named = String(raw ?? '').split(',').map(s => s.trim()).filter(Boolean);
  return named.length ? named : neverSoldNames();
}

export const script = {
  name: 'depot-haul',
  describe: 'Walk a depot farmer to the depot hall with its never-sold reagents, put them in, and walk back; the island hall if the depot is not walkable.',
  recipe: {
    effect: 'Each agent comes back holding only `keep` of each hauled item; the rest is in the depot chests (or the island hall, recorded).',
    run: 'depot-haul agents=<one or more> [items=<a,b>] [keep=<item:n,...>] [hall=704] [fallback=713|-1] [home=<room>]',
    needs: ['guild rank SIR or better in the depot owner\'s guild or one of ITS allies — the door refuses in silence',
            'a hall password recorded for that hall (node tools/m59-hallsecret.mjs show)',
            'substrate/never-sell.json naming the reagents, or items='],
    cost: { time: 'the road to the hall and back plus 1-3 min inside; island -> 704 depends on the crossing',
            risk: 'the road; the health floor and the journey guard apply' },
  },
  params: {
    agents: { type: 'agents', required: true, describe: 'who to empty' },
    items: { type: 'string', default: '', describe: 'what to haul, a,b,c; empty = substrate/never-sell.json' },
    keep: { type: 'string', default: '', describe: 'what stays in the pack: item:n,... (default none)' },
    hall: { type: 'number', default: 0, describe: 'the depot room; 0 = substrate/hall-depot.json, else 714' },
    fallback: { type: 'number', default: 0, describe: 'the island hall when the depot walk fails on the island; 0 = islandHall(), -1 = none' },
    home: { type: 'number', default: 0, describe: 'where to go afterwards; 0 = where the body started' },
    minHealth: { type: 'number', default: 0.8 },
  },

  async steps(p, state = {}) {
    const agent = p.agent;
    const names = haulItems(p.items);
    const keep = Object.fromEntries(parseStockTargets(p.keep).map(t => [t.item, t.keep]));
    const hall = Number(p.hall) || defaultHall();
    const fb = Number(p.fallback) === -1 ? null : (Number(p.fallback) || islandHall().room);
    const home = Number(p.home) || Number(state?.startRoom) || null;
    const mine = () => ((state.depotHaul ??= {})[agent] ??= { puts: null, done: [] });
    const receipt = (row, fleet = null) => appendDepotReceipt({ fleet: fleet ?? mine().fleet ?? null, agent,
      character: mine().character ?? null, from: Number(state?.startRoom) || null, ...row });
    const pack = async call => {
      const inv = await call('inventory', { agent }, 60_000).catch(e => ({ error: e?.message ?? String(e) }));
      return Array.isArray(inv?.items) ? inv.items : null;
    };
    const putIn = (where, fallback) => verify(async ({ call, fleet }) => {
      const before = await pack(call);
      const puts = before ? haulPuts(before, names, keep) : mine().puts;
      if (!puts?.length) { console.log(`  ${agent}: nothing left to put in at ${where}`); return true; }
      const r = await depositWithRecovery(call, agent, puts.map(x => ({ item: x.item, amount: x.amount })));
      const after = await pack(call);
      const deposited = before && after ? depositedBetween(before, after, puts) : {};
      const total = Object.values(deposited).reduce((n, k) => n + k, 0);
      if (total > 0) {
        mine().done.push({ hall: where, deposited });
        receipt({ kind: 'deposit', hall: where, fallback, deposited, asked: Object.fromEntries(puts.map(x => [x.item, x.amount])),
          attempts: r.attempts, why: r.why ?? null }, fleet);
      }
      console.log(`  ${agent}: hall ${where}${fallback ? ' (island fallback)' : ''} took ${total} of ` +
                  `${puts.reduce((n, x) => n + x.amount, 0)}: ${Object.entries(deposited).map(([k, v]) => `${v} ${k}`).join(', ') || 'nothing'}` +
                  (r.why ? `  ${r.ok ? 'NOTE' : 'REFUSED'}: ${r.why}` : ''));
      return total > 0 ? { ok: true } : { ok: false, why: `hall ${where} took nothing: ${r.why ?? 'no reason given'}` };
    }, `put the hauled reagents into hall ${where}, read back off the pack`);
    const due = () => (mine().puts ?? []).length > 0;
    return [
      verify(async ({ call, fleet }) => {
        const items = await pack(call);
        if (!items) return { ok: false, why: 'the pack could not be read' };
        mine().fleet = fleet ?? null;
        // The character's NAME for the ledger (an agent handle is a slot, a name is who did it). Best effort.
        const rows = await call('fleet', {}, 60_000).catch(() => null);
        mine().character = (rows?.fleet ?? []).find(r => r.agent === agent)?.character ?? null;
        if (!names.length) return { ok: false, why: 'nothing to haul: substrate/never-sell.json is absent or empty and no items= was given' };
        mine().puts = haulPuts(items, names, keep);
        console.log(`  ${agent}: ${due() ? `hauling ${mine().puts.map(x => `${x.amount} ${x.item}`).join(', ')} to ${hall}` +
                                           (fb ? ` (island fallback ${fb})` : '')
                                         : `none of ${names.length} hauled item(s) above its keep — nothing to do`}`);
        return true;
      }, 'read the pack: what to haul'),
      ...onlyWhen(due, [
        { ...walk(hall, { why: `the depot hall ${hall}` }), optional: true },
        putIn(hall, false),
      ]),
      // `anywhere`: runs whether or not the depot walk got there (an optional walk's failure skips only the steps that
      // needed its room). Decides the fallback from where the body actually IS.
      ...onlyWhen(() => due() && !mine().done.length, [{
        ...verify(async ({ call }) => {
          const look = await call('look', { agent }, 30_000).catch(() => null);
          const room = Number(look?.room?.num ?? look?.room_num) || null;
          mine().room = room;
          mine().fallbackDue = !!fb && onIsland(room);
          receipt({ kind: 'route', hall, reached: false, at_room: room,
            fallback: mine().fallbackDue ? fb : null,
            why: mine().fallbackDue ? `the walk to ${hall} did not arrive and the body is still on the island (room ${room})`
                                    : `the walk to ${hall} did not arrive; body in room ${room}${fb ? ', off the island, so no island fallback' : ', no fallback configured'}` });
          console.log(`  ${agent}: did not reach ${hall} (in room ${room ?? '?'})` + (mine().fallbackDue ? ` -- depositing in the island hall ${fb} instead` : ''));
          return true;
        }, 'the depot walk did not arrive: decide the fallback from where the body is'),
        anywhere: true,
      }]),
      ...(fb ? onlyWhen(() => due() && !mine().done.length && mine().fallbackDue, [
        { ...walk(fb, { why: `the island hall ${fb} (fallback)` }), optional: true },
        putIn(fb, true),
      ]) : []),
      ...(home ? onlyWhen(due, [{ ...walk(home, { why: 'back to the farm' }), always: true }]) : []),
      {
        ...verify(async () => {
          if (due() && !mine().done.length) receipt({ kind: 'no_deposit', hall, fallback: fb,
            why: 'no hall took anything this run', puts: Object.fromEntries((mine().puts ?? []).map(x => [x.item, x.amount])) });
          return true;
        }, 'record a run that moved nothing'),
        always: true, anywhere: true,
      },
    ];
  },
};
