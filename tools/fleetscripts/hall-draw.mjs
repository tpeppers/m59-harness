// DRAW FROM THE GUILD CHESTS AND BRING IT BACK: the quartermaster's run before a raid.
//
// PUBLIC. On 2026-09-25 the ghost raid's prod roster carried 16 orc teeth, 51 elderberry and 50
// herbs between twenty-two characters — enough to dedicate five hammers — while the hall's
// chests held 162 teeth, 253 elderberry, 181 herbs and 75,000 shillings. Nothing in the fleet
// could take them OUT for an errand: the keeper's own `withdrawFromStockpile` travels on its
// own, reads only its own wants, and counts only elderberry and herbs. `hall_withdraw` (broker
// tool, keeper op, `Autopilot.hallWithdraw`) is the errand-shaped half, and this is its errand.
//
// THE SHAPE: ride the chalice from the stage room if its holder is standing there (it lands in
// 714), otherwise walk; take exactly the amount of each want; walk home. The raid's own reagent step
// then spreads what came back, and its money pool hands the shillings to the armorers — so
// nothing downstream needs to know this run happened.
//
//   node tools/m59-fleet-repl.mjs  ->  run hall-draw agents=t3 holder=hk1
//
// EXACT AMOUNTS, not whole stacks: asking for 40 teeth takes 40 out of a 162-stack, because the
// container get carries a count (de163e8). This header used to say the opposite, and an operator
// was told a 917-shilling top-up would mean walking the whole 75,000 treasury down a road.
// Shillings weigh nothing; teeth and elderberry weigh 3 each, herbs 2 (bulk 4), so the default
// wants come to roughly 1,550 weight and 1,900 bulk — inside one pack, not inside a full one.
import { walk, verify } from '../m59-fleetscript.mjs';
import { chaliceRide } from './ghost-outfit.mjs';
import { withdrawWithRecovery, defaultHall } from '../m59-hall-access.mjs';

// WHICH HALL: `hall=` when the run names one, else the local depot order (substrate/hall-depot.json,
// m59-hall-depot.mjs; operator 2026-12-28: The Wryn's Keep, 704), else 714 as it always was.
const hallOf = p => Number(p.hall) || defaultHall();
const DEFAULT_WANTS = JSON.stringify([
  { item: 'shilling', amount: 60000 },
  { item: 'orc tooth', amount: 40 },
  { item: 'elderberry', amount: 100 },
  { item: 'herb', amount: 120 },
]);

export const script = {
  name: 'hall-draw',
  describe: 'Ride (or walk) to the guild hall, take named items out of the chests, walk home.',
  recipe: {
    effect: 'The agent comes home carrying what the chests gave, and says exactly what that was.',
    run: 'hall-draw agents=<one> holder=<chalice holder> home=2 [hall=704]',
    needs: ['guild rank SIR or better — the hall door refuses in silence',
            'a keeper that has the hall_withdraw op (deployed with it, and restarted since)'],
    cost: { time: 'ride ~30 s or road 5-10 min, hall 1-3 min, road home 5-10 min',
            risk: 'the road home crosses Ukgoth; safe-spot legs apply' },
  },
  params: {
    agents: { type: 'agents', required: true, describe: 'the quartermaster (one)' },
    holder: { type: 'string', default: '', describe: 'who carries the Chalice of the Rain, standing with the agent' },
    hall: { type: 'number', default: 0, describe: 'the hall room; 0 = the depot (substrate/hall-depot.json), else 714' },
    home: { type: 'number', default: 2, describe: 'where to bring it' },
    wants: { type: 'string', default: DEFAULT_WANTS, describe: 'JSON [{item, amount}]' },
    minHealth: { type: 'number', default: 0.8 },
  },

  async steps(p, agentArg) {
    const agent = p.agent ?? agentArg;
    const wants = JSON.parse(String(p.wants || DEFAULT_WANTS));
    const out = {};
    const HALL = hallOf(p);
    return [
      verify(async () => {
        if (!p.holder) { out.ride = 'no holder named: walking'; return true; }
        const r = await chaliceRide(agent, String(p.holder), { hall: HALL });
        out.ride = r.ok ? `chalice (cup refilled: ${r.cupBack})` : `walking (${r.why})`;
        console.log(`  ${agent} ${out.ride}`);
        return true;
      }, 'the chalice ride, if the cup is here'),
      walk(HALL, { why: 'the chests are in the hall; a no-op if the chalice already landed us' }),
      // THE SHARED DRAW (m59-hall-access.mjs): a passage refusal — a walk-in stopping short of a door
      // trigger, the 2026-10-05 failure — is retried once; the pack, not the reply, says what arrived.
      verify(async ({ call }) => {
        const r = await withdrawWithRecovery(call, agent, wants);
        out.took = r.arrived; out.short = r.short ?? {};
        console.log(`  ${agent} HALL arrived ${JSON.stringify(out.took)} in ${r.attempts} attempt(s)` +
                    (Object.keys(out.short).length ? `  SHORT ${JSON.stringify(out.short)}` : '') +
                    (r.why ? `  ${r.ok ? 'NOTE' : 'REFUSED'}: ${r.why}` : ''));
        if (!r.ok) throw new Error(`hall_withdraw: ${r.why}`);
        return true;
      }, 'taking the wants out of the chests, read back off the pack'),
      // ALWAYS: a refused draw (a guild door that would not open, 2026-11-13) used to end the run where it stood, and
      // Bunsen waited in the Barloque vaultman's office for 16 minutes with nothing driving him home.
      // HOME IS THE HALL: stay by the chests. A walk to the room the body is already in is routed to the hall's
      // arrival square, which crosses the chest-room door OUTWARD by a press -- door 3 answers only to the
      // password -- so Gonzo (2026-11-13) was left standing on its trigger and two draws behind him failed.
      ...(Number(p.home) === HALL ? [] : [{ ...walk(Number(p.home), { why: 'bring it to the raid' }), always: true }]),
    ];
  },
};
