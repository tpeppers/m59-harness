// TO THE ISLAND: ICKY CAVE -> THE ORC CAVES -> TWO RESCUES -> KO'CATAN, PAID ANY WAY THE BODY CAN PAY.
//
// Operator, 2026-12-05: "it should be a standard harness function (rescue to island / chalice to island ... should be a
// single script since chalice/rescue-potion/rescue-spell are basically interchangeable), and that FleetScript should
// have a built in 'optionally drink from the vigor pool'".
//
//   to-island agents=t2,t4 caster=t4                    t4 dispels the Icky Cave wall, t2 crosses and rides to Ko'catan
//   to-island agents=t2 ride=rescue pool=false          t2 dispels for itself (it must know dispel illusion), no pool
//   to-island agents=t2,t12,t4 caster=t4 ride=any       two riders on one dispel, each leg paid with whatever is in hand
//
// WHY ONE SCRIPT. A sip of a Chalice of the Rain, a cast of Rescue and a quaffed potion of deliverance are the same
// thing to the server -- chalice.kod and rescuep.kod both apply SID_RESCUE, and rescue.kod DoRescue picks the landing --
// so from the orc caves (2500) the first lands in "A spring of vitality" (2510) and the second in the Ko'catan inn (2001)
// whichever way each is paid. `ride` chooses how (tools/m59-island-chalice.mjs rideMode):
//   auto    one full cup -> the cup; else Rescue known, karma >= +30 and two emeralds -> the spell; else two potions;
//           else any mix that pays two legs
//   cup | rescue | potion   insist on that one source for both legs
//   any     leg by leg: the spell while it is payable, then a potion, then the cup
// A ride that drank from a cup refills it in the jungle (refillIslandCup); one that did not has nothing to refill.
//
// THE POOL OF VIGOR (`pool`, default true): between the two legs the body stands in the spring in 2510 and drinks until
// 200 vigor or full (drinkPoolOfVigor) -- free, because the second Rescue is a wait anyway. `pool=false` skips it.
//
// THE WALL. The passage from Icky Cave (27) to the orc caves is behind an illusion (cave2.kod sectors 1-5) that a
// Dispel Illusion opens for 30 s (2 vials of solagh, 1 dragonfly eye, 1 uncut seraphym, 20 mana; a room spell, so the
// caster may stand anywhere in 27). With `caster`, that body (listed in `agents` too) walks to 27, waits for every rider
// to be there, casts, and keeps REOPENING the wall until every rider has crossed (a recast cannot extend a window, only
// reopen a closed one). Without one, a rider whose wall is shut casts it for itself. A rider already in the orc caves
// skips the wall; one already in 2510 or on the island is picked up where it is (rideIslandCup's own recovery).
import { verify, act } from '../m59-fleetscript.mjs';
import { asAgents } from '../m59-fleetlib.mjs';
import { rideIslandCup } from '../m59-island-chalice.mjs';
import { readIslandFinePosition } from '../m59-island-finewalk.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));
export const WALL = Object.freeze({
  room: 27, stand: { row: 23, col: 16 }, sectors: [1, 2, 3, 4, 5], openHeight: 24,
  spell: 'dispel illusion', mana: 20, said: /cross your eyes momentarily/i,
  reagents: [{ rx: /^dragonfly eyes?$/i, per: 1 }, { rx: /^uncut seraphyms?$/i, per: 1 }, { rx: /^vials? of solagh$/i, per: 2 }],
});
const count = (items, rx) => (items ?? []).filter(i => rx.test(String(i.name ?? ''))).reduce((n, i) => n + (i.amount > 0 ? i.amount : 1), 0);
/** How many Dispel Illusion casts this pack can pay for. */
export const dispelCasts = items => Math.min(...WALL.reagents.map(r => Math.floor(count(items, r.rx) / r.per)));
const roomOf = async (call, agent) => Number((await call('look', { agent }, 20_000).catch(() => null))?.room?.num);
const inOrcCaves = room => room >= 2500 && room <= 2510;
const onIsland = room => room >= 2000 && room < 2500;
async function wallOpen(ctx) {
  const l = await readIslandFinePosition(ctx).catch(() => null);
  return WALL.sectors.every(id => l?.sector_heights?.[id] === WALL.openHeight);
}
/** One Dispel Illusion by `who`; true when the wall reads open. */
async function dispel(ctx, who) {
  await ctx.call('rest', { agent: who, stand: true }, 20_000).catch(() => null);
  const c = await ctx.call('cast', { agent: who, spell: WALL.spell }, 60_000).catch(e => ({ error: e.message }));
  let open = (c?.messages ?? []).some(t => WALL.said.test(String(t)));
  for (const t0 = Date.now(); Date.now() - t0 < 6_000 && !open; ) { open = await wallOpen(ctx); if (!open) await sleep(400); }
  console.log(`  ${who}: dispel illusion -> ${open ? 'OPEN' : 'did not open (' + JSON.stringify(c?.messages ?? c?.error ?? '').slice(0, 100) + ')'}`);
  return open;
}

const RUNS = new Map();   // the run's key -> { ready:Set, crossed:Set, gaveUp:Set, done, failed }

export const script = {
  name: 'to-island',
  describe: "Icky Cave to Ko'catan: cross the illusion wall, then two Rescues paid by chalice, spell or potion; optional pool of vigor",
  params: {
    agents: { type: 'agents', required: true, describe: 'the riders, and the caster if there is one' },
    caster: { type: 'agent', default: '', describe: 'a body that knows dispel illusion and opens the Icky Cave wall for the riders (stays in 27)' },
    ride: { type: 'string', default: 'auto', options: ['auto', 'cup', 'rescue', 'potion', 'any'], describe: 'how each Rescue is paid' },
    pool: { type: 'boolean', default: true, describe: 'drink from the pool of vigor in 2510 between the two Rescues' },
    keepItems: { type: 'boolean', default: true, describe: 'a cup rider: reclaim what the jungle guard made it put down at the refill' },
    waitMin: { type: 'number', default: 20, describe: 'how long the caster waits for every rider to reach the wall' },
    holdMin: { type: 'number', default: 6, describe: 'how long the caster keeps reopening the wall for riders still crossing' },
    casterHome: { type: 'room', default: 0, describe: 'where the caster walks afterwards (0: stays in Icky Cave)' },
    minHealth: { type: 'number', default: 0.6 }, fragileBelow: { type: 'number', default: 20 },
  },
  async steps(p) {
    const agent = p.agent, caster = String(p.caster || '').trim();
    const riders = asAgents(p.agents).filter(a => a !== caster);
    if (!riders.length) throw Error('to-island needs at least one rider besides the caster');
    const key = asAgents(p.agents).join(',');
    const run = RUNS.get(key) ?? (RUNS.set(key, { ready: new Set(), crossed: new Set(), gaveUp: new Set(), done: false, failed: null }), RUNS.get(key));
    const toWall = verify(async ctx => {
      const room = await roomOf(ctx.call, agent);
      if (agent !== caster && (inOrcCaves(room) || onIsland(room))) return true;   // already past the wall
      if (room !== WALL.room) {
        const t = await ctx.call('travel', { agent, to: WALL.room, run_errands: false }, 30_000).catch(e => ({ error: e.message }));
        for (const t0 = Date.now(); Date.now() - t0 < 900_000; await sleep(3_000))
          if (await roomOf(ctx.call, agent) === WALL.room) break;
        if (await roomOf(ctx.call, agent) !== WALL.room) return { ok: false, why: 'did not reach Icky Cave: ' + JSON.stringify(t?.error ?? t?.reason ?? '').slice(0, 120) };
      }
      await ctx.call('walk_to', { agent, row: WALL.stand.row, col: WALL.stand.col, room: WALL.room }, 60_000).catch(() => null);
      return true;
    }, 'in Icky Cave, at the wall');

    if (agent === caster) return [
      act('cancel_movement', {}),
      verify(async ({ call }) => dispelCasts((await call('inventory', { agent }, 60_000)).items) >= 1
        ? true : (run.failed = 'the caster carries no full set of dispel reagents', { ok: false, why: run.failed }), 'at least one cast of dispel reagents'),
      toWall,
      verify(async ctx => {
        const until = Date.now() + Number(p.waitMin) * 60_000;
        while (!riders.every(r => run.ready.has(r) || run.crossed.has(r))) {
          if (run.failed) return { ok: false, why: 'a rider gave up: ' + run.failed };
          if (Date.now() > until) { run.failed = `riders not at the wall in ${p.waitMin} min`; return { ok: false, why: run.failed }; }
          await sleep(3_000);
        }
        const holdUntil = Date.now() + Number(p.holdMin) * 60_000;
        let casts = 0, misses = 0;
        while (run.crossed.size + run.gaveUp.size < riders.length && Date.now() < holdUntil && !run.failed) {
          if (await wallOpen(ctx)) { await sleep(700); continue; }
          const items = (await ctx.call('inventory', { agent }, 60_000).catch(() => null))?.items;
          if (items && dispelCasts(items) < 1) { run.failed = 'the caster ran out of dispel reagents'; break; }
          const mana = Number((await ctx.call('look', { agent }, 20_000).catch(() => null))?.mana?.value);
          if (mana < WALL.mana) { await ctx.call('rest', { agent }, 20_000).catch(() => null); await sleep(10_000); continue; }
          casts++;
          if (await dispel(ctx, agent)) misses = 0; else if (++misses >= 4) { run.failed = 'four dispels in a row did not open the wall'; break; }
        }
        run.done = true;
        console.log(`  ${agent}: ${casts} dispel(s); crossed ${[...run.crossed].join(',') || 'nobody'} of ${riders.join(',')}`);
        return run.failed ? { ok: false, why: run.failed } : true;
      }, 'open the wall and keep it open until every rider has crossed'),
      ...(Number(p.casterHome) > 0 ? [verify(async ctx => { await ctx.call('travel', { agent, to: Number(p.casterHome), run_errands: false }, 30_000); return true; }, 'the caster heads home')] : []),
    ];

    return [
      act('cancel_movement', {}),
      verify(async ctx => { const r = await ctx.call('autopilot', { agent, action: 'town_trip', op: 'drop', hold_ms: 0 }).catch(() => null); return true; }, 'no town trip in the way'),
      toWall,
      verify(async ctx => {
        let room = await roomOf(ctx.call, agent);
        if (inOrcCaves(room) || onIsland(room)) { run.crossed.add(agent); return true; }
        run.ready.add(agent);
        const selfCast = !caster;
        for (let attempt = 1; attempt <= 10; attempt++) {
          if (run.failed && caster) break;
          // wait for the caster's window, or open it ourselves
          if (selfCast) {
            if (!(await wallOpen(ctx))) {
              const items = (await ctx.call('inventory', { agent }, 60_000).catch(() => null))?.items;
              if (dispelCasts(items) < 1) return { ok: false, why: 'the wall is shut, no caster was named and this rider has no dispel reagents' };
              if (!(await dispel(ctx, agent))) { await sleep(3_000); continue; }
            }
          } else {
            const t0 = Date.now();
            while (!(await wallOpen(ctx)) && Date.now() - t0 < 120_000 && !run.done && !run.failed) await sleep(250);
          }
          // GO IMMEDIATELY (operator, 2026-10-23): an ordinary walk to 2500 while the wall reads open.
          await ctx.call('travel', { agent, to: 2500, run_errands: false }, 20_000).catch(() => null);
          for (const t0 = Date.now(); Date.now() - t0 < 32_000; await sleep(400)) {
            room = await roomOf(ctx.call, agent);
            if (inOrcCaves(room)) { run.crossed.add(agent); console.log(`  ${agent}: CROSSED to the orc caves (attempt ${attempt})`); return true; }
          }
          await ctx.call('cancel_movement', { agent }, 10_000).catch(() => null);
          console.log(`  ${agent}: crossing attempt ${attempt} did not reach 2500`);
          if (run.done) break;
        }
        run.gaveUp.add(agent);
        return { ok: false, why: run.failed ?? 'did not cross the Icky Cave wall' };
      }, 'cross to the orc caves'),
      verify(ctx => rideIslandCup(ctx, { rideMode: p.ride, pool: p.pool !== false && String(p.pool) !== 'false', keepItems: p.keepItems }),
        "the two Rescues to Ko'catan; preserve the ride's receipt"),
    ];
  },
};
