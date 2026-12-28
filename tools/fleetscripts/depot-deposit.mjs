// PUT A BODY'S SURPLUS IN THE DEPOT: everything above its floors, nothing below them.
//
// Operator, 2026-12-28: "have everyone farming reagents for each other that they drop off at that
// guild hall". A farmer keeps what it casts with (its floor) and puts the rest in: the pack is read at
// the start of the run and each line deposits `have - keep` as ONE counted put (m59-hall-depot.mjs
// surplusDeposit -> "item:amount", m59-hall-deposit.mjs). A body with nothing above its floors walks
// nowhere.
//
//   node tools/m59-fleet-repl.mjs  ->  dry depot-deposit agents=t9 surplus=elderberry:40,herb:40,mushroom:20
//
// A FLOOR IS MEASURED THE WAY THE PUT MATCHES: a deposit entry is a case-insensitive SUBSTRING, so
// "mushroom" is every kind of mushroom, and its floor is counted over all of them. Name the exact item
// ("purple mushroom") to keep the others out of it.
//
// WHICH HALL: `hall=` when named, else substrate/hall-depot.json (m59-hall-depot.mjs), else 714.
// The put is the shared one (m59-hall-access.mjs depositWithRecovery): a passage refusal is retried
// once and the pack says what LEFT.
import { walk, verify, onlyWhen } from '../m59-fleetscript.mjs';
import { depositWithRecovery, defaultHall } from '../m59-hall-access.mjs';
import { parseStockTargets, surplusDeposit } from '../m59-hall-depot.mjs';

export const script = {
  name: 'depot-deposit',
  describe: 'Walk to the depot hall and put in everything above the agent\'s reagent floors, then go back.',
  recipe: {
    effect: 'Each agent comes back holding its floor of every listed item; the rest is in the depot chests.',
    run: 'depot-deposit agents=<one or more> surplus=<item:keep,...> [hall=704] [home=<room>]',
    needs: ['guild rank SIR or better in the hall owner\'s guild or one of ITS allies — the door refuses in silence',
            'a hall password recorded for that hall (node tools/m59-hallsecret.mjs show)'],
    cost: { time: 'road to the hall and back, 1-3 min inside', risk: 'the road; safe-spot legs apply' },
  },
  params: {
    agents: { type: 'agents', required: true, describe: 'who to empty' },
    surplus: { type: 'string', required: true, describe: 'floors: item:keep,... or JSON [{item, keep}]' },
    hall: { type: 'number', default: 0, describe: 'the hall room; 0 = the depot (substrate/hall-depot.json), else 714' },
    home: { type: 'number', default: 0, describe: 'where to go afterwards; 0 = where the body started' },
    minHealth: { type: 'number', default: 0.8 },
  },

  async steps(p, state = {}) {
    const agent = p.agent;
    const floors = parseStockTargets(p.surplus);
    const hall = Number(p.hall) || defaultHall();
    const home = Number(p.home) || Number(state?.startRoom) || null;
    const mine = () => ((state.depotDeposit ??= {})[agent] ??= { puts: null });
    return [
      verify(async ({ call }) => {
        const inv = await call('inventory', { agent }, 60_000).catch(e => ({ error: e?.message ?? String(e) }));
        if (!Array.isArray(inv?.items)) return { ok: false, why: `the pack could not be read: ${inv?.error ?? 'no items'}` };
        const puts = surplusDeposit(inv.items, floors);
        mine().puts = puts;
        console.log(`  ${agent}: ${puts.length ? `surplus ${puts.map(x => `${x.amount} ${x.item} (${x.have} over ${x.keep})`).join(', ')}`
                                              : 'nothing above its floors — nothing to deposit'}`);
        return true;
      }, 'read the pack: what is above each floor'),
      ...onlyWhen(() => (mine().puts ?? []).length > 0, [
        walk(hall, { why: 'the depot hall' }),
        verify(async ({ call }) => {
          const deposit = mine().puts.map(x => ({ item: x.item, amount: x.amount }));
          const r = await depositWithRecovery(call, agent, deposit);
          mine().result = r;
          console.log(`  ${agent}: depot ${hall} took ${r.left ?? '?'} of ${mine().puts.reduce((n, x) => n + x.amount, 0)} in ${r.attempts} attempt(s)` +
                      (r.why ? `  ${r.ok ? 'NOTE' : 'REFUSED'}: ${r.why}` : ''));
          return r.ok ? { ok: true } : { ok: false, why: `depot deposit: ${r.why}` };
        }, 'put the surplus in, read back off the pack'),
      ]),
      ...(home && home !== hall
        ? onlyWhen(() => (mine().puts ?? []).length > 0, [{ ...walk(home, { why: 'back to work' }), always: true }]) : []),
    ];
  },
};
