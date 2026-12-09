// RUN AN ASSASSIN MATCH TO A CHOSEN WINNER, AND GIVE EVERY OTHER PARTICIPANT THE UNDERWORLD NODE.
//
// PUBLIC. The second half of the plan `assassin-join` starts (operator, 2026-12-08: "gather everyone
// in Cibilo Creek inn ... walk through the assassin game to intentionally result in a specific
// winner (who doesn't get the node, but everyone else does)"). The game facts are in
// m59-research/reports/underworld.md; the ones this file is built on:
//
//   * THE RING. Combatants are a list shuffled at the start (assgame.kod:1071 RandomizeCombatants).
//     Each may hit only the one after it (PRIMARY, the name engraved on its dagger, bkdagger.kod
//     ShowDesc) or the one before it (SECONDARY) -- assgame.kod:921-942. A victim leaves the list, so
//     the winner's next primary is the victim's old primary: ONE character can walk the whole ring.
//     So only the winner ever swings, at a name read off its own dagger just before each kill.
//   * A WRONG TARGET IS EXPENSIVE. A dagger hit on anyone who is not a legal opponent costs one of
//     five dagger charges and shatters on the fifth, expelling the swinger with no death
//     (bkdagger.kod AssassinHitWrongTarget). The server's line for it is "...the blade seems to
//     weaken as you do so"; this script stops dead on the first one.
//   * A KILL IS FOUR LANDED HITS AT 50% (assgame.kod:19, bkdagger.kod:21), so about eight swings at
//     the one-per-second limit. Hits on a Held, Blinded or Dazzled target are turned into misses.
//   * THE INN IS FINE. The dagger path skips every PvP, safety and no-combat check
//     (player.kod:4015-4023 hands it straight to TryAssassinAttack); the only room that refuses is
//     the Underworld and the Tos arena during a tournament (assgame.kod:546, room.kod:3326-3343).
//   * THE DEATH IS FREE AND KEEPS THE GEAR. AssassinDies leaves a corpse, teleports the body to the
//     Underworld and sets the death cost to 0 (bkdagger.kod:330-356). No item drop, no HP or skill
//     roll on leaving (player.kod:8236-8308). It does NOT clear outlaw or haunted.
//   * THE NODE IS THE KEEPER'S. `passUnderworld` runs `underworldNodeOnDeath` on any arrival in
//     room 1 (tools/autopilot/death.mjs, docs/m59-underworld-node.md): brazier puzzle, bond, out
//     through the rip onto the corpse -- i.e. back into this inn. Node memory skips characters that
//     already have it, and caps attempts at two per character, ever.
//
// WHY ONE GHOST AT A TIME BY DEFAULT (`batch=1`). The keeper's node walk is a SOLO solver: each
// ghost reads the flame mask, walks to a brazier and re-plans when another ghost changed it. Two at
// once mostly converge, but the puzzle opens the node for 60 s per solve (uworld.kod:18,434) and a
// ghost that is at a far brazier when somebody else lights the last one can miss the window --
// which spends one of its two lifetime attempts and sends it out the ordinary way. The 5x5 box
// around the rip holds plenty of bodies; what is missing is a mode where the extra ghosts WAIT in
// the box for one solver, and that is a keeper change, not a script one. Measured solo runs took
// 200-250 s earlier and 5.5 min on the shadow fleet (2026-12-08), and the next kill then waits for the
// last node window to close (`nodeWindowSec`, see below), so batch=1 costs six or seven minutes a
// victim. Raise `batch` only knowing that.
// MEASURED, shadow fleet 2026-12-08, when a bug let three ghosts overlap: Jjjj solved; Eeee, killed
// three minutes in, arrived inside the window and bonded in under a minute; Jjjj, the solver, was then
// blocked short of the node ("central-rip-approach waypoint object_blocked") and missed it; Oooo,
// a minute later, found "central_corpse_node_not_present". One solve did serve a second ghost --
// batching CAN work -- but only for whoever is already standing at the node when it opens.
//
// WHILE A VICTIM WAITS IT STAYS HELD, ON PURPOSE. The lease keeps its keeper from walking it out of
// the inn before its turn. Dying while held is handled by fleetScript itself (release, then wait
// for the keeper's recovery, then retry the step) and recovery -- the Underworld, the node walk --
// stays the keeper's faculty throughout. The wait step returns `dead: true` the moment the body is
// in room 1 so that hand-back is immediate.
//
// STRANGERS. If a player outside this run is in the ring, the winner cannot be the sole survivor
// without killing them, and this script never swings at anyone it did not bring. It walks the ring
// both ways from the winner until it meets one, kills only fleet characters, and reports the match
// as unfinished.
import { walk, walkTo, act, verify, pack, observe, knownCharacters } from '../m59-fleetscript.mjs';
import { errandPosture } from './assassin-join.mjs';

export const INN_ROOM = 153;                       // Cibilo Creek Inn, Cor Noth (corinn.kod)
export const HUDDLE = Object.freeze({ row: 5, col: 6 }); // beside the inn's teleport square (5,5)
export const DAGGER_RE = /^black dagger$/i;
const WRONG_TARGET_RE = /blade seems to weaken/i;  // BlackDagger_hit: a hit on a non-opponent
const SHATTER_RE = /black blade shatters/i;        // BlackDagger_impact: expelled
const SLAIN_RE = /You have slain/i;                // BlackDagger_dies_killer
const DAGGER_SWING_RE = /black dagger/i;
const sleep = ms => new Promise(r => setTimeout(r, ms));
export const UNDERWORLD_ROOM = 1;

/**
 * BACK FROM THE DEAD NEEDS POSITIVE EVIDENCE: a known room that is not the Underworld. `observe`
 * calls a body dead only when the room NAME says Underworld, so a status with no room in it read as
 * alive. Measured on the shadow fleet 2026-12-08: Jjjj's keeper stalled 3-7 s at a time inside its
 * node solve, a status came back without a room, the winner counted the ghost as returned, and two
 * more victims were killed into a puzzle that was already being solved -- one bonded on Jjjj's
 * solve, Jjjj (blocked at the node by that body) and the third missed the 60 s window.
 */
export const isBack = o => Boolean(o?.ok) && o.room != null && Number(o.room) !== UNDERWORLD_ROOM && !o.dead;
/** Milliseconds still to wait, after the last ghost came back, for its node window to have closed. */
export const settleWait = (lastBackAt, windowSec = 65, now = Date.now()) =>
  lastBackAt ? Math.max(0, lastBackAt + windowSec * 1000 - now) : 0;
export const isGhost = o => Boolean(o?.ok) && (o.dead || Number(o.room) === UNDERWORLD_ROOM);

/**
 * Read a black dagger's description. In session it ends with
 *   "There is, very clearly, a name carved into the blade.  It reads, 'NAME'."  (bkdagger.kod)
 * and out of session it shows unreadable runes instead.
 */
export function parseDaggerTarget(text) {
  const s = String(text ?? '');
  const m = /It reads,\s*'([^']+)'/.exec(s) ?? /It reads,\s*"([^"]+)"/.exec(s) ?? /It reads,\s*([^.\n]+)/.exec(s);
  if (m) return { inSession: true, target: m[1].trim() };
  if (/runes carved in the blade/i.test(s)) return { inSession: false, target: null };
  return { inSession: null, target: null };
}

/**
 * THE KILL ORDER, PURE. `targets` maps each ready agent to the character name on its dagger
 * (its primary opponent). Returns the agents for the winner to kill, in order:
 *   forward  -- the winner's primary, then that one's primary, ...
 *   backward -- whoever has the winner as primary (its secondary), then theirs, ...
 * stopping each way at a name that is not a ready fleet agent. `closed` means the whole ring is
 * this run's: killing forward ends the match with the winner as sole survivor.
 */
export function planKills({ winner, targets, charOf, agentOf }) {
  const me = String(charOf(winner) ?? '').toLowerCase();
  const nameOf = a => String(charOf(a) ?? '').toLowerCase();
  const forward = [], seen = new Set([winner]);
  let cur = targets.get(winner), blockedForward = null, closed = false;
  while (cur != null) {
    if (String(cur).toLowerCase() === me) { closed = true; break; }
    const a = agentOf(cur);
    if (!a || !targets.has(a) || seen.has(a)) { blockedForward = cur; break; }
    forward.push(a); seen.add(a); cur = targets.get(a);
  }
  const backward = [];
  let blockedBackward = null;
  if (!closed) {
    let want = me;
    for (;;) {
      const prev = [...targets.entries()].find(([a, t]) => !seen.has(a) && String(t).toLowerCase() === want);
      if (!prev) { blockedBackward = want === me ? '(nobody here holds the winner\'s name)' : `whoever holds ${want}`; break; }
      backward.push(prev[0]); seen.add(prev[0]); want = nameOf(prev[0]);
    }
  }
  const outside = [...targets.keys()].filter(a => !seen.has(a));
  return { forward, backward, closed, blockedForward, blockedBackward, outside,
           order: [...forward.map(a => ({ agent: a, via: 'primary' })), ...backward.map(a => ({ agent: a, via: 'secondary' }))] };
}

// One coordinator per invocation. fleetlib hands every agent's `steps` the same `agents` array.
const RUNS = new WeakMap();
function runFor(p) {
  let r = RUNS.get(p.agents);
  if (!r) RUNS.set(p.agents, r = { targets: new Map(), ready: new Set(), failed: new Map(),
    killed: new Set(), ghosts: new Set(), done: false, why: null });
  return r;
}

async function daggerOf(agent) {
  const items = await pack(agent).catch(() => []);
  return items.find(it => DAGGER_RE.test(String(it?.name ?? ''))) ?? null;
}

async function readTarget(call, agent) {
  const d = await daggerOf(agent);
  if (!d) return { held: false };
  const r = await call('look_at', { agent, target: d.id }, 30_000).catch(e => ({ error: e.message }));
  return { held: true, id: d.id, ...parseDaggerTarget(r?.description), raw: r?.description ?? r?.error ?? null };
}

function namesFor(fleet) {
  const known = knownCharacters(fleet);           // lowercased character or agent -> agent
  const charOf = agent => {
    for (const [k, a] of known) if (a === agent && k !== agent.toLowerCase()) return k;
    return agent;
  };
  const agentOf = name => known.get(String(name ?? '').toLowerCase()) ?? null;
  return { charOf, agentOf };
}

export const script = {
  name: 'assassin-node-run',
  describe: 'Gather Assassin-match participants in the Cibilo Creek Inn; the chosen winner kills the rest one by one with its black dagger, and each victim\'s keeper takes the Underworld node on the free death.',
  partialStart: { min: 2 },
  // A victim's death is a node walk (5.5 min measured solo) plus the exit, not the 5-min ordinary exit.
  reviveMs: 12 * 60_000,
  recipe: {
    effect: 'Ends the current Assassin match with `winner` as sole survivor (when every combatant is ' +
            'in this run), and gives every other participant a free death -- which their keepers use ' +
            'to take the Underworld node. Victims come back out onto their corpses, in this inn.',
    run: 'assassin-node-run agents=<all participants, winner included> winner=<agent> [batch=1] [dry=true]',
    needs: ['a match IN SESSION with these characters as combatants (assassin-join, then the start)',
            'every participant logged in and present: a body that logs off with a dagger gem out is ' +
              'expelled (bkdagger.kod UserLogoff), and the winner\'s target must be in the room',
            'keeper policy underworld_node on (the default) for the victims'],
    cost: { money: 'none', time: '~6-7 min per victim at batch=1 (the node walk, then a 65 s settle), plus the walk to Cor Noth',
            risk: 'the road to Cor Noth; nothing in the inn. A miss-click on a non-opponent costs dagger ' +
                  'charges, so the script swings only at the name on the dagger' },
    notes: ['dry=true reads every dagger and prints the kill order without moving anyone',
            'strangers in the ring stop the walk in that direction; the match then stays open',
            'source: m59-research/reports/underworld.md; docs/m59-underworld-node.md'],
  },
  provenance: {
    pinned: '4cec2735', verified: '2026-12-08',
    touches: ['tools/m59-fleetscript.mjs', 'tools/m59-underworld-node-death.mjs',
              'tools/m59-underworld-node.mjs', 'tools/autopilot/death.mjs'],
    refuseOnDrift: false,
  },
  params: {
    agents: { type: 'agents', required: true, describe: 'every participant, the winner included' },
    winner: { type: 'string', required: true, describe: 'the agent that survives (and does not get the node)' },
    batch: { type: 'number', default: 1, describe: 'victims allowed in the Underworld at once (see the header before raising)' },
    ghostWaitMin: { type: 'number', default: 8, describe: 'longest wait for a ghost to come back before the next kill' },
    nodeWindowSec: { type: 'number', default: 65, describe: 'after a ghost is back, wait this long for its node window (60 s) to close before the next kill' },
    killBudgetSec: { type: 'number', default: 120, describe: 'give up on one victim after this long swinging' },
    gatherMin: { type: 'number', default: 20, describe: 'how long the winner waits for everyone to arrive and read their dagger' },
    maxWaitMin: { type: 'number', default: 360, describe: 'how long a victim waits for its turn' },
    minHealth: { type: 'number', default: 0.8, describe: 'fraction of health required to set out' },
    dry: { type: 'string', default: 'false', describe: 'true: read daggers, print the plan, move nothing' },
  },

  async resolveAgents(p) {
    const agents = Array.isArray(p.agents) ? p.agents : String(p.agents).split(',').filter(Boolean);
    if (!agents.includes(p.winner)) throw Error(`winner ${p.winner} must be one of agents`);
    if (String(p.dry) !== 'true') return { agents };
    const { call } = await import('../m59-fleetscript.mjs');
    const { fleetName } = await import('../m59-fleetpath.mjs');
    const { charOf, agentOf } = namesFor(fleetName());
    const targets = new Map();
    for (const a of agents) {
      const t = await readTarget(call, a).catch(e => ({ error: e.message }));
      console.log(`  ${a.padEnd(10)} ${String(charOf(a)).padEnd(16)} ` +
        (!t.held ? 'NO BLACK DAGGER' : t.inSession === false ? 'dagger shows runes: match not in session'
          : t.target ? `-> ${t.target}${agentOf(t.target) ? '' : '  (NOT IN THIS FLEET)'}` : `unreadable: ${t.raw ?? t.error}`));
      if (t.target) targets.set(a, t.target);
    }
    const plan = planKills({ winner: p.winner, targets, charOf, agentOf });
    console.log(`  kill order: ${plan.order.map(o => `${o.agent}(${o.via})`).join(', ') || 'nobody'}`);
    console.log(plan.closed ? '  the ring is all ours: the match ends with the winner standing'
      : `  ring NOT closed: forward stops at ${plan.blockedForward ?? '-'}, backward at ${plan.blockedBackward ?? '-'}; the match stays open`);
    if (plan.outside.length) console.log(`  not reachable from the winner: ${plan.outside.join(', ')}`);
    console.log('  (dry: nothing was claimed or moved)');
    return { agents: [], skipped: [{ agent: agents.join(','), why: 'dry run: nothing was claimed or moved' }] };
  },

  async steps(p) {
    const run = runFor(p), me = p.agent, isWinner = me === p.winner;
    // Confinement lifted, town trips off, home pointed at the inn for the run; put back at the end.
    const posture = errandPosture({ room: INN_ROOM, label: 'assassin-node-run' });
    const gather = [
      posture.set,
      walk(INN_ROOM, { why: 'the Cibilo Creek Inn, where the match is walked through' }),
      walkTo(HUDDLE.col, HUDDLE.row, { within: 1, room: INN_ROOM, why: 'within dagger reach of the winner' }),
      act('rest', { stand: true }),
      // READ MY BLADE. The name on it is my primary opponent; the winner builds the kill order
      // from everyone's.
      verify(async ({ call, agent }) => {
        const t = await readTarget(call, agent);
        const fail = why => { run.failed.set(agent, why); return { ok: false, why }; };
        if (!t.held) return fail('no black dagger: not a combatant (never joined, quit, or expelled)');
        if (t.inSession === false) return fail('the dagger shows runes: the match is not in session yet');
        if (!t.target) return fail(`could not read the name on the dagger: ${String(t.raw).slice(0, 160)}`);
        run.targets.set(agent, t.target); run.ready.add(agent);
        return { ok: true, primary: t.target };
      }, 'could not read this character\'s black dagger'),
    ];

    if (!isWinner) return [...gather,
      // WAIT FOR THE BLADE. Held, so the keeper does not walk off before its turn. On death the
      // step reports `dead`, fleetScript hands the body to the keeper (Underworld, node, out onto the
      // corpse), and then retries this step -- which then passes at once.
      verify(async ({ agent, observe: look }) => {
        const until = Date.now() + Number(p.maxWaitMin) * 60_000;
        while (Date.now() < until) {
          if (!p.agents.includes(p.winner) || run.failed.has(p.winner))
            return { ok: false, why: `the winner ${p.winner} is not running (${run.failed.get(p.winner) ?? 'left out'})` };
          const o = await look(agent).catch(() => null);
          if (isGhost(o)) {
            run.ghosts.add(agent); run.killed.add(agent);
            return { ok: false, dead: true, why: 'assassinated: free death, the keeper takes the Underworld node' };
          }
          if (run.killed.has(agent) && isBack(o)) return { ok: true, assassinated: true };
          if (run.done) return { ok: false, why: `the winner finished without reaching this character: ${run.why ?? '?'}` };
          await sleep(1500);
        }
        return { ok: false, why: `not assassinated within ${p.maxWaitMin} min` };
      }, 'waiting to be assassinated'),
      posture.restore];

    return [...gather,
      verify(async ({ call, agent, fleet }) => {
        const log = (...a) => console.log(`[assassin-node-run] ${agent}:`, ...a);
        const finish = (ok, why, extra = {}) => { run.done = true; run.why = why;
          return { ok, why, killed: [...run.killed], ...extra }; };
        const { charOf, agentOf } = namesFor(fleet);

        // 1. EVERYONE READ, OR GIVEN UP ON.
        const others = () => p.agents.filter(a => a !== agent);
        const gatherUntil = Date.now() + Number(p.gatherMin) * 60_000;
        while (Date.now() < gatherUntil && others().some(a => !run.ready.has(a) && !run.failed.has(a))) await sleep(3000);
        const missing = others().filter(a => !run.ready.has(a));
        if (missing.length) log(`not in the plan: ${missing.map(a => `${a} (${run.failed.get(a) ?? 'never arrived'})`).join(', ')}`);

        // 2. THE ORDER.
        const plan = planKills({ winner: agent, targets: run.targets, charOf, agentOf });
        log(`kill order: ${plan.order.map(o => `${o.agent}(${o.via})`).join(', ') || 'nobody'}; ` +
            (plan.closed ? 'ring closed' : `ring open (forward stops at ${plan.blockedForward}, backward at ${plan.blockedBackward})`));
        if (!plan.order.length) return finish(false, 'nobody this script may kill is next to the winner in the ring');

        // 3. WIELD THE BLADE. It can be wielded only in session (bkdagger.kod ReqUse).
        const mine = await daggerOf(agent);
        if (!mine) return finish(false, 'the winner has no black dagger');
        await call('act', { agent, verb: 'use', target: mine.id }, 30_000).catch(e => log('wield:', e.message));

        // 4. ONE VICTIM AT A TIME (or `batch`).
        for (const { agent: victim, via } of plan.order) {
          const ghostUntil = Date.now() + Number(p.ghostWaitMin) * 60_000;
          for (;;) {
            for (const g of [...run.ghosts]) {
              const o = await observe(g).catch(() => null);
              if (isBack(o)) { run.ghosts.delete(g); run.lastBackAt = Date.now(); }
            }
            if (run.ghosts.size < Math.max(1, Number(p.batch))) break;
            if (Date.now() > ghostUntil) { log(`ghosts still out after ${p.ghostWaitMin} min: ${[...run.ghosts].join(', ')} -- going on`); break; }
            await sleep(5000);
          }
          // LET THE LAST NODE WINDOW CLOSE. A solve opens the node for 60 s (uworld.kod DELETE_PORTAL_DELAY)
          // and refuses a re-solve until it closes, and a ghost that bonds is back out well inside it. A
          // victim killed then arrives to a node already open, does not solve, and loses the race to its
          // disappearance: Cccc, shadow fleet 2026-12-08, killed 43 s into Jjjj's window, "central corpse
          // node not present" 31 s later -- its last lifetime attempt.
          const settle = settleWait(run.lastBackAt, Number(p.nodeWindowSec));
          if (settle > 0) { log(`waiting ${Math.ceil(settle / 1000)}s for the last node window to close`); await sleep(settle); }
          // LEGALITY, READ FRESH. Forward: my dagger names the victim. Backward: the victim's names me.
          const want = String(charOf(victim)).toLowerCase(), meName = String(charOf(agent)).toLowerCase();
          const legal = via === 'primary'
            ? String((await readTarget(call, agent)).target ?? '').toLowerCase() === want
            : String((await readTarget(call, victim)).target ?? '').toLowerCase() === meName;
          if (!legal) return finish(false, `${victim} is no longer a legal ${via} target -- the ring changed under us; stopped before swinging`);

          // WITHIN REACH: every swing is refused silently when out of range.
          const view = await call('look', { agent }, 30_000).catch(() => null);
          const body = (view?.objects ?? []).find(o => String(o.name ?? '').toLowerCase() === want);
          if (!body) { log(`${victim} is not in the room; skipping`); continue; }
          const you = view?.you;
          if (you && (Math.abs(you.row - body.row) > 1 || Math.abs(you.col - body.col) > 1))
            await call('walk_to', { agent, col: body.col, row: body.row, arrive_within: 1 }, 60_000).catch(() => {});

          log(`assassinating ${victim} (${via})`);
          const swingFrom = Date.now(), swingUntil = swingFrom + Number(p.killBudgetSec) * 1000;
          let dead = false, sawDagger = false;
          while (!dead && Date.now() < swingUntil) {
            const r = await call('attack', { agent, target: body.id ?? charOf(victim), swings: 4 }, 60_000)
              .catch(e => ({ error: e.message }));
            const lines = (r?.messages ?? r?.swings?.flatMap(s => s.messages ?? []) ?? []).map(String);
            if (lines.some(l => WRONG_TARGET_RE.test(l) || SHATTER_RE.test(l)))
              return finish(false, `a swing landed on a non-opponent ("${lines.find(l => WRONG_TARGET_RE.test(l) || SHATTER_RE.test(l))}") -- stopped`);
            if (lines.some(l => DAGGER_SWING_RE.test(l))) sawDagger = true;
            if (lines.some(l => SLAIN_RE.test(l))) dead = true;
            const o = await observe(victim).catch(() => null);
            if (isGhost(o)) dead = true;
            if (!dead && !sawDagger && Date.now() - swingFrom > 15_000)
              return finish(false, `no black-dagger swing was reported in 15 s (${r?.error ?? (lines.slice(0, 2).join(' | ') || 'silence')}) -- is it wielded, and in reach?`);
          }
          if (!dead) { log(`${victim} survived ${p.killBudgetSec}s of swings; moving on`); continue; }
          run.killed.add(victim); run.ghosts.add(victim);
          log(`${victim} assassinated`);
        }

        // 5. DID THE MATCH END? The winner's dagger is deleted when it does (assgame.kod CheckForWinner -> ResetGame).
        await sleep(3000);
        const still = await daggerOf(agent);
        const won = !still;
        return finish(true, won ? `the match is over and ${agent} won` : 'the match is still open (strangers, or a victim survived)',
                      { won, closed: plan.closed, outside: plan.outside });
      }, 'the walk-through did not finish'),
      posture.restore,
      // The winner re-arms with its real weapon once the dagger is gone: the keeper's arming pass does it.
    ];
  },
};
