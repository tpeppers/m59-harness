// TOP A BODY UP FROM THE DEPOT: draw only what brings it to its targets, then go back.
//
// Operator, 2026-12-28: The Wryn's Keep (704) is the fleet's reagent depot -- "keep our people stocked
// for the spells they're actively building". A driller practising Mend wants N of each reagent on
// hand, not a fixed withdrawal: the pack is read at the start of the run, and only `keep - have` of
// each target is asked for (m59-hall-depot.mjs stockWants). A body that already holds its targets
// walks nowhere.
//
//   node tools/m59-fleet-repl.mjs  ->  dry depot-stock agents=t3 stock=elderberry:100,herb:120
//                                      run depot-stock agents=t3 stock='[{"item":"entroot berry","keep":40}]'
//
// WHICH HALL: `hall=` when named, else substrate/hall-depot.json (m59-hall-depot.mjs), else 714.
// The draw is the shared one (m59-hall-access.mjs withdrawWithRecovery): a passage refusal is retried
// once, and the PACK, not the keeper's reply, says what arrived. Home is the room the body stood in
// when the run began (liveStart), unless `home=` names another; it is walked even after a refused draw.
import { walk, verify, onlyWhen } from '../m59-fleetscript.mjs';
import { withdrawWithRecovery, defaultHall } from '../m59-hall-access.mjs';
import { parseStockTargets, stockWants } from '../m59-hall-depot.mjs';

export const script = {
  name: 'depot-stock',
  describe: 'Walk to the depot hall and draw only what brings the agent up to its reagent targets, then go back.',
  recipe: {
    effect: 'Each agent comes back holding at least `keep` of every target the depot had enough of, and says what was short.',
    run: 'depot-stock agents=<one or more> stock=<item:keep,...> [hall=704] [home=<room>]',
    needs: ['guild rank SIR or better in the hall owner\'s guild or one of ITS allies — the door refuses in silence',
            'a hall password recorded for that hall (node tools/m59-hallsecret.mjs show)',
            'a keeper that has the hall_withdraw op'],
    cost: { time: 'road to the hall and back, 1-3 min inside', risk: 'the road; safe-spot legs apply' },
  },
  params: {
    agents: { type: 'agents', required: true, describe: 'who to top up' },
    stock: { type: 'string', required: true, describe: 'targets: item:keep,... or JSON [{item, keep}]' },
    hall: { type: 'number', default: 0, describe: 'the hall room; 0 = the depot (substrate/hall-depot.json), else 714' },
    home: { type: 'number', default: 0, describe: 'where to go afterwards; 0 = where the body started' },
    minHealth: { type: 'number', default: 0.8 },
  },

  async steps(p, state = {}) {
    const agent = p.agent;
    const targets = parseStockTargets(p.stock);
    const hall = Number(p.hall) || defaultHall();
    const home = Number(p.home) || Number(state?.startRoom) || null;
    const mine = () => ((state.depotStock ??= {})[agent] ??= { wants: null });
    return [
      verify(async ({ call }) => {
        const inv = await call('inventory', { agent }, 60_000).catch(e => ({ error: e?.message ?? String(e) }));
        if (!Array.isArray(inv?.items)) return { ok: false, why: `the pack could not be read: ${inv?.error ?? 'no items'}` };
        const wants = stockWants(inv.items, targets);
        mine().wants = wants;
        console.log(`  ${agent}: ${wants.length ? `wants ${wants.map(w => `${w.amount} ${w.item} (${w.have}/${w.keep})`).join(', ')}`
                                               : 'already holds every target — nothing to draw'}`);
        return true;
      }, 'read the pack: what is short of each target'),
      ...onlyWhen(() => (mine().wants ?? []).length > 0, [
        walk(hall, { why: 'the depot hall' }),
        verify(async ({ call }) => {
          const wants = mine().wants.map(w => ({ item: w.item, amount: w.amount }));
          const r = await withdrawWithRecovery(call, agent, wants);
          mine().result = r;
          const short = Object.fromEntries(wants.map(w => [w.item, w.amount - (r.arrived?.[w.item] ?? 0)]).filter(([, n]) => n > 0));
          console.log(`  ${agent}: depot ${hall} arrived ${JSON.stringify(r.arrived)} in ${r.attempts} attempt(s)` +
                      (Object.keys(short).length ? `  SHORT ${JSON.stringify(short)}` : '') + (r.why ? `  ${r.ok ? 'NOTE' : 'REFUSED'}: ${r.why}` : ''));
          return r.ok ? { ok: true } : { ok: false, why: `depot draw: ${r.why}` };
        }, 'draw the shortfall, read back off the pack'),
      ]),
      // HOME AFTER A REFUSAL TOO (the hall-draw lesson, 2026-11-13: a refused draw left Bunsen standing in a
      // vaultman's office for 16 minutes). Not when home IS the hall, and not when nothing walked.
      ...(home && home !== hall
        ? onlyWhen(() => (mine().wants ?? []).length > 0, [{ ...walk(home, { why: 'back to work' }), always: true }]) : []),
    ];
  },
};
