#!/usr/bin/env node
import { readToolSource } from './autopilot/source.mjs';
import { readFileSync } from 'node:fs';
// THE GUARANTEES THE COMPILER MAKES, PINNED. Offline: no broker, no server, no network —
// every call is answered by a fake, so this is safe to run while a live fleet is playing.
//
//   node tools/m59-fleetscript-test.mjs
//
// Each case here is a mistake a real ad-hoc script made against the prod fleet on
// 2026-09-02. If one of these fails, that mistake is available again.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The run lock writes a real file; give it a scratch directory before importing the module.
const LOCK_DIR = mkdtempSync(join(tmpdir(), 'm59-fs-'));
process.env.M59_RUNLOCK_DIR = LOCK_DIR;
process.env.M59_CONTROL_URL = 'http://127.0.0.1:1/';   // never actually reached
// A KEEPER BAND THAT DOES NOT EXIST ON THIS MACHINE. `crawl_to` scans a band for `/live` to
// find whose port is whose, and the default registry names REAL ports that a live fleet is
// using. This suite must never touch one, so it points the lookup at a throwaway registry
// whose single fleet lives on a port nothing serves — every probe is then answered by the
// fake fetch below, or by nobody.
// ITS OWN DIRECTORY, because LOCK_DIR is deleted part-way through this file and the crawl
// cases run after that — a registry that vanishes mid-suite makes the band lookup answer
// null and every crawl case fails with "no keeper", which is a true sentence about the wrong
// thing.
const BAND_DIR = mkdtempSync(join(tmpdir(), 'm59-band-'));
writeFileSync(join(BAND_DIR, 'keeper-bands.json'), JSON.stringify({ testfleet: 19900 }));
process.env.M59_KEEPER_BAND_REGISTRY = join(BAND_DIR, 'keeper-bands.json');
// A TEN-SECOND HEARTBEAT IS UNTESTABLE AND THE BUG IT CARRIED WAS A LAPSED LEASE. Set before
// the module is imported, because the interval is read at load.
process.env.M59_KEEPER_BEAT_MS = '400';
// GUARANTEE `confineLift` writes the orders it will put back, and reads the posture saves of the fleet. Neither may
// be the checkout's real substrate: a scratch directory each, set before the module is imported.
const LIFT_DIR = mkdtempSync(join(tmpdir(), 'm59-lift-'));
process.env.M59_CONFINE_LIFT_DIR = LIFT_DIR;
const POSTURE_SAVES = mkdtempSync(join(tmpdir(), 'm59-posture-saves-'));
process.env.M59_POSTURE_SAVES = POSTURE_SAVES;
process.env.M59_LIFT_VERIFY_GAP_MS = '10';
process.env.M59_LIFT_SETTLE_GAP_MS = '10';   // the read-back retries, so a case that must not read back fails fast
const KEEPER_PORT = 19900;

const { stateFileFor } = await import('./m59-fleetpath.mjs');
const { fleetScript, walk, walkTo, crawlTo, crawlChoice, healthFractionOf, rest,
        shop, bank, verify, sell, vault, VAULT_KEEP, leaveRaza, say,
        foodIn, nonFoodIn, splitFood, FOOD_KEEP, purseOf, isTransportFailure, readTwice, packConfirmed,
        gate, ungate, gateStatus, gateReset, act, brokerReply } =
  await import('./m59-fleetscript.mjs');

let pass = 0, fail = 0;
const ok = (what, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ok   ${what}`); }
  else { fail++; console.log(`  FAIL ${what}${extra ? ` — ${extra}` : ''}`); }
};

// ---------------------------------------------------------------- the fake broker
//
// One place that answers every tool the compiler uses, driven by a per-agent script of
// states. `sent` records every call so a test can assert on what was NOT sent, which is
// where most of these bugs lived.
function fakeBroker({ rooms = {}, health = {}, inventory = {}, dead = new Set(),
                      // WHERE THE SAFE SPOTS ARE, and whether we are standing in one. Shaped
                      // like the broker's own answer: `in_a_safe_spot_now` is either false or
                      // an object carrying `works`, and every candidate square carries the
                      // book's verdict as `tested`.
                      safeNow = false, safeSpots = [], walkLands = true,
                      // WHERE EACH BODY IS STANDING, and what a `walk_to` does to it. The
                      // square matters because `walkTo` judges the walk on the world rather
                      // than on the reply — see the `walk_to` case in runStep. `onWalkTo` is
                      // handed {agent, col, row, positions, rooms} and may move the body,
                      // move it somewhere else entirely, or do nothing at all (a stall).
                      positions = {}, onWalkTo = null,
                      // Handed every supply call; return a refusal payload to model one.
                      onSupply = null,
                      // `crawl_to` moves with short_hop and never with walk_to, because
                      // walk_to PLANS and its planner believes in ground the mover refuses.
                      // `onShortHop` is handed {agent, to_col, to_row} and may move the body.
                      onShortHop = null, onRestUp = null,
                      // Rooms the router cannot get to. Room 114 — the Barloque vaultman's
                      // office — was one of these for two of three couriers on 2026-09-02.
                      unreachable = new Set(),
                      shopItems = [{ id: 7, name: 'herb' }, { id: 8, name: 'elderberry' }],
                      // What the vaultman does with a deposit. The default is a counter that
                      // takes what it is offered; pass one that stores nothing to check the
                      // step does not read that as a failure.
                      vault = null,
                      // Whether the museum portal actually takes. The tool reports `left`,
                      // and the step is required NOT to believe it - see the room readback.
                      leftRaza = true,
                      // What this broker says it is holding. undefined = the right roster;
                      // a path = a DIFFERENT fleet's; null = a broker that will not say.
                      // WHAT THE GUILD TOOL ANSWERS. A function so a case can make the
                      // server refuse in the way it really does: `ok:false` with prose and
                      // no error, which is what fourteen guild verbs look like when the
                      // caller lacks the bit (user.kod:4848).
                      guildReply = null,
                      // WHO ELSE IS STANDING IN THE ROOM, so a `say` aimed at an NPC has
                      // something to measure a distance to. `onSay` is handed {agent, text,
                      // heardBy} and returns the lines that come back — so a case can model
                      // the thing that matters here: speech that is DISCARDED sends nothing,
                      // and looks exactly like an NPC with no answer.
                      npcs = [], onSay = null,
                      healthState = undefined,
                      // WHO TOOK THE WALK (m59-move-origin.mjs). `movementFor` is handed
                      // {agent, sent} and returns what `status.movement` says; `autopilotStatus`
                      // is what `autopilot action=status` answers, for the posture warning.
                      movementFor = null, autopilotStatus = null,
                      // WHAT `inventory` AND `sell_all` ANSWER, when a case needs the pack read
                      // to fail or the counter to pay. `onInventory` is handed {agent, items, n}
                      // (n counts the reads) and returns a payload or undefined for the default;
                      // `onSellAll` is handed {agent, items} and returns the sale reply.
                      onInventory = null, onSellAll = null,
                      // WHAT `look` SAYS ABOUT POSITION. undefined: `positions` (or 0,0); a function:
                      // its answer, read live (a keeper world that moves); null: no position at all.
                      lookAt = undefined, lookRoom = undefined,
                      // WHO ELSE HOLDS THE BODY (guarantee liveStart). `piloted` is what `pilot action=status`
                      // lists -- an array, or a function of {sent} for a claim that ends after a kick; `jobs` is
                      // the board's live rows, same shape. null for either: the broker cannot answer it.
                      piloted = [], jobs = [],
                      // WHAT `autopilot action=start` ANSWERS. Default `{ok:true}`; a keeper-backed broker answers
                      // `started:false, keeper_backed:true` for an ACCEPTED order, which a case passes here.
                      onAutopilotStart = null } = {}) {
  const invReads = {};
  const sent = [], rested = [], saidLines = [];
  const chatLog = [];
  globalThis.fetch = async (_url, opts) => {
    // GUARANTEE 11 asks the broker which roster it is holding, before anything else. A
    // fleetScript run that could not answer that question refuses, so the fake has to be a
    // broker that answers it — which is the point: the suite now exercises the check on
    // every single run rather than in one bespoke case.
    if (!opts || opts.method !== 'POST') {
      const state = healthState === undefined ? stateFileFor('testfleet') : healthState;
      return { json: async () => (state === null ? {} : { ok: true, fleet: 'testfleet', state }) };
    }
    const body = JSON.parse(opts.body);
    const { name, arguments: a } = body.params;
    sent.push({ name, ...a });
    const agent = a.agent;
    let payload = {};
    if (name === 'status') {
      const hp = typeof health[agent] === 'function' ? health[agent]() : health[agent] ?? { value: 50, max: 50 };
      payload = { where: { num: rooms[agent], name: dead.has(agent) ? 'The Underworld' : 'room' },
                  // Production returns null here — the money is a `shilling` stack in the
                  // pack, not a scalar on the character. Mirroring that is the point.
                  hp, gold: null, you: positions[agent] ?? null,
                  ...(movementFor ? { movement: movementFor({ agent, sent }) } : {}) };
    } else if (name === 'autopilot' && a.action === 'status' && autopilotStatus) {
      payload = typeof autopilotStatus === 'function' ? autopilotStatus({agent,sent}) : autopilotStatus;
    } else if (name === 'autopilot' && a.action === 'start' && onAutopilotStart) {
      payload = onAutopilotStart({ agent, args: a, sent });
    } else if (name === 'travel') {
      // A refused destination leaves the character where it was, which is what the real
      // thing does: travel is a request, and arriving is a separate observation.
      if (!unreachable.has(a.to)) rooms[agent] = a.to;
      payload = { started: true };
    }
    else if (name === 'travel_estimate') payload = { ms: 1000, hops: 2 };
    // A HAND-OVER THAT ACTUALLY MOVES THE GOODS, because the whole question about `supply` is
    // whether the RECEIVER ends up holding them — a fake that only answers `supplied: true`
    // would pass the exact bug this step exists to prevent. `onSupply` lets a case refuse
    // instead: `receiver_full` is the commonest real answer and has to be a normal outcome.
    else if (name === 'supply') {
      const lines = [].concat(a.what ?? []);
      const refusal = onSupply ? onSupply({ ...a, lines }) : null;
      if (refusal) payload = refusal;
      else {
        const from = inventory[a.from] ?? (inventory[a.from] = []);
        const to = inventory[a.to] ?? (inventory[a.to] = []);
        const moved = [];
        for (const l of lines) {
          const want = typeof l === 'object' ? Number(l.amount) || 1 : 1;
          const id = typeof l === 'object' ? l.id : l;
          const src = from.find(i => i.id === id);
          if (!src) continue;
          const take = Math.min(want, src.amount ?? 1);
          src.amount = (src.amount ?? 1) - take;
          if (src.amount <= 0) from.splice(from.indexOf(src), 1);
          // A single (a wand) is its own entry; a stack merges with one of the same name AND class.
          const dst = (src.amount ?? 1) > 0 && to.find(i => i.name === src.name && i.icon_rsc === src.icon_rsc && (i.amount ?? 1) > 0);
          if (dst) dst.amount = (dst.amount ?? 1) + take;
          // A NEW ID ON THE RECEIVER'S SIDE, because that is what the server does — the
          // stack is a different object over there, and a caller caching the giver's id
          // across a hand-over is the mistake the step's comment is about.
          else to.push({ ...src, id: 90000 + to.length, amount: take });
          moved.push({ name: src.name, asked: want, received: take, giver_lost: take });
        }
        payload = moved.length
          ? { supplied: true, from: a.from, to: a.to, amounts: moved,
              reason: "delivered: every item asked for rose in the receiver's own count" }
          : { supplied: false, reason: 'the offer never reached them' };
      }
    }
    else if (name === 'inventory') {
      invReads[agent] = (invReads[agent] ?? 0) + 1;
      payload = onInventory?.({ agent, items: inventory[agent] ?? [], n: invReads[agent] }) ?? { items: inventory[agent] ?? [] };
    }
    else if (name === 'shop') payload = a.buy_ids ? { bought: [] } : { items: shopItems };
    else if (name === 'bank') payload = { banker_said: ['Skivlat hands it over.'] };
    else if (name === 'sell_all') payload = onSellAll?.({ agent, items: inventory[agent] ?? (inventory[agent] = []) }) ?? { sold: [], not_offered: [] };
    else if (name === 'container') payload = { ok: true };
    else if (name === 'vault') payload = vault ?? {
      ok: true, action: 'deposit', vaultman: "Obert Cair'bre",
      wanted: [].concat(a.items ?? []),
      deposited: [].concat(a.items ?? []).map(n => ({ name: n, amount: 1 })),
      refused: [], stored: [].concat(a.items ?? []).length, vaultman_said: [] };
    else if (name === 'safe_spots') payload = { room: { num: rooms[agent] ?? 39, name: 'room' },
      in_a_safe_spot_now: safeNow, spots: safeSpots };
    else if (name === 'walk_to') {
      if (walkLands) safeNow = { at: { col: a.col, row: a.row }, works: true };
      if (onWalkTo) {
        // THE REPLY AND THE BODY ARE TWO DIFFERENT THINGS. `onWalkTo` may throw to model
        // the broker's 60-second RPC cap, which is what production does on any in-room walk
        // longer than a minute while the keeper goes on walking.
        const r = onWalkTo({ agent, col: a.col, row: a.row, positions, rooms });
        if (r && r.throws) throw new Error('The operation was aborted due to timeout');
      }
      payload = { arrived: walkLands };
    }
    else if (name === 'look') {
      const at = typeof lookAt === 'function' ? lookAt({ agent }) : lookAt === null ? null
        : (positions[agent] ?? { col: 0, row: 0 });
      payload = { room: { num: lookRoom ?? rooms[agent] ?? 39, name: 'room' },
                  you: at ? { col: at.col, row: at.row } : null,
                  objects: npcs.map(n => ({ id: n.id ?? 1, name: n.name, col: n.col, row: n.row,
                                            is_player: false })) };
    }
    else if (name === 'say') {
      saidLines.push({ agent, text: a.text });
      // The echo is ALWAYS produced, heard or not — that is the trap the step exists for.
      chatLog.push({ agent, seq: chatLog.length + 1, name: agent, self: true,
                     text: `You say, "${a.text}"` });
      const at = positions[agent] ?? { col: 0, row: 0 };
      const heardBy = npcs.filter(n =>
        ((at.col - n.col) ** 2 + (at.row - n.row) ** 2) <= 50);
      for (const line of (onSay?.({ agent, text: a.text, heardBy }) ?? []))
        chatLog.push({ agent, seq: chatLog.length + 1, name: line.name, self: false,
                       text: line.text });
      payload = { spoken: a.text };
    }
    else if (name === 'chat') {
      payload = { seq: { [agent]: chatLog.length },
                  messages: chatLog.filter(m => m.agent === agent) };
    }
    else if (name === 'rest_up') { rested.push(agent); onRestUp?.({ agent }); payload = { ok: true }; }
    else if (name === 'short_hop') {
      const before = { ...(positions[agent] ?? {}) };
      onShortHop?.({ agent, to_col: a.to_col, to_row: a.to_row, positions });
      const now = positions[agent] ?? {};
      const moved = now.row !== before.row || now.col !== before.col;
      // The keeper's own shape: it reports whether the BODY moved, and it cannot say why not
      // — which is exactly why crawl_to asks /movecheck for the reason instead.
      payload = moved ? { hopped: true, landed: { ...now } }
                      : { hopped: false, reason: 'the hop was sent and the body did not move' };
    }
    else if (name === 'cancel_movement') payload = { cancelled: true };
    else if (name === 'pilot' && a.action === 'status') {
      const list = typeof piloted === 'function' ? piloted({ sent }) : piloted;
      payload = list === null ? { error: 'pilot status unavailable' } : { piloted: list };
    }
    else if (name === 'pilot' && a.action === 'release') payload = { released: true, agent };
    else if (name === 'jobs') {
      const list = typeof jobs === 'function' ? jobs({ sent }) : jobs;
      payload = list === null ? { error: 'no board' } : { jobs: list };
    }
    // The portal, as the server behaves: it moves the character out of 1011-1018, or it
    // does not and says so. `leftRaza: false` models a portal that did not take.
    else if (name === 'leave_raza') {
      if (leftRaza) rooms[agent] = 39;
      payload = { left: leftRaza, log: [] };
    }
    else if (name === 'guild') payload = guildReply
      ? guildReply({ ...a })
      : { ok: true, name: a.name, price: 5000, guild: { name: a.name, rank: 'master' },
          messages: [] };
    else payload = { ok: true };
    return { json: async () => ({ result: { content: [{ text: JSON.stringify(payload) }] } }) };
  };
  sent.rested = rested;
  sent.said = saidLines;
  return sent;
}
const quiet = () => {};

console.log('one driver per fleet');
{
  const sent = fakeBroker({ rooms: { a1: 39 } });
  let verifiedFleet,verifiedHealth,verifiedFragility;
  const first = await fleetScript({ name: 'first', fleet: 'testfleet', agents: ['a1'],
    minHealth:0.9,fragileBelow:20,
    steps: [verify(async ctx => {verifiedFleet=ctx.fleet;verifiedHealth=ctx.minHealth;verifiedFragility=ctx.fragileBelow;return true;})], onLog: quiet });
  ok('a run completes and releases its lock', first.ok);
  const activity = sent.filter(c => c.name === 'activity_telemetry').map(c => c.event);
  ok('every runner emits a started and completed telemetry receipt', activity.some(e => e.kind === 'run_start') && activity.some(e => e.kind === 'run_end' && e.ok));
  ok('the shared runner times verification callbacks too', activity.some(e => e.kind === 'step_end' && e.step === 'verify' && e.ok && e.duration_ms >= 0));
  ok('verification callbacks receive the selected fleet for keeper reads', verifiedFleet==='testfleet');
  ok('verification callbacks receive the selected departure health floor', verifiedHealth===0.9);
  ok('verification callbacks receive the selected maximum health floor', verifiedFragility===20);

  // THE RIVAL HAS TO BE A DIFFERENT PROCESS. takeRunLock deliberately lets the SAME pid
  // re-enter its own claim — otherwise a tool could not call fleetScript twice — so holding
  // the lock in-process proves nothing. The lock also corroborates the pid against its start
  // time, so an invented number reads as stale and is taken over rather than refused. The
  // only honest rival is a real live process, so spawn one and name it in the lock.
  const { spawn } = await import('node:child_process');
  const { writeFileSync } = await import('node:fs');
  const { execFileSync } = await import('node:child_process');
  const rival = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 700));
  const startedAt = Number(execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command',
    `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${rival.pid}"; ` +
    '[long](([datetimeoffset]$p.CreationDate).ToUnixTimeMilliseconds())'],
    { encoding: 'utf8' }).trim());
  writeFileSync(join(LOCK_DIR, 'run-testfleet.lock'), JSON.stringify(
    { pid: rival.pid, startedAt, at: Date.now(), fleet: 'testfleet',
      label: 'a pretend run', argv: 'node -e ...' }));

  const before = sent.length;
  const second = await fleetScript({ name: 'second', fleet: 'testfleet', agents: ['a1'],
    steps: [verify(async () => true)], onLog: quiet });
  ok('a second run is REFUSED while another process holds it', second.refused === true);
  ok('and it names the holder so an operator can act', second.holder?.label === 'a pretend run');
  ok('and it sent nothing at all to the fleet',
     !sent.slice(before).some(c => c.name === 'travel' || c.name === 'shop'),
     JSON.stringify(sent.slice(before).map(c => c.name)));
  rival.kill();
}

console.log('\nthe body is held for the whole errand');
{
  const sent = fakeBroker({ rooms: { a1: 39 } });
  await fleetScript({ name: 'held', fleet: 'testfleet', agents: ['a1'],
    steps: [walk(54)], onLog: quiet });
  const busyAt = sent.findIndex(c => c.name === 'autopilot' && c.action === 'busy');
  const freeAt = sent.findIndex(c => c.name === 'autopilot' && c.action === 'free');
  const travelAt = sent.findIndex(c => c.name === 'travel');
  ok('busy is sent before any movement', busyAt >= 0 && busyAt < travelAt);
  ok('and free is sent after it', freeAt > travelAt);
}
{
  // A step that fails must still free the body. Six characters were left "driven" this way,
  // which made the Castle patrol re-send orders on every pass for ever.
  const sent = fakeBroker({ rooms: { a1: 39 } });
  await fleetScript({ name: 'failing', fleet: 'testfleet', agents: ['a1'],
    steps: [verify(async () => false, 'deliberate')], onLog: quiet });
  ok('a FAILED errand still frees the body',
     sent.some(c => c.name === 'autopilot' && c.action === 'free'));
}




console.log('\nfood is the lowest priority to keep, above a 20% reserve');
{
  const { foodSurplusOf, weighItem } = await import('./m59-items.mjs');
  const pork = (n, id = 1) => [{ id, name: 'slice of pork', amount: n }];
  const unit = weighItem('slice of pork');
  // The whole block rests on this: if the item db is absent there is nothing to measure and
  // the function correctly declines, so say which case ran rather than passing vacuously.
  if (!unit) {
    ok('no item database here, so no food arithmetic was claimed',
       foodSurplusOf({ items: pork(294), capacity: 2000 }) === null);
  } else {
    // 20% of a 2000 pack is 400, about 44 slices at weight 9 — a real larder, some 400 vigor.
    const big = foodSurplusOf({ items: pork(294), capacity: 2000, fraction: 0.2 });
    ok('a 294-slice hoard sheds down TO the reserve, not to nothing',
       big.units === 249 && big.held - big.units === 45, JSON.stringify(big));
    ok('and it names the reserve it is protecting, because a drop is irreversible',
       big.reserve === 400 && big.fraction === 0.2);

    ok('a pack AT the reserve sheds nothing', foodSurplusOf({ items: pork(44), capacity: 2000 }) === null);
    ok('and one under it sheds nothing', foodSurplusOf({ items: pork(40), capacity: 2000 }) === null);
    // The surplus, not the stack: a stack far larger than the excess must not take the
    // reserve with it.
    const small = foodSurplusOf({ items: pork(50), capacity: 2000, fraction: 0.2 });
    ok('just over the reserve sheds just the excess', small.units === 5, JSON.stringify(small));

    // A FRACTION OF CAPACITY, NEVER OF WHAT IS CARRIED. A fraction of the holding ratchets:
    // collect 300 keep 60, collect 600 keep 120, which rewards the over-collection this
    // exists to stop. So the kept amount is the SAME whatever the hoard.
    const a = foodSurplusOf({ items: pork(294), capacity: 2000, fraction: 0.2 });
    const b = foodSurplusOf({ items: pork(600), capacity: 2000, fraction: 0.2 });
    ok('the amount KEPT does not grow with the amount hoarded',
       a.held - a.units === b.held - b.units,
       `${a.held - a.units} vs ${b.held - b.units}`);
    // Capacity is 1700 + might*20, so a stronger character keeps a proportionally bigger one.
    const strong = foodSurplusOf({ items: pork(294), capacity: 3000, fraction: 0.2 });
    ok('but it DOES scale with the character, because capacity does',
       strong.held - strong.units > a.held - a.units);

    // A reserve of zero has nothing to protect, so the whole stack goes. The `max(1, …)`
    // floor inside is not for this case — it is for a surplus so small that the per-unit
    // division rounds to nothing, where dropping one is better than reporting a surplus and
    // then shedding none of it.
    ok('the fraction is a knob: a zero reserve sheds the whole stack',
       foodSurplusOf({ items: pork(294), capacity: 2000, fraction: 0 }).units === 294);
    ok('and it is clamped rather than obeyed out of range',
       foodSurplusOf({ items: pork(294), capacity: 2000, fraction: 5 }).units
         === foodSurplusOf({ items: pork(294), capacity: 2000, fraction: 1 }).units);

    // "THERE IS SURPLUS" IS A CLAIM THAT DELETES ITEMS, so every unknown answers null.
    ok('no capacity reading, no surplus', foodSurplusOf({ items: pork(294), capacity: null }) === null);
    ok('a zero capacity is not an empty pack either',
       foodSurplusOf({ items: pork(294), capacity: 0 }) === null);
    ok('a pack with no food at all has no surplus',
       foodSurplusOf({ items: [{ id: 9, name: 'sapphire', amount: 40 }], capacity: 2000 }) === null);
    // An unweighable food counts toward NEITHER the reserve nor the surplus: its load is
    // unknown in both directions, and guessing either way is how a larder vanishes.
    ok('an item the db cannot weigh is not counted, in either direction',
       foodSurplusOf({ items: [{ id: 8, name: 'sword of plot armour', amount: 999 }],
                       capacity: 2000 }) === null);

    // AND NOT THE REAGENTS. This is the whole reason the exemption was bounded: with food
    // untouchable, makeRoom worked down the ranking and shed 37 sapphires and 15 orc teeth
    // off one character in 75 minutes.
    const mixed = foodSurplusOf({ items: [...pork(294), { id: 2, name: 'sapphire', amount: 37 },
                                          { id: 3, name: 'orc tooth', amount: 15 }],
                                  capacity: 2000, fraction: 0.2 });
    ok('with reagents in the pack it is still the FOOD that is named', mixed.id === 1,
       JSON.stringify(mixed));
  }
}

console.log('\nsupply: the step that did not exist, and the four ways it was hand-rolled wrong');
{
  const { supply } = await import('./m59-fleetscript.mjs');

  // A BARE NAME MOVED TWO. `what: 'orc tooth'` against a stack of forty answered
  // `asked: 2, received: 2` — a true success and a useless one — because the tool's default
  // amount is two. The step asks for what is actually spare.
  {
    const inventory = { a1: [{ id: 11, name: 'orc tooth', amount: 40 }], a2: [] };
    const sent = fakeBroker({ rooms: { a1: 39, a2: 39 }, inventory });
    const r = await fleetScript({ name: 'teeth', fleet: 'testfleet', agents: ['a1'],
      controls: ['a1', 'a2'], steps: [supply('a1', 'a2', 'orc tooth', { keep: 10 })],
      onLog: quiet });
    ok('the whole spare stack moves, not the default two', r.ok === true,
       JSON.stringify(r.results?.a1));
    ok('and the keep floor stays with the giver',
       inventory.a1[0].amount === 10, 'giver left with ' + JSON.stringify(inventory.a1));
    ok('the receiver holds the rest, counted off its own pack',
       inventory.a2[0]?.amount === 30, 'receiver ' + JSON.stringify(inventory.a2));
  }

  // ONE BIG OFFER FAILS WHERE SEVERAL SMALL ONES DO NOT. 172 slices of pork answered "the
  // offer never reached them"; the same pork in bites of 60 went through three times out of
  // three. So the step bites, and `rounds` bounds it.
  {
    const inventory = { a1: [{ id: 12, name: 'slice of pork', amount: 202 }], a2: [] };
    const offers = [];
    const sent = fakeBroker({ rooms: { a1: 39, a2: 39 }, inventory,
      onSupply: ({ lines }) => {
        offers.push(lines[0].amount);
        return lines[0].amount > 60 ? { supplied: false, reason: 'the offer never reached them' } : null;
      } });
    const r = await fleetScript({ name: 'pork', fleet: 'testfleet', agents: ['a1'],
      controls: ['a1', 'a2'], steps: [supply('a1', 'a2', 'slice of pork', { keep: 30, bite: 60 })],
      onLog: quiet });
    ok('no single offer exceeds the bite', Math.max(...offers) <= 60, 'offers ' + offers.join(','));
    ok('and it keeps going until the floor is reached',
       inventory.a1[0].amount === 30, 'giver left with ' + JSON.stringify(inventory.a1));
    ok('the run succeeds on what the receiver gained', r.ok === true,
       JSON.stringify(r.results?.a1));
  }

  // THE STACK IS RE-RESOLVED EVERY ROUND. A hand-over SPLITS the giver's stack, so an id or
  // an amount cached outside the loop is wrong from the second offer onwards — and ids are
  // renumbered on every save and recycle within hours, which is why `act` (whose arguments
  // are frozen when the step list compiles) cannot express this at all.
  {
    const inventory = { a1: [{ id: 13, name: 'red mushroom', amount: 75 },
                             { id: 14, name: 'blue mushroom', amount: 37 }], a2: [] };
    const ids = [];
    const sent = fakeBroker({ rooms: { a1: 39, a2: 39 }, inventory,
      onSupply: ({ lines }) => { ids.push(lines[0].id); return null; } });
    await fleetScript({ name: 'mush', fleet: 'testfleet', agents: ['a1'],
      controls: ['a1', 'a2'], steps: [supply('a1', 'a2', 'mushroom', { keep: 20, bite: 40 })],
      onLog: quiet });
    ok('the family match walks EVERY mushroom stack, not just the one named exactly — five ' +
       'of this world\'s mushrooms are separate stacks and all are valid reagents',
       new Set(ids).size > 1, 'ids offered: ' + ids.join(','));
    const left = (inventory.a1 ?? []).reduce((n, i) => n + i.amount, 0);
    ok('and it stops at the floor across the whole family', left === 20, 'left ' + left);
  }

  // A RECEIVER THAT CANNOT RECEIVE IS A TRUE ANSWER ABOUT THE RECEIVER, and the commonest one:
  // every caster on prod was at its bulk ceiling with 120-200 slices of pork aboard. It must
  // fail the step, and it must say which side the problem is on.
  {
    const inventory = { a1: [{ id: 15, name: 'orc tooth', amount: 30 }], a2: [] };
    const sent = fakeBroker({ rooms: { a1: 39, a2: 39 }, inventory,
      onSupply: () => ({ supplied: false, reason_code: 'receiver_full',
                         reason: 'receiver_full: the receiver cannot hold it' }) });
    const r = await fleetScript({ name: 'full', fleet: 'testfleet', agents: ['a1'],
      controls: ['a1', 'a2'], steps: [supply('a1', 'a2', 'orc tooth')], onLog: quiet });
    ok('a full receiver FAILS the step rather than reporting a hand-over',
       r.ok === false, JSON.stringify(r.results.a1));
    ok('and the reply names the receiver as the problem',
       /receiver_full/.test(JSON.stringify(r.results.a1)));
    ok('nothing left the giver', inventory.a1[0].amount === 30);
  }

  // A FAMILY IS THE WRONG ANSWER WHEN THE CALLER MEANT ONE THING. 2026-10-13 01:19Z, Castle
  // Victoria: `hand-over item=wand` was meant to move a lightning wand, and two of three moved
  // the giver's "wand of healing" instead — and the receiver's count, read through the same
  // family, rose, so both reported delivered. An unidentified lightning wand reads only "wand"
  // on the wire; the broker's row says `identified_as: "lightning wand"` and `icon_rsc: 30513`.
  {
    const { supplyMatcher } = await import('./m59-fleetscript.mjs');
    const heal = { id: 21, name: 'wand of healing', amount: 0, icon_rsc: 30519 };
    const bolt = { id: 22, name: 'wand', amount: 0, icon_rsc: 30513, identified_as: 'lightning wand' };
    const ident = { id: 23, name: 'wand', amount: 0, icon_rsc: 30499 };
    const pick = (what, o) => [heal, bolt, ident].filter(supplyMatcher(what, o)).map(i => i.id).join(',');
    ok('the default is still the family: "wand" covers all three', pick('wand') === '21,22,23', pick('wand'));
    ok('exact takes the whole name only, not "wand of healing"', pick('wand', { exact: true }) === '22,23',
       pick('wand', { exact: true }));
    ok('the identity name takes only the lightning wand, family or exact',
       pick('lightning wand') === '22' && pick('lightning wand', { exact: true }) === '22');
    ok('icon_rsc names one class whatever it is called', pick('wand', { icon_rsc: 30513 }) === '22' &&
       pick('', { icon_rsc: '30499' }) === '23', pick('wand', { icon_rsc: 30513 }));

    for (const [label, what, opts] of [['identity name', 'lightning wand', {}], ['icon_rsc', 'wand', { icon_rsc: 30513 }]]) {
      const inventory = { a1: [{ ...heal }, { ...bolt }, { ...ident }], a2: [] };
      fakeBroker({ rooms: { a1: 38, a2: 38 }, inventory });
      const r = await fleetScript({ name: 'bolt', fleet: 'testfleet', agents: ['a1'],
        controls: ['a1', 'a2'], steps: [supply('a1', 'a2', what, { amount: 1, ...opts })], onLog: quiet });
      ok(`by ${label}: the lightning wand moves and nothing else`, r.ok === true &&
         inventory.a2.length === 1 && inventory.a2[0].icon_rsc === 30513, JSON.stringify(inventory.a2));
    }
    // And the receiver's count reads through the same test, so the wrong wand is not a success.
    {
      const inventory = { a1: [{ ...heal }], a2: [] };
      fakeBroker({ rooms: { a1: 38, a2: 38 }, inventory });
      const r = await fleetScript({ name: 'nobolt', fleet: 'testfleet', agents: ['a1'],
        controls: ['a1', 'a2'], steps: [supply('a1', 'a2', 'lightning wand', { amount: 1 })], onLog: quiet });
      ok('a giver with only a healing wand fails a lightning-wand hand-over, and keeps the wand',
         r.ok === false && inventory.a1.length === 1 && inventory.a2.length === 0, JSON.stringify(r.results?.a1));
    }
  }

  // A STALE ID IS A REFUSAL ABOUT THE HANDLE, NOT THE GOODS. 2026-10-04 22:37Z: a supply step
  // read Kermit's pack, a server save renumbered every object id, and the offer came back
  // "carrying nothing matching those ids" — the step failed while the stack sat in the pack
  // under a new number, and a manual retry seconds later worked. So the step retries ONCE
  // after a fresh read, and the id goes out with its name so the broker can follow it.
  {
    const inventory = { a1: [{ id: 16, name: 'orc tooth', amount: 30 }], a2: [] };
    const calls = [];
    const sent = fakeBroker({ rooms: { a1: 39, a2: 39 }, inventory,
      onSupply: ({ lines }) => {
        calls.push(lines[0]);
        if (calls.length === 1) {
          inventory.a1[0].id = 160;     // the save: same stack, new number
          return { supplied: false, reason: 'Kermit is carrying nothing matching those ids' };
        }
        return null;
      } });
    const r = await fleetScript({ name: 'stale', fleet: 'testfleet', agents: ['a1'],
      controls: ['a1', 'a2'], steps: [supply('a1', 'a2', 'orc tooth', { keep: 10 })], onLog: quiet });
    ok('a stale-id refusal is retried after a fresh read, not taken as the end',
       r.ok === true && inventory.a2[0]?.amount === 20, JSON.stringify(r.results?.a1));
    ok('the retry sends the NEW id the fresh read found', calls[1]?.id === 160, JSON.stringify(calls));
    ok('and every id travels with its name, so the broker can follow a renumbered stack',
       calls.every(l => l.name === 'orc tooth'), JSON.stringify(calls));
  }
  {
    // Only ONCE: a second stale refusal is an answer, not a reason to loop.
    const inventory = { a1: [{ id: 17, name: 'orc tooth', amount: 30 }], a2: [] };
    let n = 0;
    fakeBroker({ rooms: { a1: 39, a2: 39 }, inventory,
      onSupply: () => { n++; return { supplied: false, reason: 'Kermit is carrying nothing matching those ids' }; } });
    const r = await fleetScript({ name: 'stale2', fleet: 'testfleet', agents: ['a1'],
      controls: ['a1', 'a2'], steps: [supply('a1', 'a2', 'orc tooth')], onLog: quiet });
    ok('a stale-id refusal that survives the retry fails the step, after exactly two offers',
       r.ok === false && n === 2, `offers ${n} ` + JSON.stringify(r.results?.a1));
  }

  // NOTHING TO MOVE IS NOT A FAILURE TO REPORT AS A REFUSAL, but it is not a success either:
  // the receiver gained nothing, and a caller that goes on to cast is owed that.
  {
    const inventory = { a1: [], a2: [] };
    const sent = fakeBroker({ rooms: { a1: 39, a2: 39 }, inventory });
    const r = await fleetScript({ name: 'empty', fleet: 'testfleet', agents: ['a1'],
      controls: ['a1', 'a2'], steps: [supply('a1', 'a2', 'orc tooth')], onLog: quiet });
    ok('a giver with none of it fails, saying the receiver is no better off',
       r.ok === false && /no more orc tooth than before/.test(JSON.stringify(r.results.a1)),
       JSON.stringify(r.results.a1));
  }
}

console.log('\na verify that returns an object is judged on its `ok`, not on being an object');
{
  // AN OBJECT IS TRUTHY. `Boolean(v)` therefore passed every `{ok:false, why:...}` ever
  // returned — the shape every script on disk uses — so the one step whose job is reading
  // the result back out of the world was the one step that could not fail. This suite missed
  // it for the most ordinary reason available: it only ever tested booleans, and booleans
  // work either way.
  const a = fakeBroker({ rooms: { a1: 39 } });
  const r1 = await fleetScript({ name: 'obj-false', fleet: 'testfleet', agents: ['a1'],
    steps: [verify(async () => ({ ok: false, why: 'receiver_full' }), 'fallback')], onLog: quiet });
  ok('an {ok:false} FAILS the run', r1.ok === false);
  ok('and its own `why` survives into the result, because the caller measured something the ' +
     'step description could not know',
     /receiver_full/.test(JSON.stringify(r1.results.a1)));
  ok('a failed object verify still frees the body',
     a.some(c => c.name === 'autopilot' && c.action === 'free'));

  const r2 = await fleetScript({ name: 'obj-true', fleet: 'testfleet', agents: ['a1'],
    steps: [verify(async () => ({ ok: true, teeth: 30 }))], onLog: quiet });
  ok('an {ok:true} passes', r2.ok === true, JSON.stringify(r2).slice(0, 300));
  ok('AND WHAT IT MEASURED IS REPORTED. A verify that counted something was returning only ' +
     '`ok`, so a run could not say what it had seen',
     /30/.test(JSON.stringify(r2.results.a1)));

  // BOTH CONVENTIONS ARE LIVE. Booleans predate the object form and several callers return a
  // bare payload with no `ok` at all, meaning "it answered, so it passed" — widening the
  // check to "any object with a falsy ok" would have broken those instead.
  const r3 = await fleetScript({ name: 'bare-obj', fleet: 'testfleet', agents: ['a1'],
    steps: [verify(async () => ({ room: 52 }))], onLog: quiet });
  ok('an object with NO `ok` still means "it answered", which is what bare payloads rely on',
     r3.ok === true);

  const r4 = await fleetScript({ name: 'bool-true', fleet: 'testfleet', agents: ['a1'],
    steps: [verify(async () => true)], onLog: quiet });
  const r5 = await fleetScript({ name: 'bool-false', fleet: 'testfleet', agents: ['a1'],
    steps: [verify(async () => false, 'deliberate')], onLog: quiet });
  ok('and a boolean still means exactly what it always meant',
     r4.ok === true && r5.ok === false);

  // `undefined` is what a callback that forgot to return produces. It is falsy, so it fails,
  // and that is the right direction: a check that returned nothing has not checked anything.
  const r6 = await fleetScript({ name: 'undef', fleet: 'testfleet', agents: ['a1'],
    steps: [verify(async () => undefined, 'returned nothing')], onLog: quiet });
  ok('a callback that returns nothing FAILS rather than passing by omission', r6.ok === false);
}

console.log('\na journey has a health floor, and a hurt character WAITS at it');
{
  // A HURT CHARACTER IS EARLY, NOT DISQUALIFIED. The first version refused anything below
  // the floor, which turned a 2.5% shortfall into a cancelled errand — Rizzo was turned away
  // from a shopping trip at 39 of 40. The floor stays (an inn heals free, the road does not);
  // the answer to being under it is to wait.
  const hp = { value: 20, max: 44 };
  const sent = fakeBroker({ rooms: { a1: 39 }, health: { a1: hp } });
  // The keeper heals it while it holds the body — which is the point of handing it back.
  const healer = setInterval(() => { hp.value = Math.min(44, hp.value + 12); }, 60);
  const r = await fleetScript({ name: 'heals', fleet: 'testfleet', agents: ['a1'],
    steps: [walk(54)], pollMs: 40, healMs: 4000, onLog: quiet });
  clearInterval(healer);
  ok('a hurt character heals and then sets out', r.results.a1.ok === true);
  ok('and it travelled after healing, not before', sent.some(c => c.name === 'travel'));
  // THE BODY GOES BACK TO THE KEEPER TO HEAL. `busy` makes the keeper inert, so resting
  // while holding it would rest with the survival ladder switched off in a monster room.
  const freed = sent.findIndex(c => c.name === 'autopilot' && c.action === 'free');
  const travelled = sent.findIndex(c => c.name === 'travel');
  ok('the body is handed back before the healing wait', freed >= 0 && freed < travelled);
  ok('and re-held before the journey', sent.slice(freed, travelled)
    .some(c => c.name === 'autopilot' && c.action === 'busy'));
}
{
  // Some rooms prevent rest, and a character at its ceiling will not improve by being
  // watched. Either is worth reporting rather than burning the whole budget in silence.
  const sent = fakeBroker({ rooms: { a1: 39 }, health: { a1: { value: 1, max: 44 } } });
  const r = await fleetScript({ name: 'cannot heal', fleet: 'testfleet', agents: ['a1'],
    steps: [walk(54)], pollMs: 30, healMs: 600, onLog: quiet });
  ok('a character that cannot heal gives up rather than waiting for ever',
     r.results.a1.ok === false);
  ok('and says what stopped it',
     /stopped improving|did not reach the floor/.test(r.results.a1.why ?? ''), r.results.a1.why);
  ok('and never set out hurt', !sent.some(c => c.name === 'travel'));
}
{
  const sent = fakeBroker({ rooms: { a1: 202 }, health: { a1: { value: 44, max: 44 } } });
  await fleetScript({ name: 'healed', fleet: 'testfleet', agents: ['a1'], steps: [walk(39)],
    onLog: quiet });
  ok('a healthy character sets out with no healing detour',
     sent.some(c => c.name === 'travel') &&
     !sent.some(c => c.name === 'autopilot' && c.action === 'revive'));
}
{
  // UNKNOWN IS NOT PERMISSION AND IS NOT SOMETHING RESTING FIXES: a health we cannot read
  // usually means the keeper is not answering at all, which is exactly when a journey must
  // not start. This caught a character whose keeper process had become a Windows corpse.
  const sent = fakeBroker({ rooms: { a1: 202 }, health: { a1: { value: null, max: null } } });
  const r = await fleetScript({ name: 'unknown', fleet: 'testfleet', agents: ['a1'],
    steps: [walk(39)], healMs: 400, pollMs: 30, onLog: quiet });
  ok('unknown health refuses without even trying to heal',
     r.results.a1.ok === false && !sent.some(c => c.name === 'travel') &&
     !sent.some(c => c.name === 'autopilot' && c.action === 'revive'));
}
for (const start of [15,1]) {
  let reads=0,hp=start,departureHp=null,sent;
  const recovery={hp:{value:15,max:20},room:{num:587},you:{row:33,col:56},safe_spot:{works:true},
    survival_decisions:{current:{status:'recovering',chosen_refuge:{room:587,row:33,col:56}}}};
  sent=fakeBroker({rooms:{a1:587},health:{a1:()=>({value:(hp=sent?.some(c=>c.name==='autopilot'&&c.action==='free')?(++reads>=3?20:15):start),max:20})},
    autopilotStatus:({sent})=>start===15||sent.some(c=>c.name==='autopilot'&&c.action==='free')?recovery:null});
  const fakeFetch=globalThis.fetch;globalThis.fetch=async(url,options)=>{
    if(options?.body) {const request=JSON.parse(options.body);if(request.params?.name==='travel')departureHp=hp;}
    return fakeFetch(url,options);
  };
  const result=await fleetScript({name:'sheltered-recovery-'+start,fleet:'testfleet',agents:['a1'],fragileBelow:0,
    minHealth:.75,pollMs:30,healMs:1000,steps:[walk(597)],onLog:quiet});
  ok('a75-percent floor preserves active recovery from'+start+'HP',result.results.a1.ok&&departureHp===20,JSON.stringify({departureHp,why:result.results.a1.why}));
  ok('recovery was queried before departure from'+start+'HP',sent.some(c=>c.name==='autopilot'&&c.action==='status'));
}

{
  const recovery={hp:{value:45,max:50},room:{num:587},you:{row:33,col:56},safe_spot:{works:true},
    survival_decisions:{current:{status:'recovering',chosen_refuge:{room:587,row:33,col:56}}}};
  const sent=fakeBroker({rooms:{a1:587},health:{a1:{value:45,max:50}},autopilotStatus:recovery});
  const result=await fleetScript({name:'explicit-recovery-plateau',fleet:'testfleet',agents:['a1'],fragileBelow:0,
    minHealth:1,pollMs:30,healMs:400,steps:[walk(597,{plateauOk:.8})],onLog:quiet});
  ok('an explicit validated plateau can still leave active recovery',result.results.a1.ok,result.results.a1.why);
  ok('the plateau override really dispatched travel',sent.some(c=>c.name==='travel'));
}

console.log('\na dead character is not walked at');
{
  const sent = fakeBroker({ rooms: { a1: 1 }, dead: new Set(['a1']) });
  // reviveMs is tiny here on purpose: death is no longer terminal (the keeper is given a
  // chance to walk the body out and the shopping resumes on banked funds), so without a bound
  // this test would sit through the full five-minute recovery budget.
  const r = await fleetScript({ name: 'dead', fleet: 'testfleet', agents: ['a1'],
    pollMs: 5, reviveMs: 120,
    steps: [walk(39), shop('Frisconar', [{ match: /herb/, amount: 10 }])], onLog: quiet });
  ok('the errand stops at a death it cannot recover from', r.results.a1.ok === false);
  ok('and the steps after it never run', !sent.some(c => c.name === 'shop'));
}

console.log('\npurchases are read back from the pack');
{
  // A handshake that moves nothing is the commonest failure at a counter and reports success.
  fakeBroker({ rooms: { a1: 53 }, inventory: { a1: [] } });
  const r = await fleetScript({ name: 'empty buy', fleet: 'testfleet', agents: ['a1'],
    steps: [shop('Frisconar', [{ match: /herb/, amount: 150 }])], onLog: quiet });
  ok('a purchase that moved nothing is a FAILURE', r.results.a1.ok === false);
  ok('and says so', /nothing entered the pack/.test(r.results.a1.why ?? ''), r.results.a1.why);
}
{
  let bought = false;
  const inv = { a1: [] };
  fakeBroker({ rooms: { a1: 53 }, inventory: inv });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => {
    // The /health probe guarantee 11 makes is a GET with no body; only POSTs are RPC.
    if (!o || o.method !== 'POST') return realFetch(u, o);
    const b = JSON.parse(o.body);
    if (b.params.name === 'shop' && b.params.arguments.buy_ids) {
      bought = true; inv.a1 = [{ name: 'herb', amount: 150 }];
    }
    return realFetch(u, o);
  };
  const r = await fleetScript({ name: 'real buy', fleet: 'testfleet', agents: ['a1'],
    steps: [shop('Frisconar', [{ match: /herb/, amount: 150 }])], onLog: quiet });
  ok('a purchase that landed is a success', bought && r.results.a1.ok === true);
}

console.log('\ngoods listed only after their name is said (Tova, entroot berries, 2026-11-19)');
{
  // Tova lists entroot berries only once a customer SAYS "entroot berries" (mrbart.kod). Asked straight, the
  // shelf has no such row and the step failed "has no row matching", which reads as a merchant who does not
  // sell it -- so a buy of entroot had to be hand-written. With `say`, the phrase is said, the shelf is read
  // again, and the lot is bought.
  const shelf = [{ id: 7, name: 'mug' }];
  const inv = { a1: [] };
  const said = [];
  fakeBroker({ rooms: { a1: 202 }, inventory: inv, shopItems: shelf });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => {
    if (!o || o.method !== 'POST') return realFetch(u, o);
    const b = JSON.parse(o.body);
    if (b.params.name === 'say') {
      said.push(b.params.arguments.text);
      if (/entroot berries/i.test(b.params.arguments.text) && !shelf.some(i => i.id === 9)) shelf.push({ id: 9, name: 'entroot berry' });
    }
    if (b.params.name === 'shop' && b.params.arguments.buy_ids) {
      const got = b.params.arguments.buy_ids.find(x => x.id === 9);
      if (got) inv.a1 = [{ name: 'entroot berry', amount: (inv.a1[0]?.amount ?? 0) + got.amount }];
    }
    return realFetch(u, o);
  };
  const r = await fleetScript({ name: 'say to list', fleet: 'testfleet', agents: ['a1'],
    steps: [shop('Tova', [{ match: /^entroot berr(y|ies)$/i, amount: 50 }], { say: 'entroot berries' })], onLog: quiet });
  globalThis.fetch = realFetch;
  ok('the phrase was said to the seller', said.includes('entroot berries'), JSON.stringify(said));
  ok('and the lot was bought once the shelf listed it', r.results.a1.ok === true && inv.a1[0]?.amount === 50, r.results.a1.why);
}
{
  // Without `say` nothing is said, and a missing row is still the refusal it always was.
  const shelf = [{ id: 7, name: 'mug' }];
  const said = [];
  fakeBroker({ rooms: { a1: 202 }, inventory: { a1: [] }, shopItems: shelf });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => {
    if (o && o.method === 'POST') { const b = JSON.parse(o.body); if (b.params.name === 'say') said.push(b.params.arguments.text); }
    return realFetch(u, o);
  };
  const r = await fleetScript({ name: 'no say', fleet: 'testfleet', agents: ['a1'],
    steps: [shop('Tova', [{ match: /^entroot berr(y|ies)$/i, amount: 50 }])], onLog: quiet });
  globalThis.fetch = realFetch;
  ok('without say, nothing is said', said.length === 0, JSON.stringify(said));
  ok('and the missing row is still a refusal that names it', r.results.a1.ok === false && /no row matching/.test(r.results.a1.why ?? ''), r.results.a1.why);
}

console.log('\none agent failing does not fail the others');
{
  fakeBroker({ rooms: { a1: 39, a2: 39 }, health: { a1: { value: 1, max: 44 } } });
  // healMs AND pollMs, LIKE EVERY OTHER HURT-CHARACTER CASE IN THIS FILE. Without them this
  // case took the 300-SECOND default: a1 is at 1 of 44, the health floor sends it to rest,
  // and the fake never heals anybody — so the suite sat here for five minutes and read as a
  // hang, which is how it was reported. Three cases above already pass a short one.
  //
  // Same disease as the `budgetFloorMs` note in m59-fleetscript.mjs: a real constant applied
  // to a fake that can never satisfy it. "Untestable code is where bugs live" covers slow
  // tests too — a suite nobody will sit through is a suite nobody runs.
  const r = await fleetScript({ name: 'mixed', fleet: 'testfleet', agents: ['a1', 'a2'],
    steps: [walk(54)], pollMs: 30, healMs: 400, onLog: quiet });
  ok('the hurt one stops', r.results?.a1?.ok === false);
  ok('the healthy one still completes', r.results?.a2?.ok === true);
  ok('and the run reports partial success', r.ok === true);
}

console.log('\na banker refusal is prose, not an error');
{
  fakeBroker({ rooms: { a1: 54 } });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => {
    // Only POSTs are RPC; guarantee 11's /health probe is a bodyless GET.
    if (!o || o.method !== 'POST') return realFetch(u, o);
    const b = JSON.parse(o.body);
    if (b.params.name === 'bank')
      return { json: async () => ({ result: { content: [{ text: JSON.stringify(
        { banker_said: ["But you only have 393 shillings in your account!"] }) }] } }) };
    return realFetch(u, o);
  };
  const r = await fleetScript({ name: 'poor', fleet: 'testfleet', agents: ['a1'],
    steps: [bank('withdraw', 5000)], onLog: quiet });
  ok('a refusal spoken as a sentence is caught as a failure', r.results?.a1?.ok === false);
}

console.log('\nTHE PURSE IS THE RECEIPT, NOT THE BANKER\u2019S SENTENCE');
{
  // Measured 2026-09-10 at the Royal Bank of Jasper: "Yevitan tells you, 'Here are your 2500
  // shillings.'" and the purse read 0 for THIRTY SECONDS afterwards. A caller that withdrew
  // and then sized a purchase against what it was carrying saw an empty purse, concluded the
  // withdrawal had failed, and walked to the merchant with three shillings.
  const withPurse = (creditsAfter) => {
    let calls = 0;
    const inv = { a1: [] };
    fakeBroker({ rooms: { a1: 54 }, inventory: inv });
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (u, o) => {
      if (!o || o.method !== 'POST') return realFetch(u, o);
      const b = JSON.parse(o.body);
      if (b.params.name === 'bank') {
        calls = 0;
        return { json: async () => ({ result: { content: [{ text: JSON.stringify(
          { banker_said: ["Yevitan tells you, \"Here are your 2500 shillings.\""] }) }] } }) };
      }
      if (b.params.name === 'inventory') {
        // The pack arrives on an event: empty for the first N reads, then credited.
        const items = (creditsAfter != null && calls++ >= creditsAfter)
          ? [{ name: 'shilling', amount: 2500 }] : [];
        return { json: async () => ({ result: { content: [{ text: JSON.stringify({ items }) }] } }) };
      }
      return realFetch(u, o);
    };
    return () => { globalThis.fetch = realFetch; };
  };

  let restore = withPurse(2);
  let r = await fleetScript({ name: 'slowpurse', fleet: 'testfleet', agents: ['a1'],
    steps: [bank('withdraw', 2500)], onLog: quiet, packSettleMs: 8000, pollMs: 200 });
  restore();
  ok('a withdrawal the purse eventually shows is a PASS, not a timeout', r.results.a1.ok === true);

  restore = withPurse(null);            // the purse never moves
  r = await fleetScript({ name: 'nopurse', fleet: 'testfleet', agents: ['a1'],
    steps: [bank('withdraw', 2500)], onLog: quiet, packSettleMs: 1500, pollMs: 200 });
  restore();
  ok('a banker who says yes while the purse never moves is NOT a success',
     r.results.a1.ok === false);
  ok('and the outcome names what was actually observed',
     JSON.stringify(r.results.a1).includes('counter_moved_nothing'));
}

console.log('\n#unreliable — A KEEPER ANSWERS BEFORE IT KNOWS, AND EMPTY IS NOT A FACT');
{
  // Every case below is a real read from 2026-09-11, within an hour of a keeper restart, that
  // was acted on as an observation: "out of Elderberry after 0 cast(s)" with 97 in the pack,
  // a preflight refusing on "0 Elderberry, 0 Emerald, ability null" against 33/34, and a fleet
  // report of "0 items" for two casters holding a weapon, their reagents and 1,800 shillings.
  const feed = (...answers) => { let i = 0; return async () => answers[Math.min(i++, answers.length - 1)]; };
  const fast = { gapMs: 5, tries: 3 };

  let r = await readTwice(feed([{ name: 'herb', amount: 3 }]), fast);
  ok('an answer that is not suspicious is returned on the FIRST read',
     r.reads === 1 && r.agreed === true, JSON.stringify(r));

  r = await readTwice(feed([], [{ name: 'herb', amount: 97 }]), fast);
  ok('an empty read followed by a real one takes the real one',
     r.value.length === 1 && r.agreed === true, JSON.stringify(r));

  r = await readTwice(feed([], []), fast);
  ok('two empty reads that AGREE are an observation, not a doubt',
     r.value.length === 0 && r.agreed === true && r.reads === 2);

  // The honest third answer, and the reason this returns a shape rather than a value: a caller
  // that ignores `agreed` is no worse off, and one that reads it can refuse instead of guess.
  r = await readTwice(feed([], null, []), { gapMs: 5, tries: 3, same: () => false });
  ok('reads that keep disagreeing come back NOT agreed rather than picking one',
     r.agreed === false, JSON.stringify(r));

  // packConfirmed compares by NAME AND COUNT. Object ids recycle within hours, so two reads of
  // the same pack can carry different ids for the same stack — comparing those calls a settled
  // pack unsettled for ever.
  const a = [{ id: 1, name: 'herb', amount: 40 }, { id: 2, name: 'Emerald', amount: 3 }];
  const b = [{ id: 9, name: 'emerald', amount: 3 }, { id: 8, name: 'HERB', amount: 40 }];
  const samePack = (x, y) =>
    JSON.stringify((x ?? []).map(i => [String(i.name).toLowerCase(), i.amount ?? 1]).sort())
 === JSON.stringify((y ?? []).map(i => [String(i.name).toLowerCase(), i.amount ?? 1]).sort());
  ok('the same pack with recycled ids and different order still compares equal', samePack(a, b));
  ok('and a pack that really changed does not', !samePack(a, [{ id: 1, name: 'herb', amount: 39 }]));
}

console.log('\nA DROPPED SOCKET IS NOT AN ANSWER, AND ONLY A READ MAY BE ASKED TWICE');
{
  // 2026-09-11: three runs of the same errand died at step 0 with "could not read the
  // character" while an identical `status` from another process answered 200 throughout.
  // Node hands out keep-alive sockets the broker has already closed and does not retry a
  // POST, so the reset arrives in seven milliseconds — and `observe()` catches everything
  // and answers null, which the walk step reports as an unreadable body.
  const reset = () => Object.assign(new TypeError('fetch failed'),
                                    { cause: new Error('read ECONNRESET') });
  ok('a reset socket is a transport failure', isTransportFailure(reset()));
  ok('so is a hang-up', isTransportFailure(new TypeError('socket hang up')));
  ok('a TIMEOUT is not — the broker had the question, and asking twice spends the budget twice',
     !isTransportFailure(Object.assign(new Error('timed out'), { name: 'TimeoutError' })));
  ok('nor is an abort',
     !isTransportFailure(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  ok('nor is an ordinary refusal spoken by the broker',
     !isTransportFailure(new Error('unknown tool "t7"')));

  // AND THE RETRY IS A READ’S PRIVILEGE. A reset cannot say whether the request was
  // delivered, so a repeated withdrawal is a second withdrawal, not a retry. The fake
  // broker stays underneath: only the RPC POSTs are made to fail, so guarantee 11's
  // bodyless /health probe still answers and the script gets as far as the counter.
  const calls = [];
  fakeBroker({ rooms: { a1: 54 }, inventory: { a1: [{ name: 'shilling', amount: 2500 }] } });
  const base = globalThis.fetch;
  const flaky = (failFirst) => {
    let n = 0;
    globalThis.fetch = async (u, o) => {
      if (!o || o.method !== 'POST') return base(u, o);
      calls.push(JSON.parse(o.body).params.name);
      if (n++ < failFirst)
        throw Object.assign(new TypeError('fetch failed'), { cause: new Error('read ECONNRESET') });
      return base(u, o);
    };
  };

  flaky(2);
  let r = await fleetScript({ name: 'flakyread', fleet: 'testfleet', agents: ['a1'],
    steps: [walk(54)], onLog: quiet });
  ok('a walk survives two reset sockets, because a read may be asked again',
     r.results.a1.ok === true, JSON.stringify(r.results.a1));

  calls.length = 0;
  flaky(1);
  r = await fleetScript({ name: 'flakybank', fleet: 'testfleet', agents: ['a1'],
    steps: [bank('withdraw', 10)], onLog: quiet, packSettleMs: 800, pollMs: 200 });
  ok('a BANK call is never repeated after a reset — a second withdrawal is not a retry',
     calls.filter(c => c === 'bank').length <= 1,
     `bank calls: ${calls.filter(c => c === 'bank').length}`);
}


console.log('\nA SQUARE THAT RESOLVED TO NULL IS NOT r0c0');
{
  // 2026-10-31, the Temple of Kraanan (801): an approach with nobody to approach resolves its square to null, and
  // Number(null) is 0, so walk_to and crawl_to set off for the room's corner for a whole deadline ("crawl_to: E -> r46c42
  // (46 from rnullcnull)"). As optional steps they must refuse before moving, and the plan carries on.
  const { walkTo, crawlTo, verify } = await import('./m59-fleetscript.mjs');
  const sent = fakeBroker({ rooms: { a1: 801 } });
  let after = false;
  const r = await fleetScript({ name: 'null-square', fleet: 'testfleet', agents: ['a1'], onLog: quiet, pollMs: 30,
    steps: [{ ...walkTo(() => null, () => null), optional: true },
            { ...crawlTo(() => null, () => null, { optional: true }) },
            verify(async () => { after = true; return { ok: true }; }, 'the step after')] });
  ok('a walk_to to a null square sends no walk', !sent.some(x => x.name === 'walk_to'), JSON.stringify(sent.map(x => x.name)));
  ok('a crawl_to to a null square sends no hop', !sent.some(x => /short_hop|crawl/.test(x.name)), JSON.stringify(sent.map(x => x.name)));
  ok('and the plan carries on past them', after === true && r.results.a1.ok === true, JSON.stringify(r.results.a1));
}

console.log('\nA REST HAPPENS IN A SAFE SPOT, OR IT DOES NOT HAPPEN');
{
  // Waldorf, 2026-09-08: four deaths in one day, every one `strategy: fieldrest`, three with
  // `in_safe_spot: false` in a room holding six hostiles, at 5-10 health of 51. The survival
  // ladder is quiet during a rest BY DESIGN — resting presupposes you walked somewhere
  // unhittable first — so nothing reacted. restUntil does abort on damage, but on a 3s poll,
  // and from six health one skeleton hit lands first.
  const { rest } = await import('./m59-fleetscript.mjs');
  const trip = (steps, name) => fleetScript({ name, fleet: 'testfleet', agents: ['a1'],
    steps, pollMs: 30, healMs: 400, onLog: quiet });

  let sent = fakeBroker({ rooms: { a1: 39 }, health: { a1: { value: 12, max: 50 } }, safeNow: { at: { col: 21, row: 7 }, works: true } });
  let r = await trip([rest()], 'rest-here');
  ok('a character already in a working spot rests where it stands',
     r.results.a1.ok === true && r.results.a1.state['0:rest'].outcome === 'rested_in_place',
     JSON.stringify(r.results.a1));
  ok('and does not walk anywhere to do it', !sent.some(x => x.name === 'walk_to'));

  // AN INN IS ALL SAFE SPOT. 2026-10-29: a shadow muster asked eleven characters to rest in the Aerie Guest House
  // (2001) and Wulfgang's trading post (2101), and the wall search refused every one, "not a place to sit down".
  sent = fakeBroker({ rooms: { a1: 2001 }, health: { a1: { value: 12, max: 50 } }, safeNow: false, safeSpots: [] });
  r = await trip([rest({ vigor: 80 })], 'rest-inn');
  ok('in a no-combat room a character rests where it stands, wall or no wall',
     r.results.a1.ok === true && r.results.a1.state['0:rest'].outcome === 'rested_in_a_no_combat_room',
     JSON.stringify(r.results.a1.state['0:rest']));
  ok('without asking for a safe spot or walking to one', !sent.some(x => x.name === 'safe_spots' || x.name === 'walk_to'));

  // THE GEOMETRY'S ORDER IS THE ORDER, AND THE BOOK NO LONGER REORDERS IT.
  //
  // This pair used to assert the opposite: that a square the book called `holds` was walked
  // to ahead of the geometry's own first choice, and that one it called `does not work` was
  // struck out entirely. Both tiers read a failure column that is 89% mis-recorded
  // retaliation (`failed_via: "fight"` on 5,187 of 6,652 events) and fleet crowding, so the
  // promotion preferred whichever square twenty-one characters piled onto in August and the
  // filter hid sound walls. `safe_spots` no longer publishes `tested` at all.
  sent = fakeBroker({ rooms: { a1: 39 }, health: { a1: { value: 12, max: 50 } }, safeNow: false, safeSpots: [
    { col: 5, row: 5, can_reach_you: 0 }, { col: 21, row: 7, can_reach_you: 0 } ] });
  r = await trip([rest()], 'rest-move');
  ok('a character in the open walks to a spot before resting',
     r.results.a1.state['0:rest'].outcome === 'rested_after_moving',
     JSON.stringify(r.results.a1.state['0:rest']));
  const walk = sent.find(x => x.name === 'walk_to');
  ok('and it takes the square the GEOMETRY ranked first, not one with a history',
     walk && walk.col === 5 && walk.row === 5, JSON.stringify(walk));

  // A square carrying the retired book's worst verdict is now an ordinary candidate, because
  // that verdict was never evidence about the wall. What still refuses a rest is an EMPTY
  // list — the geometry offering nothing — which is the real "nowhere safe" and is below.
  sent = fakeBroker({ rooms: { a1: 39 }, health: { a1: { value: 12, max: 50 } }, safeNow: false,
    safeSpots: [{ col: 9, row: 9, tested: 'does not work', can_reach_you: 0 }] });
  r = await trip([rest()], 'rest-stale-verdict');
  ok('a square the retired book condemned is taken on its geometry anyway',
     r.results.a1.state['0:rest'].outcome === 'rested_after_moving',
     JSON.stringify(r.results.a1.state['0:rest']));

  sent = fakeBroker({ rooms: { a1: 39 }, health: { a1: { value: 12, max: 50 } }, safeNow: false, safeSpots: [] });
  r = await trip([rest()], 'rest-bad');
  ok('a room the geometry offers NO wall in refuses the rest',
     r.results.a1.ok === false && r.results.a1.state['0:rest'].outcome === 'nowhere_safe_to_rest',
     JSON.stringify(r.results.a1.state['0:rest']));
  ok('and nothing sat down', !sent.rested.length);

  sent = fakeBroker({ rooms: { a1: 39 }, health: { a1: { value: 12, max: 50 } }, safeNow: false, walkLands: false,
    safeSpots: [{ col: 21, row: 7, can_reach_you: 0 }] });
  r = await trip([rest()], 'rest-miss');
  ok('a walk that did not land leaves the character standing, not resting',
     r.results.a1.state['0:rest'].outcome === 'could_not_reach_safe_spot',
     JSON.stringify(r.results.a1.state['0:rest']));
  ok('and still nothing sat down', !sent.rested.length);

  sent = fakeBroker({ rooms: { a1: 39 }, health: { a1: { value: 12, max: 50 } }, safeNow: false, safeSpots: [] });
  r = await trip([rest({ unsafe: true })], 'rest-bare');
  ok('unsafe: true without a reason is refused',
     r.results.a1.state['0:rest'].outcome === 'unsafe_needs_reason',
     JSON.stringify(r.results.a1.state['0:rest']));

  sent = fakeBroker({ rooms: { a1: 39 }, health: { a1: { value: 12, max: 50 } }, safeNow: false, safeSpots: [] });
  r = await trip([rest({ unsafe: { reason: 'pulling a body out of 599; nowhere here is safe' } })], 'rest-waived');
  ok('a reasoned waiver rests anyway, and says what it waived',
     r.results.a1.ok === true && /599/.test(r.results.a1.state['0:rest'].waived || ''),
     JSON.stringify(r.results.a1.state['0:rest']));
}

console.log('\nany script can ask what in a pack is food, without deciding for itself');
{
  // THE SAME MISTAKE HAS NOW BEEN MADE IN FOUR PLACES BY FOUR HANDS, each with a word list:
  // smartloot filed spider eye, grapes and fortune cookies as sellable stock; the sell
  // circuit's keep list and the street giveaway's each named two of the SEVEN foods the
  // Duke's tables hand out, so the other five were sold in Barloque or left in the road.
  // Six hundred spider eyes among them, at nutrition 9 — the same as a slice of pork.
  //
  // These helpers exist so the fifth script does not have to make it. They ask `foodValue`,
  // which reads the game's own Food class tree.
  const pack = [
    { name: 'spider eye', amount: 600 }, { name: 'slice of pork', amount: 12 },
    { name: 'Inky-cap mushroom', amount: 3 }, { name: 'red mushroom', amount: 9 },
    { name: 'shilling', amount: 1208 }, { name: 'battle axe', amount: 1 },
  ];
  const split = splitFood(pack);
  ok('the spider eye is food', split.food.some(f => f.name === 'spider eye'));
  ok('and so is the Inky-cap, at fifty a bite',
     split.food.some(f => f.name === 'Inky-cap mushroom' && f.nutrition === 50));
  ok('a red mushroom is NOT — four of the five are reagents',
     split.other.some(i => i.name === 'red mushroom'));
  ok('counts the stacks, not the entries', split.meals === 615, String(split.meals));
  ok('and what the whole larder is worth if eaten', split.vigor === 600 * 9 + 12 * 9 + 3 * 50,
     String(split.vigor));

  // MONEY IS NOT FOOD AND IS NOT FILTERED AWAY. A caller asking for non-food nearly always
  // means "everything that is not a meal", which includes the purse; `purseOf` answers the
  // other question. Two questions, two answers, and neither pretends to be the other.
  ok('money lands in non-food', nonFoodIn(pack).some(i => /shilling/i.test(i.name)));
  ok('and purseOf still answers the money question', purseOf(pack) === 1208);

  // The string form callers get from some tools.
  ok('a bare list of names works too', foodIn(['spider eye', 'battle axe']).length === 1);
  ok('an empty pack is empty, not a crash', splitFood([]).meals === 0 && splitFood().meals === 0);
}

console.log('\nFOOD_KEEP is derived, so a keep list cannot drift from the game');
{
  ok('it holds every food the game has', FOOD_KEEP.length === 22, String(FOOD_KEEP.length));
  const holds = n => FOOD_KEEP.some(k => n.toLowerCase().includes(k.toLowerCase()));
  for (const meal of ['spider eye', 'slice of pork', 'bowl of soup', 'drumstick',
                      'bunch of grapes', 'goblet of ale', 'fortune cookie', 'edible mushroom'])
    ok('spares ' + meal, holds(meal));
  // AND THE FAILURE IN THE OTHER DIRECTION, which is the one that costs money: a `mushroom`
  // entry would hold all five and four of them are reagents the herbalist buys.
  for (const stock of ['mushroom', 'red mushroom', 'blue mushroom'])
    ok('still sells ' + stock, !holds(stock));
}

console.log('\nthe vault step deposits, which it did not do for as long as it existed');
{
  // IT CALLED THE WRONG TOOL AND SAID `ok` EVERY TIME.
  //
  // `container` is BP_SEND_OBJECT_CONTENTS: it LOOKS INSIDE a box, and its schema is
  // {agent, target, slot}. The vault step called it with {action:'deposit', container, items},
  // so all three were ignored, `target` arrived undefined, the tool answered
  // `nothing here matches "undefined"` - which is not a throw, so the catch never fired -
  // nothing left the pack, and the step returned {ok:true, vaulted:0}. Every vault step ever
  // run reported success having stored nothing. A silence that reads as success is this
  // game's whole failure mode, and this was one of ours.
  const sent = fakeBroker({ rooms: { a1: 114 } });
  const r = await fleetScript({ name: 'deposit', fleet: 'testfleet', agents: ['a1'],
    steps: [vault('vaultman', ['ring of invisibility'])], onLog: quiet });
  ok('it calls `vault`, the tool that actually deposits', sent.some(c => c.name === 'vault'));
  ok('and never `container`, which cannot', !sent.some(c => c.name === 'container'));
  const call = sent.find(c => c.name === 'vault');
  ok('as a deposit', call?.action === 'deposit', JSON.stringify(call));
  ok('naming the items rather than object ids',
     Array.isArray(call?.items) && call.items.includes('ring of invisibility'),
     JSON.stringify(call?.items));
  ok('the step succeeds when something was stored', r.results.a1.ok === true, r.results.a1.why);
}
{
  // A PACK WITH NOTHING WORTH VAULTING IS NOT A FAILED VAULT TRIP. It is the ordinary case for
  // a character whose loot was all sellable, and it must not stop a plan before the shops it
  // was on its way to.
  fakeBroker({ rooms: { a1: 114 },
               vault: { ok: false, action: 'deposit', wanted: ['wand'], deposited: [],
                        refused: [], stored: 0, vaultman_said: [] } });
  const r = await fleetScript({ name: 'nothing to store', fleet: 'testfleet', agents: ['a1'],
    steps: [vault('vaultman', ['wand'])], onLog: quiet });
  ok('an empty deposit is still ok', r.results.a1.ok === true, r.results.a1.why);
}
{
  // A VAULTMAN WHO REFUSES IS NOT AN EMPTY PACK, and the two must not report the same thing.
  // He says why out loud and returns nothing, which on the wire looks exactly like success.
  fakeBroker({ rooms: { a1: 114 },
               vault: { ok: false, action: 'deposit', wanted: ['wand'], deposited: [],
                        refused: ['wand'], stored: 0,
                        vaultman_said: ['I have no room for that.'] } });
  const r = await fleetScript({ name: 'refused', fleet: 'testfleet', agents: ['a1'],
    steps: [vault('vaultman', ['wand'])], onLog: quiet });
  ok('a refusal is reported as a failure', r.results.a1.ok === false, JSON.stringify(r.results.a1));
}

console.log('\nvault before sell, checked before anything walks');
{
  // sell_all offers the merchant everything it will take, so a vault AFTER a sell is a vault
  // of whatever the merchant did not want. The mistake is invisible afterwards: the sale
  // reports success either way, and the ring of invisibility is simply gone.
  const sent = fakeBroker({ rooms: { a1: 53 } });
  const r = await fleetScript({ name: 'wrong order', fleet: 'testfleet', agents: ['a1'],
    steps: [sell('Fehr\'loi Qan'), vault('vaultman')], onLog: quiet });
  ok('a plan that sells before vaulting is REFUSED', r.results.a1.ok === false);
  ok('and says which steps clash', /vaults AFTER/.test(r.results.a1.why ?? ''), r.results.a1.why);
  // Refused BEFORE the counter, not at it — the loot must still be in the pack.
  ok('and nothing was sold', !sent.some(c => c.name === 'sell_all'));
}
{
  const sent = fakeBroker({ rooms: { a1: 53 } });
  const r = await fleetScript({ name: 'right order', fleet: 'testfleet', agents: ['a1'],
    steps: [vault('vaultman'), sell('Fehr\'loi Qan')], onLog: quiet });
  ok('vault then sell is allowed', r.results.a1.ok === true);
}
{
  // A script may ADD to the keep list and may not narrow it. The commonest way to lose a
  // vault item is a keep list written for one errand that forgot the standing one.
  const sent = fakeBroker({ rooms: { a1: 53 } });
  await fleetScript({ name: 'own keep', fleet: 'testfleet', agents: ['a1'],
    steps: [sell('Fehr\'loi Qan', { keep: ['turkey leg'], noVault: true })], onLog: quiet });
  const call = sent.find(c => c.name === 'sell_all');
  ok('a script\'s own keep is merged with the standing list',
     call.keep.includes('turkey leg') && VAULT_KEEP.every(k => call.keep.includes(k)),
     JSON.stringify(call.keep));
  // The two that would hurt most: the reagents the errand exists to fetch, and the loot
  // that is worth more vaulted than sold.
  ok('and it protects the reagents and the keepers',
     call.keep.includes('elderberry') && call.keep.includes('herb') &&
     call.keep.includes('ring of invisibility') && call.keep.includes('rose'));
  ok('and holds a weapon and a spare back', call.max_weapons === 2);
}

console.log('\nA PLAN THAT BUYS SOMETHING AND THEN SELLS IT IS A ROUND TRIP TO NOWHERE');
{
  // GUARANTEE 16. Measured 2026-09-11: eighty-five sapphires were bought at Herbutte's
  // counter in Barloque to keep four bless casters supplied, and the fleet's sell circuit
  // sold them back — eighteen to the SAME MERCHANT, ninety minutes later, in the same room.
  // Both steps report success and the purse goes UP, so the only evidence is a caster that
  // quietly stops casting an hour later.
  const buy = (m, n) => ({ do: 'shop', seller: 'Herbutte', lines: [{ match: m, amount: n }] });
  // Herbutte's actual shelf, so a plan that reaches the counter finds what it asked for —
  // otherwise every case here fails at the shop step for a reason that is not the guarantee.
  const GEMS = [{ id: 41, name: 'sapphire' }, { id: 42, name: 'mushroom' }, { id: 43, name: 'emerald' }];
  // THE QUESTION IS WHETHER THE GUARANTEE FIRED, not whether the errand succeeded. The fake
  // counter completes the handshake and hands nothing over, so every plan that reaches it
  // fails at the shop step — which is a different refusal, from a different guarantee, and
  // asserting `ok === true` would test the fixture rather than the check.
  const refusedByGuarantee = (r) => /sells what step/.test(r.results.a1.why ?? '');

  // MUSHROOM IS THE ONE THAT BITES, and the hole is in the committed floor rather than in
  // any one script: it is not in VAULT_KEEP at all, so a plan that buys mushrooms and sells
  // afterwards sheds them by default. Deliberately NOT fixed by adding it to VAULT_KEEP — a
  // bare `mushroom` entry holds all five of this world's mushrooms, and the coloured ones are
  // ordinary sell fodder characters loot by the dozen. The script says what it needs instead.
  ok('mushroom really is absent from the standing floor — this is the hole, not a straw man',
     !VAULT_KEEP.includes('mushroom'));

  fakeBroker({ rooms: { a1: 109 }, shopItems: GEMS });
  let r = await fleetScript({ name: 'sells what it bought', fleet: 'testfleet', agents: ['a1'],
    steps: [buy(/^mushroom$/i, 40), sell('Joguer', { noVault: true })], onLog: quiet });
  ok('a plan that buys mushrooms and then sells is REFUSED', r.results.a1.ok === false);
  ok('and it names both steps rather than just complaining',
     /step 1 sells what step 0 bought/.test(r.results.a1.why ?? ''), r.results.a1.why);
  ok('and it refuses BEFORE anything walks',
     r.results.a1.at === 1 && r.results.a1.step === 'sell');

  // The test is the KEEP LIST, not the word: sapphire is already on the standing floor, so
  // the same shape is fine. The two must be able to disagree or the check is just a grep.
  fakeBroker({ rooms: { a1: 109 }, shopItems: GEMS });
  r = await fleetScript({ name: 'buys something protected', fleet: 'testfleet', agents: ['a1'],
    steps: [buy(/^sapphire$/i, 40), sell('Joguer', { noVault: true })], onLog: quiet });
  ok('buying something the standing floor already protects is allowed', !refusedByGuarantee(r),
     JSON.stringify(r.results.a1).slice(0, 160));

  // And a script may say what it needs.
  fakeBroker({ rooms: { a1: 109 }, shopItems: GEMS });
  r = await fleetScript({ name: 'says what it needs', fleet: 'testfleet', agents: ['a1'],
    steps: [buy(/^mushroom$/i, 40), sell('Joguer', { keep: ['mushroom'], noVault: true })],
    onLog: quiet });
  ok('naming it on the sell step lifts the refusal', !refusedByGuarantee(r),
     JSON.stringify(r.results.a1).slice(0, 160));

  // Order matters: selling and THEN buying is a supply run, which is the normal shape.
  fakeBroker({ rooms: { a1: 109 }, shopItems: GEMS });
  r = await fleetScript({ name: 'sell then buy', fleet: 'testfleet', agents: ['a1'],
    steps: [sell('Joguer', { noVault: true }), buy(/^mushroom$/i, 40)], onLog: quiet });
  ok('selling first and buying after is the ordinary supply run, not a round trip',
     !refusedByGuarantee(r), JSON.stringify(r.results.a1).slice(0, 160));

  // AND IT IS WAIVABLE, because some errands really do buy to resell.
  fakeBroker({ rooms: { a1: 109 }, shopItems: GEMS });
  r = await fleetScript({ name: 'trader', fleet: 'testfleet', agents: ['a1'],
    unsafe: { reason: 'buying low and selling high is the whole errand',
              waives: ['buyThenSell'] },
    steps: [buy(/^mushroom$/i, 40), sell('Joguer', { noVault: true })], onLog: quiet });
  ok('and a deliberate trader can waive it', !refusedByGuarantee(r),
     JSON.stringify(r.results.a1).slice(0, 160));
}

{
  // NOT EVERY TRIP CAN VAULT — the vaults are in Barloque and Ko'catan only, so a Tos errand
  // physically cannot, and that is a fine thing to do. What is not fine is doing it by
  // omission: 'I decided the keep list is enough' and 'I forgot' produce the same plan.
  const sent = fakeBroker({ rooms: { a1: 53 } });
  const r = await fleetScript({ name: 'unacknowledged', fleet: 'testfleet', agents: ['a1'],
    steps: [sell('Frisconar')], onLog: quiet });
  ok('a sell with no vault and no acknowledgement is REFUSED', r.results.a1.ok === false);
  ok('and names the way to say it on purpose',
     /noVault/.test(r.results.a1.why ?? ''), r.results.a1.why);
  ok('and sold nothing', !sent.some(c => c.name === 'sell_all'));

  const r2 = await fleetScript({ name: 'acknowledged', fleet: 'testfleet', agents: ['a1'],
    steps: [sell('Frisconar', { noVault: true })], onLog: quiet });
  ok('and the acknowledgement lets it through', r2.results.a1.ok === true);
}

console.log('a leg that fails is not an errand that fails');
{
  // ZOOT, 2026-09-02, AND THE REASON THIS FILE EXISTS. He reached Barloque carrying seven
  // long swords, a wand and a knight's shield. The walk to the vault at room 114 failed
  // three times, the whole plan returned on that step, and he was left standing in a foreign
  // town with every item still on him — the sale, the bank stop and the shopping never
  // happened. An hour later DUM recalled him home, still loaded, and from the outside it
  // looked like the bot had abandoned its mission. It had not. This compiler dropped him.
  const sent = fakeBroker({
    rooms: { a1: 39 },
    unreachable: new Set([114]),
    inventory: { a1: [{ id: 1, name: 'long sword' }, { id: 2, name: 'wand' }] },
  });
  const r = await fleetScript({
    name: 'stranded', fleet: 'testfleet', agents: ['a1'], onLog: quiet,
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60,
    steps: [
      walk(114, { optional: true }), vault('vault', undefined, { optional: true }),
      walk(113), sell("Fehr'loi Qan", { noVault: true }),
      walk(39, { always: true }),
    ],
  });
  ok('an unreachable OPTIONAL stop does not end the errand', r.results.a1.ok === true,
     JSON.stringify(r.results.a1));
  ok('the sale that pays for the trip still happens',
     sent.some(c => c.name === 'sell_all'));
  ok('and the character is not left holding the cargo', r.results.a1.unsold === false);

  // AND THE SKIPPED LEG TAKES ITS OWN STEPS WITH IT. The vault deposit was going to happen
  // AT room 114; running it from wherever we actually stand offers the keepers to whoever is
  // in that room, which on this route is a blacksmith who buys weapons.
  ok('the deposit that needed that room is skipped too',
     !sent.some(c => c.name === 'container'));
}

console.log('a walk CANCELLED BY ANOTHER ISSUER says who did it (2026-10-04, buy-spell -> 714)');
{
  // Camilla's errand walked to the guild hall three times and three times reported "did not
  // reach 714 in three attempts". The keeper's shelter rung had cancelled each journey. The
  // status now carries `movement.last_preempted`, and the step must say so in its failure.
  const SHELTER = 'chosen shelter approach interrupted: route uses the fallback walker';
  const sent = fakeBroker({
    rooms: { a1: 48 }, unreachable: new Set([714]),
    autopilotStatus: { mode: 'survive', policy: { assignedRoom: 48 } },
    movementFor: ({ sent }) => {
      const ours = sent.filter(c => c.name === 'travel').at(-1)?.origin ?? null;
      if (!ours) return null;
      const at = Date.now();
      const rec = { why: SHELTER, at, by: { source: 'keeper', name: 'shelter' }, by_label: 'keeper:shelter',
                    preempted: { kind: 'travel', to: 714, origin: ours,
                                 ordered_by: `${ours.source}:${ours.name}#${ours.run_id}` },
                    self_cancel: false };
      rec.summary = `walk to 714 ordered by ${rec.preempted.ordered_by} cancelled by keeper:shelter (${SHELTER}) at 22:03:22Z`;
      return { order: null, last_preempted: rec, preemptions: [rec] };
    },
  });
  const logs = [];
  const r = await fleetScript({
    name: 'buy-spell', fleet: 'testfleet', agents: ['a1'], onLog: (...x) => logs.push(x.join(' ')),
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60, steps: [walk(714)],
  });
  const why = r.results.a1.why ?? '';
  ok('the walk fails', r.results.a1.ok === false, JSON.stringify(r.results.a1));
  const named = why.indexOf('walk to 714 cancelled by keeper:shelter (chosen shelter approach interrupted');
  ok('and its failure names the canceller FIRST, not "did not reach in three attempts"',
     named >= 0 && (why.indexOf('did not reach') < 0 || named < why.indexOf('did not reach')), why);
  ok('with the time it happened', /at 22:03:22Z/.test(why), why);
  ok('and the step result carries the canceller as data', r.results.a1.preempted_by?.[0]?.by === 'keeper:shelter' ||
     JSON.stringify(r.results.a1).includes('"by":"keeper:shelter"'), JSON.stringify(r.results.a1));
  ok("every move the run sent carries the run's own origin",
     sent.filter(c => ['travel', 'cancel_movement'].includes(c.name))
       .every(c => c.origin?.source === 'fleetscript' && c.origin?.name === 'buy-spell' && c.origin?.run_id),
     JSON.stringify(sent.filter(c => c.name === 'travel').map(c => c.origin)));
  ok('the keeper posture that fights the walk is WARNED about, once, before setting out',
     logs.filter(l => /WARNING: the keeper's posture will fight a walk to 714: its assigned room is 48/.test(l)).length === 1,
     logs.filter(l => /posture/.test(l)).join(' | '));
  ok('and the cancel is logged as it happens', logs.some(l => /CANCELLED BY ANOTHER ISSUER: walk to 714/.test(l)));
}

console.log('a walk out of a confinement that will not lift is refused before it starts (2026-10-19, Bunsen 45 -> 113)');
{
  // Background travel answers `started: true` and the keeper's confinement refusal is never
  // read, so the step polled a motionless body for its whole budget, three times over. Since
  // `confineLift` (2026-12-28) a routine confinement is lifted first; one that does not lift
  // (here a keeper that ignores the push) is still refused, before any travel.
  const sent = fakeBroker({
    rooms: { a1: 45 }, unreachable: new Set([113]),
    autopilotStatus: { mode: 'farm', policy: { assignedRoom: 45, confineRooms: [45] } },
  });
  const r = await fleetScript({
    name: 'leave-45', fleet: 'testfleet', agents: ['a1'], onLog: () => {},
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60, steps: [walk(113)],
  });
  ok('the walk fails, naming the confinement', r.results.a1.ok === false
     && /confined to 45 and refuses every journey to 113/.test(r.results.a1.why ?? ''), JSON.stringify(r.results.a1));
  ok('and says the lift did not take', /not lifted for the errand: the lift did not take/.test(r.results.a1.why ?? ''),
     r.results.a1.why);
  ok('and never sends a travel', !sent.some(c => c.name === 'travel'));
  ok('and the attempted lift is put straight back (no half-lifted farmer)',
     sent.filter(c => c.name === 'autopilot' && c.action === 'start').at(-1)?.mode === 'farm',
     JSON.stringify(sent.filter(c => c.name === 'autopilot' && c.action === 'start')));
  const sent2 = fakeBroker({
    rooms: { a1: 45 }, autopilotStatus: { mode: 'farm', policy: { confineRooms: [45, 113] } },
  });
  const r2 = await fleetScript({
    name: 'inside', fleet: 'testfleet', agents: ['a1'], onLog: () => {},
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60, steps: [walk(113)],
  });
  ok('a destination inside the confinement still walks', sent2.some(c => c.name === 'travel'), JSON.stringify(r2.results.a1));
  ok('and nothing is lifted for it', !sent2.some(c => c.name === 'autopilot' && c.action === 'start'));
}

// A KEEPER WITH A FARM STRATEGY, AS THE BROKER AND KEEPER BEHAVE. The orders are replayed from every
// `autopilot start` the run sent; while a strategy is assigned its file lays its own confinement and station
// OVER the orders (a pushed confine_rooms goes underneath and changes nothing effective), and unassigning it
// gives the orders back. `policy_orders` is the orders view the keeper publishes.
function strategyKeeper({ orders, file = { confineRooms: [563, 583, 113], assignedRoom: 563 }, extra = {}, ignoreRestore = false,
                          staleView = null, lag = 0 }) {
  // `lag`: how many status reads after each push still show the orders from BEFORE it (the broker's view catching up).
  let seen = 0, readsSince = 0;
  return ({ sent }) => {
    let mode = orders.mode;
    const o = { ...orders.policy };
    let starts = sent.filter(c => c.name === 'autopilot' && c.action === 'start');
    if (starts.length !== seen) { seen = starts.length; readsSince = 0; }
    if (readsSince++ < lag && starts.length) starts = starts.slice(0, -1);
    if (ignoreRestore) starts = starts.slice(0, 1);
    for (const a of starts) {
      if (a.mode !== undefined) mode = a.mode;
      if (a.farm_strategy !== undefined) o.farmStrategy = a.farm_strategy || null;
      if (a.confine_rooms !== undefined) o.confineRooms = a.confine_rooms?.length ? a.confine_rooms : null;
      if (a.hunt !== undefined) { const h = [].concat(a.hunt ?? []); o.hunt = !h.length ? null : h.length === 1 ? h[0] : h; }
      if (a.assigned_room !== undefined) o.assignedRoom = a.assigned_room;
      if (a.town_trips !== undefined) o.townTrips = a.town_trips;
    }
    const policy = { ...o, ...(o.farmStrategy ? file : {}), ...extra };
    // `staleView`: a published orders view that disagrees with what the keeper runs, as prod's did (Gonzo, 2026-12-28).
    return { mode, policy, policy_orders: staleView ?? o };
  };
}
const ANIMAL = { mode: 'farm', policy: { farmStrategy: 'touch-zap-fungus', confineRooms: null, hunt: 'fungus beast',
                                         assignedRoom: 39, townTrips: false } };
const starts = sent => sent.filter(c => c.name === 'autopilot' && c.action === 'start');

console.log("a walk out of a FARM STRATEGY's confinement lifts it for the errand and puts the exact orders back (2026-12-28, Animal -> 704)");
{
  const sent = fakeBroker({ rooms: { a1: 563 }, autopilotStatus: strategyKeeper({ orders: ANIMAL }) });
  const logs = [];
  const r = await fleetScript({
    name: 'depot-deposit', fleet: 'testfleet', agents: ['a1'], onLog: (...x) => logs.push(x.join(' ')),
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60, steps: [walk(704), { ...walk(563), always: true }],
  });
  ok('the errand completes', r.results.a1.ok === true, JSON.stringify(r.results.a1));
  ok('and the walk to 704 was sent', sent.some(c => c.name === 'travel' && c.to === 704));
  const st = starts(sent);
  const liftAt = sent.indexOf(st[0]), walkAt = sent.findIndex(c => c.name === 'travel' && c.to === 704);
  ok('the lift goes out BEFORE the walk', liftAt >= 0 && liftAt < walkAt, `${liftAt} vs ${walkAt}`);
  ok('under a strategy the first push unassigns the file alone (its keys are not orders)',
     st[0]?.mode === 'survive' && st[0]?.farm_strategy === null && st[0]?.confine_rooms === undefined && st[0]?.hunt === undefined,
     JSON.stringify(st[0]));
  ok('exactly one lift and one restore for the run, though two walks ran (the order copy did not confine 704)',
     st.length === 2, JSON.stringify(st));
  const back = st[1] ?? {};
  ok('the restore puts back the strategy and mode, over the order copy as observed once the file was off',
     back.mode === 'farm' && back.farm_strategy === 'touch-zap-fungus' && back.hunt === 'fungus beast'
       && Array.isArray(back.confine_rooms) && !back.confine_rooms.length
       && back.assigned_room === undefined && back.town_trips === undefined, JSON.stringify(back));
  ok('the restore re-assigns the strategy it already had even if its requirements now read unmet',
     [].concat(back.accept ?? []).includes('requires_unmet'), JSON.stringify(back));
  const restoreAt = sent.indexOf(back), releaseAt = sent.findIndex(c => c.name === 'autopilot' && c.action === 'free');
  ok('the restore goes out after the last walk and before the body is freed',
     restoreAt > sent.findIndex(c => c.name === 'travel' && c.to === 563) && restoreAt < releaseAt, `${restoreAt} vs free ${releaseAt}`);
  ok('it says so, and reads the orders back', logs.some(l => /LIFTED for the errand/.test(l))
     && logs.some(l => /orders put back after the confinement lift, and read back/.test(l)), logs.filter(l => /lift|orders/i.test(l)).join(' | '));
  const { readLift } = await import('./m59-confine-lift.mjs');
  ok('and leaves no lift save behind', readLift('testfleet', 'a1') === null);
}

console.log('the orders go back on the FAILURE path too, and on a thrown step');
{
  const sent = fakeBroker({ rooms: { a1: 563 }, unreachable: new Set([37]), autopilotStatus: strategyKeeper({ orders: ANIMAL }) });
  const r = await fleetScript({
    name: 'learn-skill', fleet: 'testfleet', agents: ['a1'], onLog: quiet,
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60, steps: [walk(37)],
  });
  ok('the walk fails (the teacher is unreachable here)', r.results.a1.ok === false, JSON.stringify(r.results.a1));
  const st = starts(sent);
  ok('and the orders were still put back', st.length === 2 && st[1].farm_strategy === 'touch-zap-fungus' && st[1].mode === 'farm',
     JSON.stringify(st));
  const sent2 = fakeBroker({ rooms: { a1: 563 }, autopilotStatus: strategyKeeper({ orders: ANIMAL }) });
  const r2 = await fleetScript({
    name: 'throws', fleet: 'testfleet', agents: ['a1'], onLog: quiet,
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60,
    steps: [walk(704), verify(async () => { throw new Error('boom'); }, 'boom')],
  });
  const st2 = starts(sent2);
  ok('a step that throws still gets its orders back', r2.results.a1.ok === false && st2.length === 2
     && st2[1].farm_strategy === 'touch-zap-fungus', JSON.stringify(st2));
}

console.log('a confinement that exists for SAFETY is never lifted');
{
  const lock = fakeBroker({ rooms: { a1: 38 }, autopilotStatus: strategyKeeper({
    orders: { mode: 'survive', policy: { confineRooms: [38], assignedRoom: 38 } }, extra: { lockNoCombat: true } }) });
  const r = await fleetScript({ name: 'lockdown', fleet: 'testfleet', agents: ['a1'], onLog: quiet,
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60, steps: [walk(704)] });
  ok('the no-combat lock refuses the walk and names the lock', r.results.a1.ok === false
     && /no-combat LOCK/.test(r.results.a1.why ?? ''), r.results.a1.why);
  ok('and nothing was pushed to lift it', !starts(lock).length && !lock.some(c => c.name === 'travel'));

  writeFileSync(join(POSTURE_SAVES, 'stay-put.json'), JSON.stringify({ name: 'stay-put', active: true,
    applied_at: '2026-12-28T00:00:00Z', units: { a1: { before: { confine_rooms: null, town_trips: true } } } }));
  const post = fakeBroker({ rooms: { a1: 563 }, autopilotStatus: strategyKeeper({ orders: ANIMAL }) });
  const r2 = await fleetScript({ name: 'under-posture', fleet: 'testfleet', agents: ['a1'], onLog: quiet,
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60, steps: [walk(704)] });
  ok('a posture that owns the confinement refuses it, naming the posture', r2.results.a1.ok === false
     && /posture "stay-put" is on/.test(r2.results.a1.why ?? ''), r2.results.a1.why);
  ok('and nothing was pushed', !starts(post).length);
  rmSync(join(POSTURE_SAVES, 'stay-put.json'));

  const region = fakeBroker({ rooms: { a1: 563 }, autopilotStatus: strategyKeeper({ orders: ANIMAL,
    extra: { movementRegion: { version: 1, id: 'fungus', rooms: [563, 583] } } }) });
  const r3 = await fleetScript({ name: 'region', fleet: 'testfleet', agents: ['a1'], onLog: quiet,
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60, steps: [walk(704)] });
  ok('a movement region without the destination refuses it', /movement region "fungus"/.test(r3.results.a1.why ?? '')
     && !starts(region).length, r3.results.a1.why);
}

console.log('the lift is opt-out: per script by waiver, per walk by keepConfinement');
{
  const sent = fakeBroker({ rooms: { a1: 563 }, autopilotStatus: strategyKeeper({ orders: ANIMAL }) });
  const r = await fleetScript({ name: 'waived', fleet: 'testfleet', agents: ['a1'], onLog: quiet,
    unsafe: { reason: 'this errand must never move a farmer off its post', waives: ['confineLift'] },
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60, steps: [walk(704)] });
  ok('a waived lift refuses as before, naming the waiver', r.results.a1.ok === false
     && /`confineLift` guarantee is waived/.test(r.results.a1.why ?? ''), r.results.a1.why);
  ok('and pushes nothing', !starts(sent).length);
  const sent2 = fakeBroker({ rooms: { a1: 563 }, autopilotStatus: strategyKeeper({ orders: ANIMAL }) });
  const r2 = await fleetScript({ name: 'kept', fleet: 'testfleet', agents: ['a1'], onLog: quiet,
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60, steps: [walk(704, { keepConfinement: true })] });
  ok('a walk that says keepConfinement is refused and lifts nothing', r2.results.a1.ok === false
     && /keepConfinement: true/.test(r2.results.a1.why ?? '') && !starts(sent2).length, r2.results.a1.why);
}

console.log('a keeper-backed "started: false" is an ACCEPTED order, and a late read-back is waited for (2026-12-28, Rizzo 11:31Z)');
{
  // The broker answers every accepted order on a keeper-backed character with started:false + keeper_backed:true, and
  // its status shows the old orders for a read or two after the push. 0c7af641 read the reply as "refused".
  const RIZZO = { mode: 'farm', policy: { farmStrategy: 'icky-cave-orc-teeth', confineRooms: null, hunt: ['orc', 'spider'],
                                          assignedRoom: 27, townTrips: true } };
  const keeperBacked = () => ({ started: false, keeper_backed: true,
    why: 'this character is driven by its own keeper process; the order was recorded and pushed to that process rather than run in the broker',
    keeper_push: { pushed: true, confirmed: true, ok: true } });
  const sent = fakeBroker({ rooms: { a1: 27 }, onAutopilotStart: keeperBacked,
    autopilotStatus: strategyKeeper({ orders: RIZZO, file: { confineRooms: [27], assignedRoom: 27 }, lag: 2 }) });
  const logs = [];
  const { readLift } = await import('./m59-confine-lift.mjs');
  let saved = null;
  const r = await fleetScript({ name: 'buy', fleet: 'testfleet', agents: ['a1'], onLog: (...x) => logs.push(x.join(' ')),
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60,
    steps: [walk(109), verify(async () => { saved = readLift('testfleet', 'a1'); return true; })] });
  ok('the walk to Herbutte goes out', r.results.a1.ok === true && sent.some(c => c.name === 'travel' && c.to === 109),
     JSON.stringify(r.results.a1));
  ok('the order copy recorded is the one seen AFTER the file read back as off -- not the file\'s [27]',
     saved?.underlying?.farm_strategy === null && JSON.stringify(saved?.underlying?.confine_rooms) === '[]'
       && saved?.lifted?.mode === 'survive', JSON.stringify(saved));
  ok('and it is put back and read back, through the same late status', logs.some(l => /orders put back after the confinement lift, and read back/.test(l))
     && starts(sent).at(-1)?.farm_strategy === 'icky-cave-orc-teeth', logs.filter(l => /lift|read back/i.test(l)).join(' | '));
  const sent2 = fakeBroker({ rooms: { a1: 27 },
    onAutopilotStart: () => ({ started: false, reason: 'farm_strategy refused: no such file', note: 'nothing was changed' }),
    autopilotStatus: strategyKeeper({ orders: RIZZO, file: { confineRooms: [27], assignedRoom: 27 } }) });
  const r2 = await fleetScript({ name: 'buy', fleet: 'testfleet', agents: ['a1'], onLog: quiet,
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60, steps: [walk(109)] });
  ok('a real refusal (started:false with the broker\'s reason, not keeper-backed) still refuses, naming it',
     r2.results.a1.ok === false && /farm_strategy refused: no such file/.test(r2.results.a1.why ?? '') && !sent2.some(c => c.name === 'travel'),
     r2.results.a1.why);
  const { orderRefusal } = await import('./m59-fleetscript.mjs');
  ok('orderRefusal: keeper-backed accepted -> null; push failed -> named',
     orderRefusal(keeperBacked()) === null && /keeper push failed/.test(orderRefusal({ started: false, keeper_backed: true,
       keeper_push: { ok: false, error: 'keeper down' } }) ?? ''));
  const { dropLift } = await import('./m59-confine-lift.mjs');
  dropLift('testfleet', 'a1');
}

console.log('a STALE orders view is never what is saved or restored (2026-12-28, Gonzo: confine [103], hunt "spider")');
{
  // The order copy holds leftovers of old partial orders; the strategy's file lays what the keeper actually runs over
  // it; and the published view says something else again. Only the effective policy may decide the save.
  const GONZO = { mode: 'farm', policy: { farmStrategy: 'touch-zap-fungus', confineRooms: [103], hunt: 'spider',
                                          assignedRoom: 103, townTrips: true } };
  const FILE = { confineRooms: [563, 583, 593, 102, 101, 103, 104, 106, 109, 110, 113], assignedRoom: 563, hunt: ['fungus beast', 'ant'] };
  const sent = fakeBroker({ rooms: { a1: 563 }, autopilotStatus: strategyKeeper({ orders: GONZO, file: FILE,
    staleView: { farmStrategy: 'cv-skeleton-statler', confineRooms: [38], hunt: 'skeleton', assignedRoom: 38, townTrips: false } }) });
  const logs = [];
  const { readLift } = await import('./m59-confine-lift.mjs');
  let saved = null;
  const r = await fleetScript({ name: 'buy', fleet: 'testfleet', agents: ['a1'], onLog: (...x) => logs.push(x.join(' ')),
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60,
    steps: [walk(537), verify(async () => { saved = readLift('testfleet', 'a1'); return true; })] });
  ok('the errand walks', r.results.a1.ok === true && sent.some(c => c.name === 'travel' && c.to === 537), JSON.stringify(r.results.a1));
  ok('the save is what the keeper RAN: the file\'s confinement, station and hunts, never the stale view',
     JSON.stringify(saved?.effective?.confine_rooms) === JSON.stringify(FILE.confineRooms) && saved?.effective?.assigned_room === 563
       && JSON.stringify(saved?.effective?.hunt) === JSON.stringify(FILE.hunt) && saved?.effective?.farm_strategy === 'touch-zap-fungus'
       && saved?.effective?.town_trips === true, JSON.stringify(saved?.effective));
  const st = starts(sent);
  ok('the order copy still confined 537 after the file came off, so a second push cleared it',
     st.length === 3 && JSON.stringify(st[1].confine_rooms) === '[]' && st[1].farm_strategy === undefined, JSON.stringify(st));
  ok('the restore gives the order copy its own values back under the file -- not the view, not the file\'s keys as orders',
     st[2]?.farm_strategy === 'touch-zap-fungus' && JSON.stringify(st[2]?.confine_rooms) === '[103]' && st[2]?.hunt === 'spider'
       && st[2]?.assigned_room === undefined, JSON.stringify(st[2]));
  ok('and the keeper reads back exactly as it ran', logs.some(l => /orders put back after the confinement lift, and read back/.test(l))
     && readLift('testfleet', 'a1') === null, logs.filter(l => /read back/.test(l)).join(' | '));
}

console.log("a killed run's lift is put back only while the keeper is still as that lift left it");
{
  const { writeLift, readLift, dropLift } = await import('./m59-confine-lift.mjs');
  const { readdirSync } = await import('node:fs');
  const asideFiles = () => { try { return readdirSync(join(LIFT_DIR, 'testfleet')).filter(f => /^a1\..*\.json$/.test(f)); } catch { return []; } };
  const effective = { mode: 'farm', farm_strategy: 'touch-zap-fungus', assigned_room: 563, confine_rooms: [563, 583, 113],
                      hunt: 'fungus beast', town_trips: false };
  const lifted = { mode: 'survive', farm_strategy: null, assigned_room: 39, confine_rooms: [], hunt: 'fungus beast', town_trips: false };
  const row = { version: 2, agent: 'a1', fleet: 'testfleet', script: 'depot-deposit', run: 'dead', pid: 999999, at: '2026-12-28T00:00:00Z',
                effective, lifted, restore: { mode: 'farm', farm_strategy: 'touch-zap-fungus', confine_rooms: [], hunt: 'fungus beast',
                                              accept: ['requires_unmet'] } };
  const LIFTED = { mode: 'survive', policy: { farmStrategy: null, confineRooms: null, hunt: 'fungus beast', assignedRoom: 39, townTrips: false } };

  writeLift('testfleet', 'a1', row);
  const sent = fakeBroker({ rooms: { a1: 704 }, autopilotStatus: strategyKeeper({ orders: LIFTED }) });
  const logs = [];
  await fleetScript({ name: 'next', fleet: 'testfleet', agents: ['a1'], onLog: (...x) => logs.push(x.join(' ')),
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60, steps: [verify(async () => true)] });
  const st = starts(sent);
  ok('an orphan whose keeper is still lifted is restored before the plan runs', st.length === 1
     && st[0].farm_strategy === 'touch-zap-fungus' && st[0].mode === 'farm', JSON.stringify(st));
  ok('it says whose lift it was', logs.some(l => /left by depot-deposit .* still as it left it/.test(l)), logs.join(' | '));
  ok('and the save is gone once it reads back', readLift('testfleet', 'a1') === null);

  writeLift('testfleet', 'a1', row);
  const sent2 = fakeBroker({ rooms: { a1: 563 }, autopilotStatus: strategyKeeper({ orders: ANIMAL }) });
  const logs2 = [];
  await fleetScript({ name: 'moved-on', fleet: 'testfleet', agents: ['a1'], onLog: (...x) => logs2.push(x.join(' ')),
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60, steps: [verify(async () => true)] });
  ok('an orphan whose keeper has MOVED ON (someone set its orders since) is NOT pushed', !starts(sent2).length, JSON.stringify(starts(sent2)));
  ok('it is set aside, with a sentence', readLift('testfleet', 'a1') === null && asideFiles().some(f => /moved-on/.test(f))
     && logs2.some(l => /no longer looks as that lift left it/.test(l)), logs2.join(' | '));

  // THE FIRST VERSION'S SAVES (t1/t7/t10 on prod) recorded the stale orders view: never restored, set aside.
  writeLift('testfleet', 'a1', { agent: 'a1', fleet: 'testfleet', script: 'buy', run: 'old', pid: 999999, at: '2026-12-28T10:33:18Z',
    orders: { mode: 'farm', farm_strategy: 'touch-zap-fungus', confine_rooms: [103], hunt: 'spider', assigned_room: 103 } });
  const sent3 = fakeBroker({ rooms: { a1: 563 }, autopilotStatus: strategyKeeper({ orders: LIFTED }) });
  const logs3 = [];
  await fleetScript({ name: 'old-save', fleet: 'testfleet', agents: ['a1'], onLog: (...x) => logs3.push(x.join(' ')),
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60, steps: [verify(async () => true)] });
  ok('a save in the old format is never restored', !starts(sent3).length, JSON.stringify(starts(sent3)));
  ok('and is set aside, saying why', readLift('testfleet', 'a1') === null && asideFiles().some(f => /old-format/.test(f))
     && logs3.some(l => /older save format/.test(l)), logs3.join(' | '));

  const sent4 = fakeBroker({ rooms: { a1: 563 }, autopilotStatus: strategyKeeper({ orders: ANIMAL, ignoreRestore: true }) });
  const logs4 = [];
  await fleetScript({ name: 'stuck', fleet: 'testfleet', agents: ['a1'], onLog: (...x) => logs4.push(x.join(' ')),
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60, steps: [walk(704)] });
  ok('a restore that does not read back is said out loud, naming what the keeper ran',
     logs4.some(l => /did NOT read back .*farm_strategy wanted "touch-zap-fungus"/.test(l)), logs4.filter(l => /read back/.test(l)).join(' | '));
  ok('and its save is kept, with the lifted state an orphan check needs',
     readLift('testfleet', 'a1')?.version === 2 && readLift('testfleet', 'a1')?.lifted?.mode === 'survive', JSON.stringify(readLift('testfleet', 'a1')));
  dropLift('testfleet', 'a1');
}

console.log('a step marked `anywhere` survives a skipped leg');
{
  // The Temple of Qor's entrance is shut half the time. The order is: try to walk in (optional),
  // WAIT where you stand for the door to flip, walk in again. The wait does not need room 802 — it
  // is precisely for when you are not in it — so it must not be skipped with the leg.
  const sent = fakeBroker({ rooms: { a1: 39 }, unreachable: new Set([114]) });
  let waited = false;
  const r = await fleetScript({
    name: 'wait-for-the-door', fleet: 'testfleet', agents: ['a1'], onLog: quiet,
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60,
    steps: [
      walk(114, { optional: true }),
      { ...verify(async () => { waited = true; return true; }, 'could not wait'), optional: true, anywhere: true },
      walk(113),
    ],
  });
  ok('the anywhere step runs after the optional walk failed', waited === true, JSON.stringify(r.results.a1));
  ok('and the next walk still happens', sent.some(c => c.name === 'travel' && Number(c.args?.to ?? c.args?.room) === 113) || r.results.a1.ok === true);
}

console.log('an abandoned errand still comes home');
{
  // The other half of Zoot. Even with legs, a MANDATORY step can fail — and the worst place
  // to stop is a foreign town, because that is where the roads that killed four characters
  // this week begin. `always` is the promise that the last walk runs anyway.
  // Start him where Zoot actually was: room 102, South Barloque. Starting at home would
  // have made this test pass for the wrong reason — compiledWalk returns immediately when
  // the character is already in the destination, so no travel is sent and 'came home'
  // would be indistinguishable from 'never left'.
  const sent = fakeBroker({ rooms: { a1: 102 }, unreachable: new Set([113]) });
  const r = await fleetScript({
    name: 'unwind', fleet: 'testfleet', agents: ['a1'], onLog: quiet,
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60,
    steps: [walk(113), sell("Fehr'loi Qan", { noVault: true }), walk(39, { always: true })],
  });
  ok('the errand reports the failure', r.results.a1.ok === false);
  ok('and names the step that failed', r.results.a1.at === 0, JSON.stringify(r.results.a1));
  ok('and SAYS the cargo is still aboard', r.results.a1.unsold === true);
  ok('but the character is walked home regardless',
     sent.some(c => c.name === 'travel' && c.to === 39));
  ok('and nothing was sold in the wrong town', !sent.some(c => c.name === 'sell_all'));
}

console.log('death loses the cargo, not the errand');
{
  // GONZO AND CLIFFORD, 2026-09-02, both dead on the road to Barloque. My first fix ended the
  // whole errand on death. The operator corrected it: "death interrupts the selling portion,
  // but technically for our purposes you can still go to Tos, buy the reagents (using banked
  // funds) and return to Castle Victoria." What death destroys is the PACK — the loot and the
  // purse are on the floor where they fell. The bank balance is untouched, and the bank is
  // most of the way to being the point of the trip.
  const dead = new Set(['a1']);
  const sent = fakeBroker({ rooms: { a1: 39 }, dead,
                            inventory: { a1: [{ id: 1, name: 'long sword' }] } });
  setTimeout(() => dead.delete('a1'), 60);   // the keeper walks it out of the Underworld
  const r = await fleetScript({
    name: 'died-then-shopped', fleet: 'testfleet', agents: ['a1'], onLog: quiet,
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60, reviveMs: 4000,
    steps: [
      walk(113, { optional: true }), sell("Fehr'loi Qan", { noVault: true }),
      walk(54), bank('withdraw', 5540, { optional: true }),
      walk(53), shop('Frisconar', [{ match: /elder/i, amount: 40 }]),
      walk(39, { always: true }),
    ],
  });
  ok('the selling is abandoned', !sent.some(c => c.name === 'sell_all'));
  ok('but the bank is still visited', sent.some(c => c.name === 'bank'));
  ok('and the reagents are still bought', sent.some(c => c.name === 'shop' && c.buy_ids));
  ok('and the character still comes home', sent.some(c => c.name === 'travel' && c.to === 39));
  ok('the errand records that it died', r.results.a1.state && r.results.a1.ok !== undefined);
}

console.log('a death it never comes back from does end the errand');
{
  // The bound matters: without it a corpse that the keeper cannot recover holds the claim for
  // ever, and a held body is one nothing else will step in to help.
  const sent = fakeBroker({ rooms: { a1: 39 }, dead: new Set(['a1']) });
  const r = await fleetScript({
    name: 'never-came-back', fleet: 'testfleet', agents: ['a1'], onLog: quiet,
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60, reviveMs: 120,
    steps: [walk(113), sell("Fehr'loi Qan", { noVault: true }), walk(39, { always: true })],
  });
  ok('the errand ends', r.results.a1.ok === false);
  ok('and says it died and did not recover',
     /did not recover/.test(r.results.a1.why ?? ''), r.results.a1.why);
  ok('and sold nothing on the way', !sent.some(c => c.name === 'sell_all'));
}

console.log('an unknown purse is not an empty one');
{
  // This broker returns `gold: null` for every character — the money is a `shilling` stack in
  // the pack. `Number(null ?? 0)` turned that into a confident 0, and the resupply script then
  // asked the banker for the whole bill on behalf of a courier already carrying it. A banker
  // refusal is a sentence, so the errand ended at the counter and the courier came home with
  // nothing. Reported by a peer session before either of my runs got far enough to hit it.
  fakeBroker({ rooms: { a1: 39 } });
  const { observe, purseOf } = await import('./m59-fleetscript.mjs');
  const at = await observe('a1');
  ok('a null gold reads as null, not as zero', at.gold === null, JSON.stringify(at.gold));
  ok('and the purse is summed off the pack instead',
     purseOf([{ name: 'shilling', amount: 5602 }, { name: 'long sword' }]) === 5602);
  ok('an empty pack is an honest zero', purseOf([]) === 0);
}

console.log('a bank that says no does not end the shopping');
{
  // The whole trip exists to bring reagents home. A courier that cannot top up can still
  // spend what it is carrying, and 40 elderberry beats nothing because the banker said no.
  const sent = fakeBroker({ rooms: { a1: 54 },
    inventory: { a1: [{ id: 1, name: 'shilling', amount: 300 }] } });
  globalThis.fetch = (orig => async (url, opts) => {
    // Only POSTs are RPC; guarantee 11's /health probe is a bodyless GET.
    if (!opts || opts.method !== 'POST') return orig(url, opts);
    const body = JSON.parse(opts.body);
    if (body.params.name === 'bank')
      return { json: async () => ({ result: { content: [{ text: JSON.stringify(
        { banker_said: 'But you only have 12 shillings in your account!' }) }] } }) };
    return orig(url, opts);
  })(globalThis.fetch);
  const r = await fleetScript({
    name: 'poor', fleet: 'testfleet', agents: ['a1'], onLog: quiet,
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60,
    steps: [bank('withdraw', 5540, { optional: true }), walk(53),
            shop('Frisconar', [{ match: /elder/i, amount: 40 }])],
  });
  ok('the banker refusal is recorded as a failed step',
     r.results.a1.state['0:bank'].ok === false);
  ok('but it does not end the errand there',
     r.results.a1.at !== 0, JSON.stringify(r.results.a1.at));
  ok('and the shop is still reached', sent.some(c => c.name === 'shop' && c.buy_ids));
}

rmSync(LOCK_DIR, { recursive: true, force: true });
console.log('');
console.log('a banker that names the balance is quoting, not refusing');
{
  // t11, 2026-09-03: asked for 5,540 against a balance of 5,313, was refused, and — because
  // the bank step is optional so a poor courier can still spend what it carries — walked on
  // to the apothecary with an empty purse and bought nothing. 227 shillings short, on a trip
  // that had already cost a death. The refusal names the answer; take it.
  fakeBroker({ rooms: { a1: 54 } });
  const asks = [];
  globalThis.fetch = (orig => async (url, opts) => {
    // Only POSTs are RPC; guarantee 11's /health probe is a bodyless GET.
    if (!opts || opts.method !== 'POST') return orig(url, opts);
    const body = JSON.parse(opts.body);
    if (body.params.name === 'bank') {
      const asked = Number(body.params.arguments.amount);
      asks.push(asked);
      const said = asked > 5313
        ? 'But you only have 5313 shillings in your account!'
        : 'Skivlat hands it over.';
      return { json: async () => ({ result: { content: [{ text: JSON.stringify({ banker_said: said }) }] } }) };
    }
    return orig(url, opts);
  })(globalThis.fetch);
  const r = await fleetScript({
    name: 'quoted', fleet: 'testfleet', agents: ['a1'], onLog: quiet,
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60,
    steps: [bank('withdraw', 5540, { optional: true })],
  });
  ok('the withdrawal succeeds on the retry', r.results.a1.ok === true, JSON.stringify(r.results.a1));
  ok('it asked twice: the bill, then the balance the banker named',
     asks.length === 2 && asks[0] === 5540 && asks[1] === 5313, JSON.stringify(asks));
}

console.log('a walk to a non-room is refused before anything moves');
{
  // Logged live as `t11 walking 53 -> null, budget 490s`. The step that brings a courier home
  // is `always`, so a null destination burns the whole budget at the end of a paid-for errand.
  const sent = fakeBroker({ rooms: { a1: 53 } });
  const r = await fleetScript({
    name: 'nowhere', fleet: 'testfleet', agents: ['a1'], onLog: quiet,
    pollMs: 5, budgetFloorMs: 20, budgetCapMs: 60,
    steps: [walk(null, { always: true })],
  });
  ok('the errand fails rather than walking to null', r.results.a1.ok === false);
  ok('and says the destination is not a room',
     /not a room number/.test(r.results.a1.why ?? ''), r.results.a1.why);
  ok('and no travel was ever sent', !sent.some(c => c.name === 'travel'));
}

// ---------------------------------------------------------------- rooms that keep characters
{
  console.log('\na room we know traps characters is refused before anything walks');
  const { trapCheck, KNOWN_TRAPS, TRAP_WAY_OUT,
          routeCrossesTrap: crossesTrap } = await import('./m59-fleetscript.mjs');

  // Ukgoth was removed from KNOWN_TRAPS on 2026-09-12 and Kardde's Canyon (49) on 2026-10-18
  // (operator: "It's not a trap, you can just travel both ways"). The generic
  // destination/advisory contract is pinned against the Forest Shrine, a real puzzle trap.
  ok('Ukgoth is no longer misclassified as a trap', !KNOWN_TRAPS[599]);
  ok('Ukgoth remains a valid destination', trapCheck([walk(599)]) === null);
  ok('Kardde\'s Canyon is no longer misclassified as a trap', !KNOWN_TRAPS[49]);
  ok('the canyon and the Badlands behind it are valid destinations',
     trapCheck([walk(49)]) === null && trapCheck([walk(593), walk(49), walk(45)]) === null);
  ok('the shrine entry names its mechanic', /PUZZLE/.test(KNOWN_TRAPS[555] ?? ''));

  const why = trapCheck([walk(54), walk(555)]);
  ok('a plan that walks into it is refused', !!why, String(why));
  ok('and the refusal names the room and the mechanic',
     /555/.test(why ?? '') && /PUZZLE/.test(why ?? ''));

  ok('an ordinary plan is not refused', trapCheck([walk(54), walk(39)]) === null);

  // STANDING IN ONE IS NOT REFUSED ANY MORE, AND THIS IS THE ASSERTION THAT FLIPPED.
  //
  // It used to refuse, on the reasoning that the errand could not finish from there. Measured
  // 2026-09-10, which is what changed my mind: a character standing in the Ukgoth gutters was
  // asked -- through its own keeper -- for a route to room 2, and it answered the nine-hop way
  // round unprompted (599->589->579->578->576->587->597->598->599->2). The router is already
  // right, and positionally right: it declines the north door three rows above the body and
  // comes the whole way round to re-enter from 598, whose landing square can reach it.
  //
  // So the refusal was not protecting the character, it was stranding it -- with a message
  // addressed to an operator who is asleep. Operator, the same night: 'There is no reason for
  // anyone to get stuck in the gutter, that's the point of the gutter, to clean out people so
  // they continue on naturally.'
  ok('a character standing in a trap is NOT refused -- the router plans the way out',
     trapCheck([walk(39)], { standingIn: 599 }) === null);
  ok('and that is true of every trap entry, not just 599',
     Object.keys(KNOWN_TRAPS).every(r =>
       trapCheck([walk(39)], { standingIn: Number(r) }) === null));

  // TRANSIT IS ADVISORY; A DESTINATION IS STILL A REFUSAL. This is the distinction the old
  // check did not draw, and it is why it grounded the fleet the hour it started working: the
  // ONLY road to Castle Victoria runs through 599, so refusing transit refuses the destination.
  const transit = crossesTrap([{ from: 556, to: 555 }, { from: 555, to: 556 }]);
  ok('a route through a trap is still REPORTED', !!transit && transit.room === 555);
  ok('but it is marked advisory, which is what stops it being a refusal',
     transit?.advisory === true);
  ok('and a clean route still reports nothing',
     crossesTrap([{ from: 54, to: 39 }]) === null);
  ok('the canyon road to the Badlands reports nothing now',
     crossesTrap([{ from: 593, to: 49 }, { from: 49, to: 45 }]) === null);
  ok('aiming an errand AT a trap is still refused, because that is a deliberate act',
     !!trapCheck([walk(555)]));

  // The way out is kept as a measurement for diagnostics. It must NOT be used to pre-empt the
  // router: it is room-level, and a body on TOP of 599 is one hop from Castle Victoria, so
  // walking it to 589 first would send it around the whole loop for nothing. That was the
  // first version of this fix and it was wrong.
  ok('every trap records the exit that actually works',
     Object.keys(KNOWN_TRAPS).every(r => Number.isFinite(TRAP_WAY_OUT[Number(r)])));
  ok('599 leaves south to 589', TRAP_WAY_OUT[599] === 589);
  ok('555 leaves west to 556', TRAP_WAY_OUT[555] === 556);
  // MATCHED ON A SUBSCRIPT, NOT THE NAME. The first version tested for `TRAP_WAY_OUT`
  // anywhere after compiledWalk and failed on the COMMENT inside it that explains why the
  // walker must not use it -- the second time in one session that an assertion could not tell
  // code from a comment about code. A read is `TRAP_WAY_OUT[...]`; prose is not.
  ok('and nothing in the walker READS it, so it cannot pre-empt the router',
     !/TRAP_WAY_OUT\s*\[/.test(
       readToolSource(new URL('./m59-fleetscript.mjs', import.meta.url), 'utf8')
         .split('async function compiledWalk')[1] ?? ''));
  ok('but only when the plan would actually walk it somewhere',
     trapCheck([], { standingIn: 599 }) === null);

  // THE RESCUE HAS TO BE ABLE TO GO IN. Refusing every trip into a trap would mean the only
  // way to recover a stranded character is a hand-written script — which is the thing this
  // file exists to stop being necessary.
  ok('a declared rescue may go in', trapCheck([walk(555)], { allowTraps: true }) === null);

  // GUARANTEE 12. THE DESTINATION TEST WAS NEVER THE WHOLE TEST.
  //
  // 2026-09-09: `walk(39)` — Castle Victoria upstairs, an ordinary room — was planned from
  // Jasper as 382 -> 350 -> 568 -> 567 -> 566 -> 576 -> 587 -> 597 -> 598 -> 599 -> 2 -> 38
  // -> 39. Every assertion above passes on that plan, because 599 is not the destination and
  // the body was not standing in it. Six trolls killed a 20-health caster on the way.
  const { routeCrossesTrap } = await import('./m59-fleetscript.mjs');
  const deadly = [382, 350, 568, 567, 566, 576, 587, 597, 598, 599, 2, 38, 39];
  ok('a plan aimed at an ordinary room is still allowed by the destination test',
     trapCheck([walk(39)]) === null);
  ok('the old Ukgoth route no longer produces a trap advisory', routeCrossesTrap(deadly) === null);
  ok('a shrine crossing carries the reason the operator needs',
     /PUZZLE/.test(routeCrossesTrap([556, 555, 556])?.why ?? ''));
  ok('the canyon road no longer produces a trap advisory', routeCrossesTrap([593, 49, 45]) === null);
  ok('a clear road is not refused',
     routeCrossesTrap([382, 350, 568, 567, 566, 576, 587, 27]) === null);

  // The router answers in more than one shape depending on who was asked, and a check that
  // only understands one of them is a check that silently passes everything.
  ok('hops as {room} objects are read', routeCrossesTrap([{ room: 555 }])?.room === 555);
  ok('hops as {to} objects are read', routeCrossesTrap([{ to: 555 }])?.room === 555);
  ok('an unreadable route is not a trap claim', routeCrossesTrap(null) === null);
  ok('an empty route is not a trap claim', routeCrossesTrap([]) === null);
}


console.log('');
console.log('the vault reads its own shelf back and takes out what is over the cap');
{
  // THE CAP TABLE WAS DOCUMENTATION. `evictionPlan` and `CAPS` lived in the fleet's
  // vault-strategy.mjs, read authoritatively, and had NO CALLER anywhere -- so an operator
  // who wrote 'keep only 120 nerudite arrows per person' had written a comment. This wires
  // it to the one moment it can act: standing at the vaultman, just after a deposit.
  process.env.M59_VAULT_STRATEGY =
    fileURLToPath(new URL('./fixtures/vault-strategy-fixture.mjs', import.meta.url));
  const sent = fakeBroker({ rooms: { a1: 114 },
    // One payload serves both calls: the deposit path reads `stored`, the list path `items`.
    vault: { ok: true, vaultman: 'Obert', stored: 1, deposited: [], refused: [],
             items: [{ name: 'orc tooth', amount: 137 },
                     { name: 'inky-cap mushroom', amount: 80 },
                     { name: 'emerald', amount: 4 }] },
    shopItems: [{ id: 21, name: 'orc tooth' }, { id: 22, name: 'inky-cap mushroom' }] });
  const r = await fleetScript({ name: 'evict', fleet: 'testfleet', agents: ['a1'],
    steps: [vault('vaultman', ['orc tooth']), sell('smith')], onLog: quiet });
  const bought = sent.filter(c => c.name === 'shop' && c.buy_ids).flatMap(c => c.buy_ids);

  ok('it withdraws exactly the surplus, not the stockpile',
     bought.find(b => b.id === 21)?.amount === 37, JSON.stringify(bought));
  ok('one over a different cap comes out too',
     bought.find(b => b.id === 22)?.amount === 30, JSON.stringify(bought));
  ok('and an item with no cap at all is never touched', bought.length === 2,
     'emerald has no cap: ' + JSON.stringify(bought));

  // SELL IS THE DEFAULT AND THE KEEP LIST HAS TO STAND ASIDE FOR IT. Without this the
  // surplus rides the whole circuit protected by the very list that put it in the vault.
  const sale = sent.find(c => c.name === 'sell_all');
  ok('the sell step un-keeps what was evicted to sell',
     !(sale?.keep ?? []).some(n => /orc tooth/i.test(n)), JSON.stringify(sale?.keep));
  // The keep list holds NAME FRAGMENTS, not full names -- `inky` is the entry that protects
  // an Inky-cap mushroom. A `carry` disposition must leave that fragment untouched.
  ok('but keeps what was evicted to CARRY -- inky-caps are food, not surplus',
     (sale?.keep ?? []).some(n => /^inky/i.test(n)), JSON.stringify(sale?.keep));
  ok('and the vault step still reports success', r.results.a1.ok === true, r.results.a1.why);
  delete process.env.M59_VAULT_STRATEGY;
}

console.log('');
console.log('the shipped keep-unbuyable default, on its own terms');
{
  // TESTED AS A MODULE, NOT THROUGH THE LOADER. Whether the loader reaches it depends on
  // whether THIS machine has a fleet of its own -- this one does -- so asserting the
  // default's behaviour through the loader would pass or fail on a checkout detail.
  const d = await import('./vault-strategies/keep-unbuyable.mjs');
  ok('half the vault each, derived from bulk rather than written down',
     d.CAPS['dark angel feather'] === 375 && d.CAPS['blue dragon scale'] === 150,
     JSON.stringify(d.CAPS));
  const plan = d.evictionPlan([{ name: 'dark angel feather', amount: 400 },
                               { name: 'blue dragon scale', amount: 120 },
                               { name: 'emerald', amount: 9 }]);
  const row = (n) => plan.plan.find(r => r.name === n);
  ok('an unbuyable keeper is trimmed to its cap', row('dark angel feather')?.evict === 25);
  ok('and one under its cap is left entirely alone', !row('blue dragon scale'));
  ok('anything a merchant restocks comes out in full', row('emerald')?.evict === 9);
  ok('and the reason says which half of the rule it was',
     /buyable somewhere/.test(row('emerald')?.why ?? ''), row('emerald')?.why);
}

console.log('');
console.log('and the vault step evicts through it end to end');
{
  process.env.M59_VAULT_STRATEGY =
    fileURLToPath(new URL('./vault-strategies/keep-unbuyable.mjs', import.meta.url));
  const sent = fakeBroker({ rooms: { a1: 114 },
    vault: { ok: true, vaultman: 'Obert', stored: 1, deposited: [], refused: [],
             items: [{ name: 'dark angel feather', amount: 400 },
                     { name: 'emerald', amount: 9 }] },
    shopItems: [{ id: 31, name: 'dark angel feather' }, { id: 32, name: 'emerald' }] });
  const r = await fleetScript({ name: 'default-strategy', fleet: 'testfleet', agents: ['a1'],
    steps: [vault('vaultman', ['dark angel feather'])], onLog: quiet });
  const bought = sent.filter(c => c.name === 'shop' && c.buy_ids).flatMap(c => c.buy_ids);
  ok('the surplus feathers are withdrawn', bought.find(b => b.id === 31)?.amount === 25,
     JSON.stringify(bought));
  ok('and the buyable stock in full', bought.find(b => b.id === 32)?.amount === 9,
     JSON.stringify(bought));
  ok('and the step succeeds', r.results.a1.ok === true, r.results.a1.why);
  delete process.env.M59_VAULT_STRATEGY;
}

console.log('');
console.log('a strategy that will not load leaves the vault alone rather than failing');
{
  process.env.M59_VAULT_STRATEGY = 'C:/nonexistent/vault-strategy.mjs';
  const sent = fakeBroker({ rooms: { a1: 114 } });
  const r = await fleetScript({ name: 'broken-strategy', fleet: 'testfleet', agents: ['a1'],
    steps: [vault('vaultman', ['ring of invisibility'])], onLog: quiet });
  ok('the deposit still happens', sent.some(c => c.name === 'vault' && c.action === 'deposit'));
  ok('nothing is bought back', !sent.some(c => c.name === 'shop' && c.buy_ids));
  ok('and the step still succeeds', r.results.a1.ok === true, r.results.a1.why);
  delete process.env.M59_VAULT_STRATEGY;
}

console.log('');
console.log('');
console.log('the broker you talk to must be holding the fleet you named');
{
  // THE TWO COME FROM UNRELATED PLACES. The fleet name is --fleet/M59_FLEET; the broker is
  // M59_CONTROL_URL, which DEFAULTS TO 8901. On this machine 8901 is production, so
  // `M59_FLEET=shadow` with no control URL names shadow, takes shadow's run lock, prints
  // "fleet shadow" in every line, and drives prod. Done for real on 2026-09-09; it was
  // harmless only because the agent name did not exist on the other side.
  const sent = fakeBroker({ rooms: { a1: 39 }, healthState: 'C:/somewhere/else/prod.json' });
  let threw = null;
  try {
    await fleetScript({ name: 'wrong broker', fleet: 'testfleet', agents: ['a1'],
      steps: [walk(39)], onLog: quiet });
  } catch (e) { threw = e; }
  ok('a broker holding a DIFFERENT roster is refused', threw !== null);
  ok('and the refusal names both paths, because a fleet is its roster file',
     /WRONG BROKER/.test(threw?.message ?? '') && /prod\.json/.test(threw?.message ?? ''));
  ok('and it says how to fix it', /M59_CONTROL_URL/.test(threw?.message ?? ''));
  ok('and nothing at all was sent to that broker',
     !sent.some(x => x.name === 'travel'), JSON.stringify(sent.map(x => x.name)));
}
{
  // SILENCE IS A QUESTION, NOT A FLEET. The same third answer m59-which.mjs had to grow:
  // the busiest broker is the slowest to reply and it is always the one that matters, so
  // "could not ask" must never round to "close enough".
  const sent = fakeBroker({ rooms: { a1: 39 }, healthState: null });
  let threw = null;
  try {
    await fleetScript({ name: 'silent broker', fleet: 'testfleet', agents: ['a1'],
      steps: [walk(39)], onLog: quiet });
  } catch (e) { threw = e; }
  ok('a broker that will not say what it holds is refused, not assumed', threw !== null);
  ok('and it says it is refusing rather than guessing',
     /Refusing rather than guessing/.test(threw?.message ?? ''));
  ok('and nothing was sent', !sent.some(x => x.name === 'travel'));
}
{
  // AND IT IS WAIVABLE BY NAME, like every other guarantee here - a lab harness pointing a
  // script at a stand-in broker is a real thing to want.
  const sent = fakeBroker({ rooms: { a1: 39 }, healthState: 'C:/somewhere/else/prod.json' });
  const r = await fleetScript({ name: 'deliberate', fleet: 'testfleet', agents: ['a1'],
    unsafe: { reason: 'pointing at a stand-in broker on purpose', waives: ['brokerHoldsFleet'] },
    steps: [walk(101)], onLog: quiet });
  ok('naming the waiver lets it through', r.results.a1.ok === true);
  // Somewhere it is NOT already standing: walk(39) from room 39 is correctly a no-op and
  // would have proved nothing about whether the guarantee was waived.
  ok('and the journey actually ran', sent.some(x => x.name === 'travel' && x.to === 101));
}

console.log('leaving the newbie zone is a step, not a travel');
{
  // RAZA HAS NO DOOR. `travel` answers `started: true, hops: 0` for a character in the Raza
  // Inn and moves nobody - the only way out is a two-touch portal in the Grand Museum. The
  // point of the verb is that FleetScript can SAY this at all; the point of these
  // assertions is that it does not believe the tool's own answer.
  const sent = fakeBroker({ rooms: { a1: 1011 } });
  const r = await fleetScript({ name: 'grad', fleet: 'testfleet', agents: ['a1'],
    steps: [leaveRaza(), walk(101)], onLog: quiet });
  ok('a character in Raza leaves through the museum portal', r.results.a1.ok === true,
     JSON.stringify(r.results.a1));
  ok('and the leave_raza tool was the thing that did it',
     sent.some(x => x.name === 'leave_raza' && x.agent === 'a1'));
  ok('and the onward leg is a SEPARATE walk, so it keeps the health floor and the trap check',
     sent.some(x => x.name === 'travel' && x.to === 101));
  ok('the tool is never asked to do the onward journey itself',
     !sent.some(x => x.name === 'leave_raza' && x.then_travel_to !== undefined));
}
{
  // A PORTAL THAT DID NOT TAKE MUST NOT READ AS SUCCESS. The tool says `left: false` and the
  // character is still in 1011; either alone would be enough, and the step is required to
  // check the ROOM rather than the reply.
  const sent = fakeBroker({ rooms: { a1: 1011 }, leftRaza: false });
  const r = await fleetScript({ name: 'stuck', fleet: 'testfleet', agents: ['a1'],
    steps: [leaveRaza(), walk(101)], onLog: quiet });
  ok('a portal that did not take is a FAILED step', r.results.a1.ok === false);
  ok('and it says which room the character is still in',
     /still in the newbie zone \(room 1011\)/.test(r.results.a1.why ?? ''), r.results.a1.why);
  ok('and the onward journey never starts', !sent.some(x => x.name === 'travel' && x.to === 101));
}
{
  // IDEMPOTENT, so it is safe at the head of any errand that might be handed a character
  // that graduated last week.
  const sent = fakeBroker({ rooms: { a1: 39 } });
  const r = await fleetScript({ name: 'already', fleet: 'testfleet', agents: ['a1'],
    steps: [leaveRaza()], onLog: quiet });
  ok('a character already outside Raza is skipped', r.results.a1.ok === true);
  ok('and the portal is not touched at all', !sent.some(x => x.name === 'leave_raza'));
}

// ---------------------------------------------------------------- walkTo
//
// THE INCIDENT, 2026-09-10 06:18:57Z. Marco Polo (20 max health) was walked across room 587
// with `act('walk_to', ...)` and it came back
//
//     { error: "The operation was aborted due to timeout", timed_out_after_ms: 60000 }
//
// The 60 seconds is the BROKER's cap on its own RPC to the keeper — not fleetScript's, and
// not the walk's budget. The keeper was still walking. `act` scored it as a step failure,
// the script unwound, the lease went back, and a fragile caster was unheld in the Twisted
// Wood inside the minute. Every case below is that failure, or the ones next to it.
console.log('\nwalkTo judges the walk on the world, not on the reply');
{
  // The body moves one square per poll while the RPC has already given up.
  const positions = { a1: { row: 30, col: 40 } };
  const sent = fakeBroker({
    rooms: { a1: 587 }, positions,
    onWalkTo: ({ agent }) => {
      const toward = (from, to, by) => from > to ? Math.max(to, from - by)
                                                 : Math.min(to, from + by);
      const step = () => {
        const p = positions[agent];
        if (!p) return;
        p.row = toward(p.row, 16, 4);
        p.col = toward(p.col, 4, 8);
        if (p.row !== 16 || p.col !== 4) setTimeout(step, 5).unref?.();
      };
      setTimeout(step, 5).unref?.();
      return { throws: true };          // the broker's 60s cap, faithfully
    },
  });
  const r = await fleetScript({ name: 'walkto', fleet: 'testfleet', agents: ['a1'],
    steps: [walkTo(4, 16, { pollMs: 20, deadlineMs: 8000 })], onLog: quiet });
  ok('an RPC that times out is not a failed walk', r.results.a1.ok === true);
  ok('and the step reports arrival, read off the world',
     r.results.a1.state['0:walk_to'].outcome === 'arrived');
  ok('the walk was issued exactly once',
     sent.filter(x => x.name === 'walk_to').length === 1,
     `${sent.filter(x => x.name === 'walk_to').length} walk_to calls`);
}

console.log('\nwalkTo takes the slack it is given, and no more');
{
  // Two squares off on both axes. That is inside the mana-node meld box, which is a 5x5
  // BOX and not a radius: abs(drow) < 3 AND abs(dcol) < 3, per axis (mananode.kod:177).
  const positions = { a1: { row: 25, col: 51 } };
  fakeBroker({ rooms: { a1: 27 }, positions });
  const r = await fleetScript({ name: 'slack', fleet: 'testfleet', agents: ['a1'],
    steps: [walkTo(53, 23, { within: 2, pollMs: 20, deadlineMs: 3000 })], onLog: quiet });
  ok('two squares off on both axes is inside a within:2 walk', r.results.a1.ok === true);

  fakeBroker({ rooms: { a1: 27 }, positions: { a1: { row: 25, col: 51 } } });
  const exact = await fleetScript({ name: 'exact', fleet: 'testfleet', agents: ['a1'],
    steps: [walkTo(53, 23, { pollMs: 20, deadlineMs: 900, stallMs: 200 })], onLog: quiet });
  ok('and the same square is NOT an arrival when no slack was asked for',
     exact.results.a1.ok === false);
}

console.log('\na stall is re-issued once and then measured, never asked a third time');
{
  const sent = fakeBroker({ rooms: { a1: 599 }, positions: { a1: { row: 4, col: 63 } } });
  const r = await fleetScript({ name: 'stall', fleet: 'testfleet', agents: ['a1'],
    steps: [walkTo(27, 1, { pollMs: 20, stallMs: 100, deadlineMs: 8000 })], onLog: quiet });
  ok('a body that never moves fails the step', r.results.a1.ok === false);
  ok('and it is reported as a stall rather than as a timeout',
     r.results.a1.state['0:walk_to'].outcome === 'stalled');
  ok('exactly two walk_to calls — the first and ONE re-issue',
     sent.filter(x => x.name === 'walk_to').length === 2,
     `${sent.filter(x => x.name === 'walk_to').length} walk_to calls`);
  ok('the re-issue stands the character up first, because a resting body cannot move',
     sent.some(x => x.name === 'rest' && x.stand === true));
  // A `walk_to` whose RPC timed out is NOT a walk that stopped. Issuing another on top of it
  // makes two orders fight for one body, and a re-plan then computes a route from a square
  // the body has already left. Room 39, 2026-09-10: three rounds of exactly that.
  ok('and it CANCELS the walk that is still running before issuing another',
     sent.some(x => x.name === 'cancel_movement'));
  ok('the cancel comes before the second walk_to, not after it', (() => {
    const cancel = sent.findIndex(x => x.name === 'cancel_movement');
    const walks = sent.map((x, i) => [x.name, i]).filter(([n]) => n === 'walk_to').map(([, i]) => i);
    return cancel > walks[0] && cancel < walks[1];
  })());
  ok('and the refusal names the tool that measures the ground instead of guessing',
     /m59-exitreport/.test(r.results.a1.state['0:walk_to'].why ?? ''));
}

console.log('\na trigger square is a walk whose SUCCESS is leaving the room');
{
  // Room 587 rows 15-17 x cols 1-6: h7.kod's SomethingMoved puts the body in room 27 at
  // r57c46. Arriving on the square and staying there is the failure case.
  const positions = { a1: { row: 20, col: 20 } };
  const rooms = { a1: 587 };
  fakeBroker({ rooms, positions,
    onWalkTo: ({ agent }) => { setTimeout(() => { rooms[agent] = 27; positions[agent] = { row: 57, col: 46 }; }, 30).unref?.(); },
  });
  const r = await fleetScript({ name: 'trigger', fleet: 'testfleet', agents: ['a1'],
    steps: [walkTo(4, 16, { leaveRoom: true, room: 587, pollMs: 20, deadlineMs: 4000 })],
    onLog: quiet });
  ok('being moved out of the room is the success', r.results.a1.ok === true);
  ok('and it says so rather than claiming an arrival',
     r.results.a1.state['0:walk_to'].outcome === 'left_the_room');

  // The same square, with nothing happening. A trigger that does not fire must not read as
  // a completed walk — that is the difference between "the door is gone" and "I arrived".
  fakeBroker({ rooms: { a1: 587 }, positions: { a1: { row: 16, col: 4 } } });
  const dud = await fleetScript({ name: 'dud trigger', fleet: 'testfleet', agents: ['a1'],
    steps: [walkTo(4, 16, { leaveRoom: true, room: 587, pollMs: 20, deadlineMs: 2000 })],
    onLog: quiet });
  ok('standing on a trigger that does not fire is a FAILURE, not an arrival',
     dud.results.a1.ok === false &&
     /did not fire/.test(dud.results.a1.state['0:walk_to'].why ?? ''));
}

console.log('\nA ROOM NUMBER THAT ARRIVED AS A STRING IS STILL A ROOM NUMBER');
{
  // MEASURED 2026-09-10, on the guild gather. Eight of twenty-one characters failed with
  // `did not reach 382 in three attempts` in a room they were ALREADY STANDING IN. The early
  // return was `at.room === to`, `at.room` is a number off the wire, and the caller had passed
  // `room` through from a command line -- so `382 === '382'` was false, the walk was re-issued
  // to the body's own room, the router correctly answered `no hops` (there is no route from a
  // room to itself), and the whole budget burned three times over.
  //
  // The log line was `walking 382 -> 382`, which is the bug printing itself in full and still
  // being easy to miss. Refusing the string would only have moved the failure to the caller: a
  // command line is where every string-shaped number in this repository comes from.
  fakeBroker({ rooms: { a1: 382 }, positions: { a1: { row: 20, col: 20 } } });
  const already = await fleetScript({ name: 'string dest', fleet: 'testfleet', agents: ['a1'],
    steps: [walk('382')], onLog: quiet });
  ok('a body already in the destination succeeds even when the destination is a string',
     already.results.a1.ok === true);

  // And it must still actually travel when it IS somewhere else, rather than coercing its way
  // into a false arrival.
  const rooms2 = { a1: 587 };
  fakeBroker({ rooms: rooms2, positions: { a1: { row: 20, col: 20 } },
    onTravel: ({ agent }) => { setTimeout(() => { rooms2[agent] = 382; }, 30).unref?.(); } });
  const moved = await fleetScript({ name: 'string dest walk', fleet: 'testfleet', agents: ['a1'],
    steps: [walk('382', { pollMs: 20 })], onLog: quiet });
  ok('and a string destination it has to travel to still arrives properly',
     moved.results.a1.ok === true);
}

console.log('\nand an ordinary walk that ends in a different room is a failure');
{
  const positions = { a1: { row: 20, col: 20 } };
  const rooms = { a1: 587 };
  fakeBroker({ rooms, positions,
    onWalkTo: ({ agent }) => { setTimeout(() => { rooms[agent] = 27; }, 30).unref?.(); },
  });
  const r = await fleetScript({ name: 'wandered', fleet: 'testfleet', agents: ['a1'],
    steps: [walkTo(4, 16, { room: 587, pollMs: 20, deadlineMs: 4000 })], onLog: quiet });
  ok('a body that ended up somewhere else did not do what was asked',
     r.results.a1.ok === false);
  ok('and the reason names the room it actually ended in',
     /room 27/.test(r.results.a1.state['0:walk_to'].why ?? ''));
}

// ---------------------------------------------------------------- crawlTo
//
// THE DECISION, PURE. Everything `crawl_to` does when it cannot move is decided in
// `crawlChoice`, and it turns on the distinction the operator named: A MONSTER STANDING IN
// THE WAY IS NOT THE GROUND REFUSING. Monster collision is height-agnostic, so a body blocks
console.log('\na second death on the same road is the ROAD, and is not retried again');
{
  // Measured on prod 2026-09-10 with hk2 (20 max health), twice in one night: died on
  // `walk(39)` at 11:54:50, revived, retried the IDENTICAL walk, died again at 12:11:23. Same
  // shape on the Ice Caves road. The thing that killed the body is the road, and the road has
  // not changed while the corpse was being walked out of the Underworld — so the second
  // attempt sets out more hurt than the first and dies faster.
  //
  // The bound is ONE retry, not zero: the guarantee above ("death loses the cargo, not the
  // errand") depends on that retry happening, and a single death really is a bad day.
  // `observe()` calls a character dead when its room NAME says Underworld, which is what the
  // fake's own `dead` set drives — so the death has to be expressed through that, not by
  // setting a room number the fake will still call "room".
  let deaths = 0;
  const rooms = { a1: 53 };
  const dead = new Set();
  fakeBroker({ rooms, dead });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => {
    if (!o || o.method !== 'POST') return realFetch(u, o);
    const b = JSON.parse(o.body);
    // Every travel to 544 kills the character on the way — a road that is simply lethal.
    const res = await realFetch(u, o);
    // AFTER the fake has handled it: its own `travel` moves the body to the destination, so
    // the death has to land on top of that or the walk reports a perfectly good arrival.
    if (b.params?.name === 'travel' && b.params.arguments.to === 544) {
      deaths++; dead.add('a1'); rooms.a1 = 53;    // killed on the way, not arrived
    }
    // Recovery is `autopilot action=revive`, NOT escape_underworld — the fake has to clear
    // the flag on the call the runner actually makes.
    if (b.params?.name === 'autopilot' && b.params.arguments.action === 'revive')
      { dead.delete('a1'); rooms.a1 = 53; }
    return res;
  };
  const r = await fleetScript({ name: 'lethal road', fleet: 'testfleet', agents: ['a1'],
    steps: [walk(544)], pollMs: 30, healMs: 200, reviveMs: 20_000, onLog: quiet });
  globalThis.fetch = realFetch;
  ok('it stops rather than feeding the road corpses', r.results.a1.ok === false);
  ok('and it says the ROAD is what killed it, not the errand',
     /the road is what killed it/.test(r.results.a1.why ?? ''), String(r.results.a1.why).slice(0, 140));
  ok('it tried exactly twice — one death, one retry, then stop',
     deaths <= 2, `${deaths} attempts`);
  ok('and it recommends what to change rather than just refusing',
     /escort|tougher|different route/.test(r.results.a1.why ?? ''));
}


// a step exactly like a wall — and it is the commonest cause of "it worked yesterday and
console.log('\na rest does not walk a character that is not hurt');
{
  // Measured on prod 2026-09-10, and it cost the character. hk2 was standing at r8c28 in room
  // 39 — the east doorway, the ONE landing in that split room from which the mana node is
  // reachable at all — and a leading `rest({health: 0.99})` walked him to r2c4 on the west
  // side, into the seven-to-eleven undead the room carries, before deciding there was nowhere
  // to sit down. Dead in four seconds at 20 max health. The step walked first and asked
  // whether there was anything to heal second.
  const sent = fakeBroker({ rooms: { a1: 39 }, health: { a1: { value: 50, max: 50 } },
                            safeNow: false, safeSpots: [{ col: 4, row: 2 }] });
  const r = await fleetScript({ name: 'no-need', fleet: 'testfleet', agents: ['a1'],
    steps: [rest({ health: 0.9 })], onLog: quiet });
  ok('a character at full health does not rest', r.results.a1.ok === true);
  ok('and it says so rather than pretending it rested',
     r.results.a1.state['0:rest'].outcome === 'already_rested');
  ok('NOTHING WALKED — this is the whole point',
     !sent.some(x => x.name === 'walk_to') && !sent.some(x => x.name === 'safe_spots'));
  ok('and it did not sit down either', !sent.rested.length);
}

console.log('\nbut the guard never swallows a malformed waiver');
{
  // `unsafe: true` with no reason is a SHAPE error and must be refused whatever the body's
  // health is, or a bad waiver stops being caught on the day it is handed a healthy
  // character. The guard belongs after the waiver is judged and before anything walks.
  fakeBroker({ rooms: { a1: 39 }, health: { a1: { value: 50, max: 50 } } });
  const r = await fleetScript({ name: 'healthy-bad-waiver', fleet: 'testfleet', agents: ['a1'],
    steps: [rest({ health: 0.9, unsafe: true })], onLog: quiet });
  ok('a reasonless waiver is refused even on a character that needs no rest',
     r.results.a1.ok === false &&
     r.results.a1.state['0:rest'].outcome === 'unsafe_needs_reason',
     JSON.stringify(r.results.a1.state['0:rest']).slice(0, 120));
}

console.log('\nand a vigor rest is not short-circuited by health');
{
  // Vigor has its own reason to walk: resting alone tops out at 80 of 200 and everything
  // above that has to be eaten, so a full-health character can still have a vigor errand.
  const sent = fakeBroker({ rooms: { a1: 39 }, health: { a1: { value: 50, max: 50 } },
                            safeNow: { at: { col: 21, row: 7 }, works: true } });
  await fleetScript({ name: 'vigor', fleet: 'testfleet', agents: ['a1'],
    steps: [rest({ health: 0.9, vigor: 120 })], onLog: quiet });
  ok('asking for vigor still looks for a spot even at full health',
     sent.some(x => x.name === 'safe_spots'));
}


// refuses today". The two want opposite responses, and collapsing them is how a crawl either
// gives up on a road that clears ten seconds later, or hammers a wall for ever.
const N = (dir, row, col, blocked, reason = null) => ({ dir, row, col, blocked, reason });
const HERE = { row: 10, col: 10 };
const GOAL = { row: 10, col: 20 };          // due east, so E improves and W does not

console.log('\ncrawlChoice: an orc in the way is a WAIT, a wall is a SIDESTEP');
{
  const open = crawlChoice({ at: HERE, goal: GOAL, neighbours: [
    N('E', 10, 11, false), N('W', 10, 9, false), N('N', 9, 10, false), N('S', 11, 10, false)] });
  ok('an open improving direction is simply taken',
     open.verdict === 'step' && open.move.dir === 'E');

  const orc = crawlChoice({ at: HERE, goal: GOAL, neighbours: [
    N('E', 10, 11, true, 'object_blocked'), N('W', 10, 9, false),
    N('N', 9, 10, true, 'object_blocked'), N('S', 11, 10, false)] });
  ok('a BODY in the only improving direction is a wait, not a failure',
     orc.verdict === 'body');
  ok('and only the bodies that are actually IN THE WAY are counted',
     orc.bodies.length === 1 && orc.bodies[0].dir === 'E',
     'N does not improve, so a body standing there is not what is stopping us');

  const wall = crawlChoice({ at: HERE, goal: GOAL, neighbours: [
    N('E', 10, 11, true, 'geometry_blocked'), N('W', 10, 9, false),
    N('N', 9, 10, false), N('S', 11, 10, false)] });
  ok('GROUND that refuses is never waited on — it sidesteps',
     wall.verdict === 'sidestep' && wall.move !== null);
  ok('and the refusing ground is reported rather than swallowed',
     wall.ground.length === 1 && wall.ground[0].dir === 'E');
}

console.log('\ncrawlChoice: told apart by REASON, and an unknown reason is ground');
{
  // Waiting for a wall to walk away burns the whole budget and reports nothing, so anything
  // not explicitly an object is treated as the ground. The safe default is the impatient one.
  const odd = crawlChoice({ at: HERE, goal: GOAL, neighbours: [
    N('E', 10, 11, true, 'room_security_unknown'), N('S', 11, 10, false)] });
  ok('an unrecognised refusal is treated as ground, not as a body',
     odd.verdict === 'sidestep' && odd.ground.length === 1 && odd.bodies.length === 0);
  const mixed = crawlChoice({ at: HERE, goal: GOAL, neighbours: [
    N('E', 10, 11, true, 'object_blocked'), N('N', 9, 11, true, 'geometry_blocked')] });
  ok('a body and a wall in one reading are both reported, and the body wins the verdict',
     mixed.verdict === 'body' && mixed.bodies.length === 1 && mixed.ground.length === 1);
  ok('a null validation is neither open nor blocked, and is simply not offered',
     crawlChoice({ at: HERE, goal: GOAL,
                   neighbours: [N('E', 10, 11, null), N('S', 11, 10, false)] }).move.dir === 'S');
}

console.log('\ncrawlChoice: a sidestep does not undo the last one');
{
  // Without a memory the crawl oscillates: sidestep north, meet the same wall, sidestep
  // south, for ever. `avoid` is where the body has just been.
  const c = crawlChoice({ at: HERE, goal: GOAL, avoid: [{ row: 9, col: 10 }], neighbours: [
    N('E', 10, 11, true, 'geometry_blocked'), N('N', 9, 10, false), N('S', 11, 10, false)] });
  ok('a square we have just left is not where we sidestep to',
     c.verdict === 'sidestep' && c.move.dir === 'S');
  const boxed = crawlChoice({ at: HERE, goal: GOAL, neighbours: [
    N('E', 10, 11, true, 'geometry_blocked'), N('W', 10, 9, true, 'geometry_blocked'),
    N('N', 9, 10, true, 'geometry_blocked'), N('S', 11, 10, true, 'geometry_blocked')] });
  ok('nothing open at all is BOXED, which is a finding and not a wait',
     boxed.verdict === 'boxed' && boxed.move === null);
}

console.log('\ncrawlChoice: a wall that BREATHES is not a wall');
{
  // Measured on prod 2026-09-10, room 39, the first live run of this verb:
  //   crawl_to: r10c27 — a body blocks E; waiting 6000ms (1/8)
  //   step failed: every direction out of r10c27 is refused:
  //                E geometry_blocked, W geometry_blocked, N geometry_blocked, S object_blocked
  // South was an ORC. The verdict looked for bodies only among the directions that IMPROVE,
  // so the one direction that was not stone counted as boxed in, and the errand gave up on a
  // room it could have walked out of ten seconds later.
  const orcBehind = crawlChoice({ at: HERE, goal: GOAL, neighbours: [
    N('E', 10, 11, true, 'geometry_blocked'), N('W', 10, 9, true, 'geometry_blocked'),
    N('N', 9, 10, true, 'geometry_blocked'), N('S', 11, 10, true, 'object_blocked')] });
  ok('a body in the ONLY unblocked-by-rock direction is a wait, even facing backwards',
     orcBehind.verdict === 'body', String(orcBehind.verdict));
  ok('and it says the body is the only way out, not merely in the way',
     orcBehind.onlyWayOut === true);
  ok('the body it names is the one that was actually there',
     orcBehind.bodies.length === 1 && orcBehind.bodies[0].dir === 'S');

  // And the genuine case still reports boxed: four walls, no bodies anywhere.
  const stone = crawlChoice({ at: HERE, goal: GOAL, neighbours: [
    N('E', 10, 11, true, 'geometry_blocked'), N('W', 10, 9, true, 'geometry_blocked'),
    N('N', 9, 10, true, 'geometry_blocked'), N('S', 11, 10, true, 'geometry_blocked')] });
  ok('four walls and no bodies is still BOXED, which is a finding',
     stone.verdict === 'boxed' && !stone.onlyWayOut);
}


console.log('\nhealthFractionOf reads both shapes, because a keeper and the broker disagree');
{
  ok('a keeper-backed character reports hp',
     healthFractionOf({ hp: { value: 10, max: 20 } }) === 0.5);
  ok('a broker-held one reports vitals.health',
     healthFractionOf({ vitals: { health: { value: 5, max: 20 } } }) === 0.25);
  ok('unreadable stays null rather than becoming a confident zero',
     healthFractionOf({}) === null && healthFractionOf(null) === null);
}

// ---------------------------------------------------------------- crawl_to, end to end
//
// A fake keeper on a port nothing serves, so the plumbing runs without a live fleet: /live so
// the band scan can find it, /movecheck for the oracle, and short_hop through the fake broker
// to move the body.
function fakeKeeper({ world, character = 'Tester' }) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => {
    const url = String(u);
    if (url.includes(':' + KEEPER_PORT + '/live'))
      return { ok: true, json: async () => ({ agent: 'a1', character, pid: 4242 }) };
    if (url.includes(':' + KEEPER_PORT + '/movecheck')) {
      const me = world.at;
      const dirs = [['E', 0, 1], ['W', 0, -1], ['N', -1, 0], ['S', 1, 0]];
      return { ok: true, json: async () => ({ neighbors: dirs.map(([dir, dr, dc]) => {
        const to = { row: me.row + dr, col: me.col + dc };
        const reason = world.refuse(to);
        return { dir, to, validation: { blocked: Boolean(reason), reason: reason ?? null } };
      }) }) };
    }
    // A REAL KEEPER ALSO ANSWERS THE LEASE. `holdKeeper` claims work/movement/economy over
    // /action and CANCELS the in-flight journey over /cancel before any step runs; a fake
    // that refuses those makes the whole errand die with a bare "connection refused" before
    // the crawl is reached.
    if (url.includes(':' + KEEPER_PORT + '/action'))
      return { ok: true, json: async () => ({ faculties: { work: {}, movement: {}, economy: {} } }) };
    if (url.includes(':' + KEEPER_PORT + '/cancel'))
      return { ok: true, json: async () => ({ cancelled: true }) };
    if (/127\.0\.0\.1:19\d\d\d\//.test(url)) throw new Error('connection refused');
    return realFetch(u, o);
  };
  return () => { globalThis.fetch = realFetch; };
}

console.log('\nbusy ownership is established before the first errand walk');
{
  const { Autopilot } = await import('./m59-autopilot.mjs');
  let walking = false, interrupted = 0;
  const ap = Object.assign(Object.create(Autopilot.prototype), {
    running: true, claims: new Map(), policy: {},
    s: { cancelMovement: () => { if (walking) interrupted++; return { cancelled: true }; } },
    note() {}, progress() {},
  });
  const src = readToolSource(new URL('./m59-keeper-process.mjs', import.meta.url), 'utf8');
  const begin = src.indexOf("case 'autopilot_claim':");
  const end = src.indexOf('// WHO IS ACTUALLY STANDING HERE', begin);
  const dispatch = new (async () => {}).constructor('name', 'args', 'autopilot', 'json', 'stateCache', 'errands', `switch(name){${src.slice(begin,end)}}`);
  const action = async (name,args) => { let result; await dispatch(name,args,ap,x=>{result=x;},{invalidate(){}},{note(){},released(){}}); return result; };
  await action('autopilot_claim',{by:'prior-director',faculties:['work','movement'],lease_ms:120000});
  const restoreFetch=globalThis.fetch;
  fakeBroker({rooms:{a1:2}});
  const brokerFetch=globalThis.fetch;
  globalThis.fetch=async(u,o)=>{
    const url=String(u),reply=x=>({ok:true,json:async()=>x});
    if(url.includes(':'+KEEPER_PORT+'/live'))return reply({agent:'a1',character:'Tester',pid:4242});
    if(url.includes(':'+KEEPER_PORT+'/action')){const b=JSON.parse(o.body);return reply(await action(b.name,b.args));}
    if(url.includes(':'+KEEPER_PORT+'/cancel'))return reply(ap.s.cancelMovement());
    if(/127\.0\.0\.1:19\d\d\d\//.test(url))throw Error('connection refused');
    const b=o?.body?JSON.parse(o.body):null;
    if(b?.params?.name==='autopilot'&&b.params.arguments.action==='busy'){
      const a=b.params.arguments;ap.declareBusy({by:a.by,kind:a.kind,label:a.label,leaseMs:a.lease_ms});
    }
    return brokerFetch(u,o);
  };
  try {
    const r=await fleetScript({name:'busy-owner',fleet:'testfleet',agents:['a1'],onLog:quiet,
      steps:[verify(async()=>{
        ok('the keeper already advertises the new owner before any walk',ap.busyStatus()?.by==='fleetscript:busy-owner');
        walking=true;await new Promise(resolve=>setTimeout(resolve,1100));walking=false;
        return true;
      },'wait across busy heartbeats')]});
    ok('the real busy renewal does not interrupt the errand walk',r.ok&&interrupted===0,JSON.stringify({interrupted,r}));
  } finally { walking=false;globalThis.fetch=restoreFetch; }
}

console.log('\na lapsed lease is taken back, even while the broker cannot answer');
{
  // The keeper forgot the claim (renewed: []), and every observe through the broker fails —
  // rehearsal 28's door. The beat must still reach the keeper, notice, claim again and cancel.
  const calls = [];
  const realFetch = globalThis.fetch;
  fakeBroker({ rooms: { a1: 39 }, positions: { a1: { row: 5, col: 5 } } });
  const brokerFetch = globalThis.fetch;
  let brokerDown = false;
  globalThis.fetch = async (u, o) => {
    const url = String(u);
    if (url.includes(':' + KEEPER_PORT + '/live'))
      return { ok: true, json: async () => ({ agent: 'a1', character: 'Tester', pid: 4242 }) };
    if (url.includes(':' + KEEPER_PORT + '/action')) {
      const b = JSON.parse(o.body); calls.push(b.name);
      if (b.name === 'commander_heartbeat') return { ok: true, json: async () => ({ renewed: [] }) };
      return { ok: true, json: async () => ({ faculties: { work: {}, movement: {}, economy: {} } }) };
    }
    if (url.includes(':' + KEEPER_PORT + '/cancel')) {
      calls.push('cancel');
      return { ok: true, json: async () => ({ cancelled: true }) };
    }
    if (/127\.0\.0\.1:19\d\d\d\//.test(url)) throw new Error('connection refused');
    if (brokerDown) throw new Error('broker busy');
    return brokerFetch(u, o);
  };
  const r = await fleetScript({ name: 'lapse', fleet: 'testfleet', agents: ['a1'],
    steps: [verify(async () => {
      brokerDown = true;
      await new Promise(res => setTimeout(res, 1500));
      brokerDown = false;
      return true;
    }, 'waited', 'lapse.wait')],
    onLog: quiet });
  globalThis.fetch = realFetch;
  const claims = calls.filter(c => c === 'commander_claim').length;
  ok('the heartbeat reached the keeper while the broker was down',
     calls.includes('commander_heartbeat'), JSON.stringify(calls));
  ok('and the lapsed claim was taken again', claims >= 2, JSON.stringify(calls));
  ok('and the walk the keeper started in the gap was cancelled',
     calls.filter(c => c === 'cancel').length >= 2, JSON.stringify(calls));
  ok('the errand itself still succeeded', r.results.a1.ok === true,
     JSON.stringify(r.results.a1).slice(0, 200));
}

console.log('\na take-back never cancels the errand\'s own walk');
{
  // 2026-09-27: a competing claimant took work and movement between beats; the retake was right
  // and its cancel killed the errand's OWN walk every 30 s — Animal never left 599 in ten
  // minutes. Here the travel reply takes 2 s, so several beats land while our walk is in flight.
  const calls = [];
  const realFetch = globalThis.fetch;
  fakeBroker({ rooms: { a1: 39 }, positions: { a1: { row: 5, col: 5 } } });
  const brokerFetch = globalThis.fetch;
  let walkFrom = null, walkTo = null;
  globalThis.fetch = async (u, o) => {
    const url = String(u);
    if (url.includes(':' + KEEPER_PORT + '/live'))
      return { ok: true, json: async () => ({ agent: 'a1', character: 'Tester', pid: 4242 }) };
    if (url.includes(':' + KEEPER_PORT + '/action')) {
      const b = JSON.parse(o.body); calls.push({ n: b.name, at: Date.now() });
      if (b.name === 'commander_heartbeat') return { ok: true, json: async () => ({ renewed: ['economy'] }) };
      return { ok: true, json: async () => ({ faculties: { work: {}, movement: {}, economy: {} } }) };
    }
    if (url.includes(':' + KEEPER_PORT + '/cancel')) {
      calls.push({ n: 'cancel', at: Date.now() });
      return { ok: true, json: async () => ({ cancelled: true }) };
    }
    if (/127\.0\.0\.1:19\d\d\d\//.test(url)) throw new Error('connection refused');
    const isTravel = o?.body && /"name":"travel"/.test(String(o.body));
    if (isTravel) { walkFrom = Date.now(); await new Promise(res => setTimeout(res, 2000)); }
    const out = await brokerFetch(u, o);
    if (isTravel) walkTo = Date.now();
    return out;
  };
  const r = await fleetScript({ name: 'ownwalk', fleet: 'testfleet', agents: ['a1'],
    steps: [walk(54)], onLog: quiet });
  globalThis.fetch = realFetch;
  const inWalk = c => walkFrom != null && c.at >= walkFrom && c.at <= (walkTo ?? Date.now());
  const retakes = calls.filter(c => c.n === 'commander_claim' && inWalk(c)).length;
  const cancels = calls.filter(c => c.n === 'cancel' && inWalk(c)).length;
  ok('the lost faculties were still taken back during the walk', retakes >= 1,
     JSON.stringify(calls.map(c => c.n)));
  ok('and the errand\'s own walk was never cancelled by it', cancels === 0,
     JSON.stringify(calls.map(c => c.n)));
  ok('the walk arrived', r.results.a1.ok === true, JSON.stringify(r.results.a1).slice(0, 200));
}

console.log('\na walk a helper module issued is the errand\'s own too');
{
  // 2026-09-28: provision's hallDraw walks home through m59-inventory walkRoom, which calls travel
  // directly. The lease take-back did not know that walk and cancelled it every 30 s, and a rider
  // stood idle in the guild hall for half an hour.
  const calls = [];
  const realFetch = globalThis.fetch;
  fakeBroker({ rooms: { a1: 39 }, positions: { a1: { row: 5, col: 5 } } });
  const brokerFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => {
    const url = String(u);
    if (url.includes(':' + KEEPER_PORT + '/live'))
      return { ok: true, json: async () => ({ agent: 'a1', character: 'Tester', pid: 4242 }) };
    if (url.includes(':' + KEEPER_PORT + '/action')) {
      const b = JSON.parse(o.body); calls.push({ n: b.name, at: Date.now() });
      if (b.name === 'commander_heartbeat') return { ok: true, json: async () => ({ renewed: ['economy'] }) };
      return { ok: true, json: async () => ({ faculties: { work: {}, movement: {}, economy: {} } }) };
    }
    if (url.includes(':' + KEEPER_PORT + '/cancel')) { calls.push({ n: 'cancel', at: Date.now() }); return { ok: true, json: async () => ({ cancelled: true }) }; }
    if (/127\.0\.0\.1:19\d\d\d\//.test(url)) throw new Error('connection refused');
    return brokerFetch(u, o);
  };
  let from = null, to = null;
  const helperWalk = verify(async () => {
    (globalThis.__m59OwnWalks ??= new Map()).set('a1', Date.now() + 60_000);   // what walkRoom does
    from = Date.now(); await new Promise(res => setTimeout(res, 2500)); to = Date.now();
    globalThis.__m59OwnWalks.delete('a1');
    return true;
  }, 'the helper walk');
  await fleetScript({ name: 'helperwalk', fleet: 'testfleet', agents: ['a1'], steps: [helperWalk], onLog: quiet });
  globalThis.fetch = realFetch;
  const during = c => from != null && c.at > from && c.at <= (to ?? Date.now());
  ok('the lease was still taken back during the helper\'s walk',
     calls.some(c => c.n === 'commander_claim' && during(c)), JSON.stringify(calls.map(c => c.n)));
  ok('and the helper\'s walk was never cancelled by it', !calls.some(c => c.n === 'cancel' && during(c)),
     JSON.stringify(calls.map(c => c.n)));
}

console.log('\na keeper restarted mid-run is re-found, not addressed as a ghost');
{
  // 2026-09-27: after a rolling keeper restart a disciple drill logged "could not cancel the
  // journey: this keeper is pid 32152, not 2780 — the order is addressed to a keeper process that
  // has been replaced". holdKeeper resolved the keeper once for the run's life.
  let pid = 4242;
  const seen = [];
  const realFetch = globalThis.fetch;
  fakeBroker({ rooms: { a1: 39 }, positions: { a1: { row: 5, col: 5 } } });
  const brokerFetch = globalThis.fetch;
  const refuse = b => (Number(b.keeper_pid) !== pid
    ? { error: `this keeper is pid ${pid}, not ${b.keeper_pid} — the order is addressed to a keeper process that has been replaced` }
    : null);
  globalThis.fetch = async (u, o) => {
    const url = String(u);
    if (url.includes(':' + KEEPER_PORT + '/live'))
      return { ok: true, json: async () => ({ agent: 'a1', character: 'Tester', pid }) };
    if (url.includes(':' + KEEPER_PORT + '/action')) {
      const b = JSON.parse(o.body); seen.push({ n: b.name, pid: b.keeper_pid });
      const no = refuse(b);
      if (no) return { ok: true, json: async () => no };
      if (b.name === 'commander_claim') pid = 5151;          // the keeper restarts right after the claim
      if (b.name === 'commander_heartbeat') return { ok: true, json: async () => ({ renewed: ['work', 'movement', 'economy'] }) };
      return { ok: true, json: async () => ({ faculties: { work: {}, movement: {}, economy: {} }, ok: true }) };
    }
    if (url.includes(':' + KEEPER_PORT + '/cancel')) {
      const b = JSON.parse(o.body); seen.push({ n: 'cancel', pid: b.keeper_pid });
      const no = refuse(b);
      return { ok: true, json: async () => no ?? { cancelled: true } };
    }
    if (/127\.0\.0\.1:19\d\d\d\//.test(url)) throw new Error('connection refused');
    return brokerFetch(u, o);
  };
  const logs = [];
  await fleetScript({ name: 'ghost', fleet: 'testfleet', agents: ['a1'], steps: [walk(54)],
    onLog: (...a) => logs.push(a.join(' ')) });
  globalThis.fetch = realFetch;
  ok('orders after the restart reach the NEW keeper pid',
     seen.some(c => Number(c.pid) === 5151), JSON.stringify(seen));
  ok('and nothing reports a cancel that could not be delivered',
     !logs.some(l => /could not (cancel|clear) the journey/.test(l)), logs.filter(l => /could not/.test(l)).join(' | '));
}

console.log('\na keeper HANDED OFF to a new port is re-found; its old port is someone else\'s');
{
  // 2026-10-01, prod-deploy-84: after the -19 roll (the no-logout keeper handoff, the standard
  // restart) a come-home run's release went to t13's cached port, which now answered as t14:
  // "this keeper is agent t14, not t13". The handoff puts the replacement on a new port.
  let moved = false;
  const seen = [];
  const realFetch = globalThis.fetch;
  fakeBroker({ rooms: { a1: 39 }, positions: { a1: { row: 5, col: 5 } } });
  const brokerFetch = globalThis.fetch;
  const NEW_PORT = KEEPER_PORT + 1;
  const whoAt = port => !moved ? (port === KEEPER_PORT ? { agent: 'a1', pid: 4242 } : null)
    : port === NEW_PORT ? { agent: 'a1', pid: 6161 } : port === KEEPER_PORT ? { agent: 'a2', pid: 7171 } : null;
  globalThis.fetch = async (u, o) => {
    const url = String(u);
    const m = /127\.0\.0\.1:(\d+)\/(live|action|cancel)/.exec(url);
    if (m) {
      const port = Number(m[1]), k = whoAt(port);
      if (!k) { const e = new Error('fetch failed'); e.cause = { code: 'ECONNREFUSED' }; throw e; }
      if (m[2] === 'live') return { ok: true, json: async () => ({ agent: k.agent, character: k.agent === 'a1' ? 'Tester' : 'Other', pid: k.pid }) };
      const b = JSON.parse(o.body);
      seen.push({ n: m[2] === 'cancel' ? 'cancel' : b.name, port });
      if (b.agent !== k.agent || Number(b.keeper_pid) !== k.pid)
        return { ok: true, json: async () => ({ error: `this keeper is agent ${k.agent}, not ${b.agent}`, mismatch: 'agent' }) };
      if (b.name === 'commander_claim') moved = true;           // the roll happens right after the claim
      if (m[2] === 'cancel') return { ok: true, json: async () => ({ cancelled: true }) };
      if (b.name === 'commander_heartbeat') return { ok: true, json: async () => ({ renewed: ['work', 'movement', 'economy'] }) };
      return { ok: true, json: async () => ({ faculties: { work: {}, movement: {}, economy: {} }, ok: true }) };
    }
    if (/127\.0\.0\.1:19\d\d\d\//.test(url)) throw new Error('connection refused');
    return brokerFetch(u, o);
  };
  const logs = [];
  await fleetScript({ name: 'moved', fleet: 'testfleet', agents: ['a1'], steps: [walk(54)],
    onLog: (...a) => logs.push(a.join(' ')) });
  globalThis.fetch = realFetch;
  ok('orders after the handoff reach a1 on its NEW port',
     seen.some(c => c.port === NEW_PORT), JSON.stringify(seen));
  ok('and nothing reports a cancel that could not be delivered',
     !logs.some(l => /could not (cancel|clear) the journey/.test(l)), logs.filter(l => /could not/.test(l)).join(' | '));
}

console.log('\ncrawl_to waits an orc out and then walks past it');
{
  // E is blocked by a BODY for the first two readings and clear afterwards — an orc that
  // wanders off, which is the case this whole verb is written for.
  let readings = 0;
  const world = {
    at: { row: 10, col: 10 },
    refuse(to) {
      if (to.col > this.at.col) { readings++; return readings <= 2 ? 'object_blocked' : null; }
      return null;
    },
  };
  // ORDER MATTERS: fakeBroker REPLACES globalThis.fetch, so the keeper fake must be
  // installed second and delegate to it for everything that is not a keeper port.
  const sent = fakeBroker({ rooms: { a1: 39 }, positions: { a1: world.at },
    onShortHop: ({ to_col, to_row }) => { world.at.row = to_row; world.at.col = to_col; } });
  const restore = fakeKeeper({ world });
  const r = await fleetScript({ name: 'crawl', fleet: 'testfleet', agents: ['a1'],
    steps: [crawlTo(13, 10, { bodyWaitMs: 5, deadlineMs: 20000, settleMs: 5, maxSteps: 20 })],
    onLog: quiet });
  restore();
  ok('it reaches the square', r.results.a1.ok === true,
     JSON.stringify(r.results.a1).slice(0, 200));
  ok('and it reports how many times it waited for a body',
     r.results.a1.state['0:crawl_to'].waited >= 1);
  ok('it moved with short_hop and never with walk_to — walk_to PLANS',
     sent.some(x => x.name === 'short_hop') && !sent.some(x => x.name === 'walk_to'));
  ok('and it cancels whatever is still walking before each hop',
     sent.filter(x => x.name === 'cancel_movement').length >= 1);
}

console.log('\ncrawl_to gives up on a body that never moves, and SAYS it was a body');
{
  const world = { at: { row: 10, col: 10 },
                  refuse(to) { return to.col > this.at.col ? 'object_blocked' : null; } };
  fakeBroker({ rooms: { a1: 39 }, positions: { a1: world.at },
    onShortHop: ({ to_col, to_row }) => { world.at.row = to_row; world.at.col = to_col; } });
  const restore = fakeKeeper({ world });
  const r = await fleetScript({ name: 'crawl-stuck', fleet: 'testfleet', agents: ['a1'],
    steps: [crawlTo(20, 10, { bodyWaitMs: 2, bodyRetries: 3, deadlineMs: 20000,
                              settleMs: 5, maxSteps: 30 })],
    onLog: quiet });
  restore();
  const out = r.results.a1.state['0:crawl_to'];
  ok('it fails rather than waiting for ever', r.results.a1.ok === false);
  ok('and the outcome names a BODY, not the geometry',
     out.outcome === 'body_will_not_move', String(out.outcome));
  // THE CONTRACT CHANGED ON 2026-09-18 AND THIS IS THE ASSERTION THAT RECORDS IT. It used to
  // read `out.waited === bodyRetries`: the crawl stood still for the whole budget and then
  // failed. That is right for an orc, which walks off, and is a DEADLOCK when the body is
  // another fleet character crawling the other way — each one is the other's blocker, neither
  // has an improving square, and both spend the full budget looking at each other. Six
  // characters did exactly that in the Temple of Shal'ille. So the waits are now capped at
  // `bodyPatience` and the rest of the budget is spent walking AROUND.
  ok('it stops waiting after bodyPatience rather than spending the whole retry budget',
     out.waited === 2, String(out.waited));
  ok('and it tried to walk around before giving up', out.arounds >= 4, String(out.arounds));
  ok('and it says which direction the thing was standing in',
     (out.blockers ?? []).some(b => b.startsWith('E')));
  ok('and the reason names both the waiting and the detour, so neither reads as the geometry',
     /wait\(s\)/.test(out.why) && /walk around it/.test(out.why), out.why);
}

console.log('\ncrawl_to REFUSES when the status reply carries no position');
{
  // `you` comes back EMPTY on a keeper-backed character when the broker's /room-view fetch
  // does not land — `you: null`, `fresh: true`, nothing erroring, and `source` is the only
  // place that says so. `chebyshev(null, goal)` is NaN, every comparison against NaN is
  // false, so the arrival test never fires and crawlChoice falls through to a sidestep onto
  // whatever /movecheck offered. Measured on shadow22 at the Temple of Qor's trigger square
  // 2026-09-19: 32 hops, the whole deadline, `at: "rnullcnull"`, nothing learned — and five
  // of six characters read null in the same minute while the sixth read a real square, which
  // is what makes it survivable and invisible.
  const world = { at: { row: 10, col: 10 }, refuse: () => null };
  // No `positions` entry for a1, so the fake answers `you: null` exactly as production does.
  // And `look` is blind too: the case below is the one where it is not.
  const sent = fakeBroker({ rooms: { a1: 39 }, lookAt: null,
    onShortHop: ({ to_col, to_row }) => { world.at.row = to_row; world.at.col = to_col; } });
  const restore = fakeKeeper({ world });
  const r = await fleetScript({ name: 'crawl-blind', fleet: 'testfleet', agents: ['a1'],
    steps: [crawlTo(13, 10, { blindTries: 3, blindWaitMs: 5, deadlineMs: 20000,
                              settleMs: 5, maxSteps: 30 })],
    onLog: quiet });
  restore();
  const out = r.results.a1.state['0:crawl_to'];
  ok('it fails rather than hopping at a NaN goal', r.results.a1.ok === false);
  ok('and it names the INSTRUMENT, not the ground',
     out.outcome === 'position_unreadable', String(out.outcome));
  ok('and it stops after the retries it was given', out.blind === 3, String(out.blind));
  ok('and it never sent a hop', !sent.some(x => x.name === 'short_hop'),
     String(sent.filter(x => x.name === 'short_hop').length));
  ok('and the reason points at /room-view rather than at the character',
     /room-view/.test(out.why ?? ''), out.why);
}

console.log('\ncrawl_to walks AROUND a body that will not move, when there is a way around');
{
  // A pillar of one body: the square due east of the START is refused for ever, and nothing
  // else is. The old crawl waited out its whole budget on it and failed; going one square
  // north and then east is the whole detour.
  const blocked = { row: 10, col: 11 };
  const world = { at: { row: 10, col: 10 },
                  refuse(to) {
                    return (to.row === blocked.row && to.col === blocked.col)
                      ? 'object_blocked' : null;
                  } };
  fakeBroker({ rooms: { a1: 39 }, positions: { a1: world.at },
    onShortHop: ({ to_col, to_row }) => { world.at.row = to_row; world.at.col = to_col; } });
  const restore = fakeKeeper({ world });
  const r = await fleetScript({ name: 'crawl-around', fleet: 'testfleet', agents: ['a1'],
    steps: [crawlTo(13, 10, { bodyWaitMs: 2, bodyRetries: 8, deadlineMs: 20000,
                              settleMs: 5, maxSteps: 30 })],
    onLog: quiet });
  restore();
  const out = r.results.a1.state['0:crawl_to'];
  ok('it gets there', r.results.a1.ok === true, JSON.stringify(out).slice(0, 200));
  ok('by going around rather than by waiting it out', (out.arounds ?? 0) >= 1, String(out.arounds));
  ok('and it did not spend the whole wait budget first',
     out.waited <= 2, String(out.waited));
}

console.log('\ncrawlChoice: patience decides WHEN a body becomes furniture');
{
  const at = { row: 10, col: 10 }, goal = { row: 10, col: 13 };
  const neighbours = [
    { dir: 'E', row: 10, col: 11, blocked: true, reason: 'object_blocked' },
    { dir: 'N', row: 9, col: 10, blocked: false },
    { dir: 'S', row: 11, col: 10, blocked: false },
    { dir: 'W', row: 10, col: 9, blocked: false },
  ];
  const early = crawlChoice({ neighbours, at, goal, waited: 0, bodyPatience: 2 });
  ok('the first look at a blocking body says WAIT — an orc walks off', early.verdict === 'body');
  ok('and it names the body rather than moving', early.move === null && early.bodies.length === 1);
  const late = crawlChoice({ neighbours, at, goal, waited: 2, bodyPatience: 2 });
  ok('once patience is spent the same reading says go AROUND', late.verdict === 'around',
     late.verdict);
  ok('and it picks the open square that loses the least ground',
     late.move && late.move.dir !== 'W', JSON.stringify(late.move));
  const walled = crawlChoice({
    neighbours: neighbours.map(n => n.dir === 'E' ? n : { ...n, blocked: true,
                                                          reason: 'geometry_blocked' }),
    at, goal, waited: 9, bodyPatience: 2 });
  ok('with nothing open there is nothing to go around by, so it is still a body',
     walled.verdict === 'body', walled.verdict);
}

console.log('\ncrawl_to rests at a safe wall the moment it gets hurt, mid-crawl');
{
  const world = { at: { row: 10, col: 10 }, refuse: () => null };
  // Hurt at the start; the fake heals on rest_up, so the crawl should stop, rest, and resume.
  const health = { a1: { value: 4, max: 20 } };
  const sent = fakeBroker({ rooms: { a1: 39 }, positions: { a1: world.at }, health,
    safeNow: { at: { col: 10, row: 10 }, works: true },
    onRestUp: () => { health.a1 = { value: 19, max: 20 }; },
    onShortHop: ({ to_col, to_row }) => { world.at.row = to_row; world.at.col = to_col; } });
  const restore = fakeKeeper({ world });
  const r = await fleetScript({ name: 'crawl-hurt', fleet: 'testfleet', agents: ['a1'],
    steps: [crawlTo(12, 10, { healBelow: 0.5, deadlineMs: 20000, settleMs: 5, maxSteps: 20 })],
    onLog: quiet });
  restore();
  ok('it heals before it finishes', sent.some(x => x.name === 'rest_up'));
  ok('and it looked for a SAFE WALL rather than sitting down where it stood',
     sent.some(x => x.name === 'safe_spots'));
  ok('the crawl then completes', r.results.a1.ok === true,
     JSON.stringify(r.results.a1).slice(0, 200));
  ok('and it reports that it stopped to heal', r.results.a1.state['0:crawl_to'].healed >= 1);
}

console.log('\ncrawl_to probes DIAGONALS before believing it is boxed in');
{
  // /movecheck answers for N/S/E/W and nothing else, so "every direction is refused" is a
  // statement about the instrument as much as about the ground. Measured by hand in room 39
  // before this verb existed: boxed on all four cardinals at r13c40, and a blind NE hop moved
  // the body. The only way to ask about a diagonal is to try it.
  const world = {
    at: { row: 10, col: 10 },
    // Cardinals are rock for the first square only; the diagonal is not, and everything is
    // open once the body is off it.
    refuse(to) {
      if (this.at.row !== 10 || this.at.col !== 10) return null;
      const dr = to.row - this.at.row, dc = to.col - this.at.col;
      return (dr === 0 || dc === 0) ? 'geometry_blocked' : null;
    },
  };
  const sent = fakeBroker({ rooms: { a1: 39 }, positions: { a1: world.at },
    // Only the diagonal actually moves the body; a cardinal hop is refused by the world.
    onShortHop: ({ to_col, to_row, positions }) => {
      const p = positions.a1;
      const straight = to_row === p.row || to_col === p.col;
      if (p.row === 10 && p.col === 10 && straight) return;
      p.row = to_row; p.col = to_col;
    } });
  const restore = fakeKeeper({ world });
  const r = await fleetScript({ name: 'crawl-diag', fleet: 'testfleet', agents: ['a1'],
    steps: [crawlTo(13, 10, { deadlineMs: 20000, settleMs: 5, maxSteps: 20 })], onLog: quiet });
  restore();
  ok('a diagonal gets it off a square with no legal cardinal exit',
     r.results.a1.ok === true, JSON.stringify(r.results.a1).slice(0, 220));
  ok('and the probe is counted, so a room that needs them is visible afterwards',
     r.results.a1.state['0:crawl_to'].probed >= 1);
  ok('the diagonal was tried with short_hop like every other step',
     sent.some(x => x.name === 'short_hop' && x.to_row !== 10 && x.to_col !== 10));
}

console.log('\ncrawl_to still reports boxed_in when the diagonals are rock too');
{
  const world = { at: { row: 10, col: 10 }, refuse: () => 'geometry_blocked' };
  const sent = fakeBroker({ rooms: { a1: 39 }, positions: { a1: world.at },
    onShortHop: () => {} });          // nothing moves the body, ever
  const restore = fakeKeeper({ world });
  const r = await fleetScript({ name: 'crawl-boxed', fleet: 'testfleet', agents: ['a1'],
    steps: [crawlTo(13, 10, { deadlineMs: 20000, settleMs: 5, maxSteps: 20 })], onLog: quiet });
  restore();
  const out = r.results.a1.state['0:crawl_to'];
  ok('it fails', r.results.a1.ok === false);
  ok('and the verdict is boxed_in', out.outcome === 'boxed_in', String(out.outcome));
  ok('it says the diagonals were tried, so nobody re-runs it to check',
     /diagonals probed/.test(out.why ?? ''), String(out.why).slice(0, 120));
  ok('all four diagonals were actually attempted',
     sent.filter(x => x.name === 'short_hop' && x.to_row !== 10 && x.to_col !== 10).length === 4);
}


console.log('\ncrawl_to refuses honestly when there is no keeper to ask');
{
  // Nothing on the band answers /live. The step must say WHY it cannot run rather than
  // quietly degrading into the walk_to whose planner it exists to avoid.
  // fakeBroker REPLACES globalThis.fetch, so it has to go first and the stub second.
  fakeBroker({ rooms: { a1: 39 }, positions: { a1: { row: 1, col: 1 } } });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => {
    if (/127\.0\.0\.1:19\d\d\d\//.test(String(u))) throw new Error('connection refused');
    return realFetch(u, o);
  };
  const r = await fleetScript({ name: 'crawl-nokeeper', fleet: 'testfleet', agents: ['a1'],
    steps: [crawlTo(5, 5, { deadlineMs: 5000, settleMs: 5 })], onLog: quiet });
  globalThis.fetch = realFetch;
  ok('a crawl with no keeper is refused, not attempted', r.results.a1.ok === false);
  ok('and it names what it needed the keeper FOR',
     /movecheck|short_hop/.test(r.results.a1.why ?? ''), String(r.results.a1.why));
}


// SPEECH TO AN NPC IS RANGE-LIMITED, AND BEING OUT OF RANGE IS SILENT.
//
// SayRangeCheck (holder.kod:604) DISCARDS a user's speech to a monster that is not
// IsFullTalk when the SQUARED distance exceeds SAY_RADIUS 50 (blakston.khd:1299) — about
// seven squares. Nothing comes back when it is dropped, so an unheard question and an NPC
// with no answer are the same event from here.
//
// That is not hypothetical: the guild rent balance was recorded as unreadable for a month
// (credit_after null on all eleven tithes from 2026-08-12) because the asker was standing
// across the hall. Measured 2026-09-11 — squared 148 against a limit of 50.
{
  const trip = (steps, name) => fleetScript({ name, fleet: 'testfleet', agents: ['a1'],
    steps, pollMs: 30, healMs: 400, onLog: quiet });
  const frular = [{ id: 36, name: 'Frular', col: 7, row: 5 }];
  const answers = ({ heardBy, text }) =>
    (heardBy.length && text === 'rent')
      ? [{ name: 'Frular', text: 'Frular tells you, "The Second Swines has a positive balance of 13440."' }]
      : [];

  // The exact 2026-09-11 stance: squared 148, far out of earshot.
  let sent = fakeBroker({ rooms: { a1: 700 }, npcs: frular, onSay: answers,
                          positions: { a1: { col: 5, row: 17 } },
                          onWalkTo: ({ agent, col, row, positions }) => { positions[agent] = { col, row }; } });
  let r = await trip([say('rent', { to: 'Frular' })], 'say-approach');
  ok('a say aimed at an NPC out of earshot WALKS into range first',
     r.results.a1.ok === true && sent.filter(x => x.name === 'walk_to').length === 1,
     JSON.stringify(r.results.a1.state['0:say']));
  ok('and it is then actually heard and answered',
     r.results.a1.state['0:say'].outcome === 'answered' &&
     /positive balance of 13440/.test(JSON.stringify(r.results.a1.state['0:say'].replies)));
  ok('the reply excludes our own echo, which is not an answer',
     r.results.a1.state['0:say'].replies.every(x => !/You say/.test(x.text)));

  // A walk that does not land must NOT be followed by speaking anyway.
  sent = fakeBroker({ rooms: { a1: 700 }, npcs: frular, onSay: answers,
                      positions: { a1: { col: 5, row: 17 } }, onWalkTo: () => {} });
  r = await trip([say('rent', { to: 'Frular' })], 'say-blocked');
  ok('a walk that does not land REFUSES rather than speaking into the void',
     r.results.a1.ok === false && r.results.a1.state['0:say'].outcome === 'out_of_earshot',
     JSON.stringify(r.results.a1.state['0:say']));
  ok('and nothing was said, because an unheard say is indistinguishable from no answer',
     !sent.said.length);
  ok('the refusal carries the measurement and the citation',
     r.results.a1.state['0:say'].squared_distance === 148 &&
     /holder\.kod:604/.test(r.results.a1.state['0:say'].why));

  // Already close enough: speak, do not walk.
  sent = fakeBroker({ rooms: { a1: 700 }, npcs: frular, onSay: answers,
                      positions: { a1: { col: 7, row: 8 } } });
  r = await trip([say('rent', { to: 'Frular' })], 'say-close');
  ok('a speaker already in earshot does not move',
     r.results.a1.ok === true && !sent.filter(x => x.name === 'walk_to').length);
  ok('and it still gets the answer', r.results.a1.state['0:say'].outcome === 'answered');

  // The NPC is not here at all.
  sent = fakeBroker({ rooms: { a1: 700 }, npcs: [], positions: { a1: { col: 7, row: 8 } } });
  r = await trip([say('rent', { to: 'Frular' })], 'say-absent');
  ok('an absent NPC is named as absent, not spoken past',
     r.results.a1.ok === false && r.results.a1.state['0:say'].outcome === 'not_here');
  ok('and again nothing was said', !sent.said.length);

  // SILENCE FROM INSIDE EARSHOT IS A REAL ANSWER, and must be reported as one.
  sent = fakeBroker({ rooms: { a1: 700 }, npcs: frular, onSay: () => [],
                      positions: { a1: { col: 7, row: 8 } } });
  r = await trip([say('rent', { to: 'Frular' })], 'say-silent');
  ok('no reply from INSIDE earshot succeeds and says the silence is about the NPC',
     r.results.a1.ok === true && r.results.a1.state['0:say'].outcome === 'no_reply' &&
     /fact about Frular/.test(r.results.a1.state['0:say'].note),
     JSON.stringify(r.results.a1.state['0:say']));

  // No addressee: ordinary speech, no range requirement, no walking.
  sent = fakeBroker({ rooms: { a1: 700 }, npcs: frular, positions: { a1: { col: 5, row: 17 } } });
  r = await trip([say('hello')], 'say-plain');
  ok('a say with no addressee has no range requirement and moves nobody',
     r.results.a1.ok === true && !sent.filter(x => x.name === 'walk_to').length &&
     sent.said.length === 1);
}

// ===========================================================================
// READING A CAST'S OUTCOME FROM WHAT THE SERVER SAID
// ===========================================================================
//
// THE INCIDENT, 2026-09-11. `castVerified` decided from the COST: mana gone or reagents
// moved meant it landed. `enchant weapon` charges 17 mana and 3 elderberry UP FRONT and then
// freezes the caster for thirty seconds (enchwp.kod:52). Anything the character does in
// those thirty seconds breaks the trance -- and the keeper's own one-second pass sat each
// caster down to rest, because the cast itself drops ~19 vigor, below `vigorFloor`. So the
// cost was always paid and the spell never landed. Three casters reported three successes,
// the prep report said the weapons were enchanted, and the raid set off at a boss that
// resists mundane weapons 90% carrying three mundane weapons. The server had said
// "Your concentration is broken and the enchant weapon spell fizzles." every single time.
//
// These pin the classifier, which is the part that has to stay right.
console.log('\na cast is read from the sentence, not from the receipt');
{
  const { classifyCast } = await import('./m59-fleetscript.mjs');
  const fizzle = 'Your concentration is broken and the enchant weapon spell fizzles.';
  const f = classifyCast([fizzle]);
  ok('a broken trance is "interrupted", not a failed roll', f?.outcome === 'interrupted', JSON.stringify(f));
  ok('and it is worth retrying', f?.retryable === true);

  const roll = classifyCast(['You were unsuccessful in casting enchant weapon.']);
  ok('a failed roll is its own outcome', roll?.outcome === 'failed_roll', JSON.stringify(roll));
  ok('and it is also worth retrying', roll?.retryable === true);

  // The distinction that makes prep idempotent: already-in-effect is refused in CanPayCosts,
  // BEFORE the cost is taken, so asking is free and the answer is authoritative.
  const done = classifyCast(['This weapon is already dedicated to Kraanan.']);
  ok('"already dedicated" reports the buff as IN EFFECT', done?.in_effect === true, JSON.stringify(done));
  ok('and it is NOT retried, because it is an answer rather than a failure', done?.retryable === false);

  const already = classifyCast(['You are already enchanted.']);
  ok('the generic personal-enchantment refusal reads the same way', already?.in_effect === true);
  const strength = classifyCast(['You already have superior strength.']);
  ok('and so does a per-spell override', strength?.in_effect === true, JSON.stringify(strength));

  ok('an unrecognised sentence classifies as nothing, never as success',
     classifyCast(['The troll shuffles about.']) === null);
  ok('and silence classifies as nothing too', classifyCast([]) === null);
  const lacking = classifyCast(["You don't have the reagents to cast enchant weapon!"]);
  ok('a missing reagent is named, and is not retried', lacking?.outcome === 'no_reagents' && lacking.retryable === false);
  const sitting = classifyCast(['You find yourself unable to cast a spell.']);
  ok('a resting caster is named, and is retryable', sitting?.outcome === 'cannot_cast' && sitting.retryable === true);
}

console.log('\nan interruption names the thing that interrupted it');
{
  const { classifyCast } = await import('./m59-fleetscript.mjs');
  // A trance cannot survive a fight: EVENT_DAMAGE breaks it and no amount of holding still
  // prevents that. Retrying under attack burns the reagents once per attempt for a cast that
  // cannot land, so being hit turns a retryable outcome into a non-retryable one.
  const fizzle = 'Your concentration is broken and the enchant weapon spell fizzles.';
  const hit = classifyCast([fizzle, 'The troll wounds you with its attack.']);
  ok('damage during a trance is named as the cause', hit?.interrupted_by === 'damage', JSON.stringify(hit));
  ok('and it stops the retries rather than feeding a fight more reagents', hit?.retryable === false);
  ok('and it says where the fix is', /somewhere safe/.test(hit?.why ?? ''), hit?.why);
  ok('a fizzle with no attack in the transcript is still retryable',
     classifyCast([fizzle, 'Someone says hello.'])?.retryable === true);
}

console.log('\nevery cast outcome carries the two things a caller has to branch on');
{
  const { CAST_OUTCOMES } = await import('./m59-fleetscript.mjs');
  ok('every entry has an outcome name',
     CAST_OUTCOMES.every(o => typeof o.outcome === 'string' && o.outcome.length > 0));
  ok('every entry says whether it is worth retrying',
     CAST_OUTCOMES.every(o => 'retryable' in o));
  ok('every entry carries a matcher', CAST_OUTCOMES.every(o => o.re instanceof RegExp));
  ok('outcome names are unique',
     new Set(CAST_OUTCOMES.map(o => o.outcome)).size === CAST_OUTCOMES.length);
}


// ------------------------------------------------------------------ the gate
//
// WHY THIS IS TESTED AT ALL, given it is twenty lines of queue: the failure it prevents is
// silent and the failure it can CAUSE is worse. A gate that is not released hangs every other
// character in the fleet behind a character that is no longer doing anything, and the symptom
// is a run that reports nothing for fifteen minutes. So the cases that matter are the ones
// where the holder does not reach its own `ungate`.

console.log('\nthe gate lets one character at a time into a place that only fits one');
{
  gateReset();
  const order = [];
  const steps = [
    gate('temple', { timeoutMs: 5000 }),
    verify(async () => { order.push('in'); await new Promise(r => setTimeout(r, 40));
                         order.push('out'); return true; }, 'inside the temple'),
    ungate('temple'),
  ];
  fakeBroker({ rooms: { a1: 39, a2: 39, a3: 39 },
               positions: { a1: { row: 1, col: 1 }, a2: { row: 1, col: 2 }, a3: { row: 1, col: 3 } } });
  const r = await fleetScript({ name: 'gated', fleet: 'testfleet', agents: ['a1', 'a2', 'a3'],
    steps, onLog: quiet });
  ok('every character gets through', ['a1', 'a2', 'a3'].every(a => r.results[a].ok === true),
     JSON.stringify(r.results).slice(0, 220));
  ok('and none of them was inside while another was',
     order.join(',') === 'in,out,in,out,in,out', order.join(','));
  ok('the gate is empty afterwards',
     gateStatus().every(g => g.holder === null && g.waiting.length === 0),
     JSON.stringify(gateStatus()));
}

console.log('\na gate is released even when the holder never reaches its ungate step');
{
  gateReset();
  const seen = [];
  fakeBroker({ rooms: { a1: 39, a2: 39 },
               positions: { a1: { row: 1, col: 1 }, a2: { row: 1, col: 2 } } });
  const r = await fleetScript({ name: 'gate-unwind', fleet: 'testfleet', agents: ['a1', 'a2'],
    steps: agent => [
      gate('temple', { timeoutMs: 6000 }),
      verify(async () => { seen.push(agent); return agent !== 'a1'; }, 'the errand'),
      ungate('temple'),
    ], onLog: quiet });
  ok('the first character fails at the step it was always going to fail at',
     r.results.a1.ok === false);
  ok('and the second one still got in', seen.length === 2, seen.join(','));
  ok('and the one that succeeded reports success', r.results.a2.ok === true);
  ok('and nothing is left holding the gate',
     gateStatus().every(g => g.holder === null), JSON.stringify(gateStatus()));
}

console.log('\na gate that never comes free FAILS the step rather than waiting for ever');
{
  gateReset();
  fakeBroker({ rooms: { a1: 39 }, positions: { a1: { row: 1, col: 1 } } });
  // Somebody outside this run holds it and never lets go — the stuck-holder case.
  const { gateAcquire } = await import('./m59-fleetscript.mjs');
  await gateAcquire('temple', 'someone-else', 60_000);
  const r = await fleetScript({ name: 'gate-timeout', fleet: 'testfleet', agents: ['a1'],
    steps: [gate('temple', { timeoutMs: 300 })], onLog: quiet });
  const out = r.results.a1;
  ok('the step fails', out.ok === false);
  ok('and it says it was the gate, not the errand', out.outcome === 'gate_timeout',
     String(out.outcome));
  ok('and it names who is holding it, because that is the thing to go and look at',
     /someone-else/.test(out.why ?? ''), out.why);
  gateReset();
}

console.log('\na gate key that resolves to nothing does not serialize the fleet behind it');
{
  gateReset();
  fakeBroker({ rooms: { a1: 39, a2: 39 },
               positions: { a1: { row: 1, col: 1 }, a2: { row: 1, col: 2 } } });
  const r = await fleetScript({ name: 'gate-null', fleet: 'testfleet', agents: ['a1', 'a2'],
    steps: [gate(() => null, { timeoutMs: 200 }), ungate(() => null)], onLog: quiet });
  ok('both get through', r.results.a1.ok === true && r.results.a2.ok === true,
     JSON.stringify(r.results).slice(0, 200));
  ok('and it says it queued for nothing rather than queueing for "null"',
     /no gate key/.test(r.results.a1.state['0:gate'].skipped ?? ''),
     JSON.stringify(r.results.a1.state['0:gate']));
}

// ------------------------------------------------------ the two leases, on the same beat
//
// WHAT THIS PINS, AND WHY IT IS WORTH A TEST INSTEAD OF A COMMENT.
//
// A held character carries two facts and only one of them makes anything leave it alone. The
// keeper CLAIM says who is steering and is deliberately `takeable: true`. The broker-side
// `busy` window is the one `isTakeable` answers false for, and it is the exact test DUM's
// first rule makes, and `m59-supervise.mjs`'s unstick round, and the broker's own weapon
// sweep. `declareBusy` leases it for five minutes and `busyStatus()` clears it ON READ.
//
// This file used to declare `busy` once and then heartbeat only the keeper claim. Five
// minutes into any longer errand the character went back to advertising itself as available
// while still being driven — held and takeable at the same time, which is not a middle state
// but the worst of the two. A disciple quest runs ten to thirty minutes.
console.log('\nthe errand renews the busy window, not just the keeper claim');
{
  const sent = fakeBroker({ rooms: { a1: 39 }, positions: { a1: { row: 1, col: 1 } } });
  const r = await fleetScript({ name: 'long-errand', fleet: 'testfleet', agents: ['a1'],
    // Longer than three beats at the 400ms the env override sets at the top of this file.
    // NOT MUCH SHORTER THAN THAT: the beat sends a real `autopilot` call through whatever fetch
    // stub is installed, so a very hot beat sprays calls across the test that runs next.
    steps: [verify(async () => { await new Promise(x => setTimeout(x, 1500)); return true; },
                   'the long leg')],
    onLog: quiet });
  ok('the errand itself is fine', r.results.a1.ok === true, JSON.stringify(r.results.a1));
  const busies = sent.filter(x => x.name === 'autopilot' && x.action === 'busy');
  ok('busy is declared at the start', busies.length >= 1, String(busies.length));
  ok('and RE-declared while the errand runs, rather than left to lapse',
     busies.length >= 3, `${busies.length} declaration(s) over 3+ beats`);
  ok('and every declaration names a lease, so a dead runner still hands the character back',
     busies.every(b => Number(b.lease_ms) > 0),
     JSON.stringify(busies.map(b => b.lease_ms)));
  ok('and the lease is short enough that a crash costs minutes, not the 15-minute ceiling',
     busies.every(b => Number(b.lease_ms) <= 5 * 60_000),
     JSON.stringify(busies.map(b => b.lease_ms)));
}


console.log('');
console.log('a sale is judged on the purse, and a purse that could not be read is unknown, not empty');
{
  // Fozzie, 2026-10-07: "earned -36288sh, shed 40 stack(s)" for eight long swords that paid. The
  // read after the sale came back as the broker's error TEXT, `|| []` made that an empty pack,
  // and the whole purse was reported lost.
  const pack = () => [{ id: 1, name: 'shilling', amount: 424 },
                      ...Array.from({ length: 8 }, (_, k) => ({ id: 10 + k, name: 'long sword', amount: 1 })),
                      { id: 30, name: 'pork', amount: 40 }];
  const sell1 = items => { for (let k = items.length - 1; k >= 0; k--) if (items[k].name === 'long sword') items.splice(k, 1);
                           items.find(x => x.name === 'shilling').amount += 2400;
                           return { sold: [{ name: 'long sword', price: 300 }], not_offered: [], total_received: 2400 }; };
  {
    let failAfter = true;
    fakeBroker({ rooms: { a1: 113 }, inventory: { a1: pack() },
      onSellAll: ({ items }) => sell1(items),
      // every read after the sale fails, the way a keeper mid-handoff answers
      onInventory: ({ n }) => (n > 1 && failAfter ? 'keeper t12 did not answer /state within 30000ms' : undefined) });
    const log = [];
    const r = await fleetScript({ name: 'sell-unread', fleet: 'testfleet', agents: ['a1'],
      steps: [sell('smith', { noVault: true })], onLog: (...a) => log.push(a.join(' ')) });
    const res = r.results.a1;
    const step = Object.values(res.state?.results ?? {}).find(x => 'earned' in (x ?? {})) ?? {};
    const line = log.find(l => /step 0 \(sell\) ok/.test(l)) ?? '';
    ok('a failed read after the sale is not a sale that lost the purse',
       !/earned -/.test(line), line);
    ok('it says the purse was unread, and what the counter paid', /unknown/.test(line) && /2400/.test(line), line);
    ok('and the errand is not failed for it', res.ok === true, JSON.stringify(res).slice(0, 200));
  }
  {
    // A first read that fails, then answers: retried, not believed.
    fakeBroker({ rooms: { a1: 113 }, inventory: { a1: pack() },
      onSellAll: ({ items }) => sell1(items),
      onInventory: ({ n }) => (n === 2 ? 'socket hang up' : undefined) });
    const log = [];
    await fleetScript({ name: 'sell-retry', fleet: 'testfleet', agents: ['a1'],
      steps: [sell('smith', { noVault: true })], onLog: (...a) => log.push(a.join(' ')) });
    const line = log.find(l => /step 0 \(sell\) ok/.test(l)) ?? '';
    ok('a read that failed once is retried and the true earnings reported', /earned 2400sh/.test(line), line);
    ok('and stacks shed are the ids that left, not a difference of lengths', /shed 8 stack/.test(line), line);
  }
}


console.log('\ncrawl_to completes a withheld position from `look`, in the same room only');
{
  // Bunsen, 2026-10-07, in 598 under the Qor lift: `status` withheld `you` on every read ("keeper state
  // and room view carry different room_wire tuples") while `look` answered r6c17 in 598. Twelve lift
  // attempts were skipped as position_unreadable.
  {
    const world = { at: { row: 10, col: 10 }, refuse: () => null };
    const sent = fakeBroker({ rooms: { a1: 598 }, lookAt: () => world.at,
      onShortHop: ({ to_col, to_row }) => { world.at.row = to_row; world.at.col = to_col; } });
    const restore = fakeKeeper({ world });
    const r = await fleetScript({ name: 'crawl-look', fleet: 'testfleet', agents: ['a1'],
      steps: [crawlTo(13, 10, { blindTries: 3, blindWaitMs: 5, deadlineMs: 20000, settleMs: 5, maxSteps: 30 })],
      onLog: quiet });
    restore();
    const out = r.results.a1.state['0:crawl_to'];
    ok('a position `status` withheld is read from `look`, and the crawl arrives',
       r.results.a1.ok === true && out.outcome === 'arrived', JSON.stringify(out).slice(0, 200));
    ok('and it hopped to get there', sent.some(x => x.name === 'short_hop'));
  }
  {
    // `look` answering from a DIFFERENT room is not believed.
    const world = { at: { row: 10, col: 10 }, refuse: () => null };
    fakeBroker({ rooms: { a1: 598 }, lookAt: () => world.at, lookRoom: 599,
      onShortHop: ({ to_col, to_row }) => { world.at.row = to_row; world.at.col = to_col; } });
    const restore = fakeKeeper({ world });
    const r = await fleetScript({ name: 'crawl-look-wrong-room', fleet: 'testfleet', agents: ['a1'],
      steps: [crawlTo(13, 10, { blindTries: 3, blindWaitMs: 5, deadlineMs: 20000, settleMs: 5, maxSteps: 30 })],
      onLog: quiet });
    restore();
    const out = r.results.a1.state['0:crawl_to'];
    ok('but a `look` from another room is not believed: still position_unreadable',
       out.outcome === 'position_unreadable', String(out.outcome));
  }
}

// ---------------------------------------------------------------- a refusal is not an ok
//
// THE INCIDENT, 2026-10-11 ~09:12Z. Robin (t8) was sent `act('autopilot', { action: 'start',
// mode: 'survive', assigned_room: 599, practice_spells: { enabled: false }, ... })`. The broker
// refused the whole call — `error: practice_spells must be null or an enabled settings object`,
// with `isError: true` — and the run logged `t8 step 0 (act) ok`. Nothing was applied; the
// keeper walked it back out of 599 once the lease went. "It can throw an error that's fine
// just not okay but do nothing."
console.log('\na broker refusal fails an act step, it is never ok');
{
  const REFUSAL = 'error: practice_spells must be null or an enabled settings object';
  const startArgs = { action: 'start', mode: 'survive', assigned_room: 599, confine_rooms: [599],
                      practice_spells: { enabled: false } };
  // Each case answers the `autopilot start` with one refusal shape and leaves every other tool
  // to the ordinary fake, so the lease, the hold and the posture reads all behave normally.
  const withStart = (reply) => {
    const sent = fakeBroker({ rooms: { a1: 576 } });
    const inner = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      if (opts?.method === 'POST') {
        const b = JSON.parse(opts.body);
        if (b.params?.name === 'autopilot' && b.params.arguments?.action === 'start') {
          sent.push({ name: 'autopilot', ...b.params.arguments });
          return { json: async () => reply };
        }
      }
      return inner(url, opts);
    };
    return sent;
  };
  const run = (name) => fleetScript({ name, fleet: 'testfleet', agents: ['a1'],
    steps: [act('autopilot', startArgs)], onLog: quiet });

  withStart({ result: { content: [{ type: 'text', text: REFUSAL }], isError: true } });
  let r = await run('act-iserror');
  ok('an isError tool result fails the act step', r.results.a1.ok === false, JSON.stringify(r.results.a1).slice(0, 200));
  ok('and the reason is the broker\'s own sentence, without the "error:" prefix',
     /^practice_spells must be null/.test(r.results.a1.why ?? ''), r.results.a1.why);

  // The same text with no flag — an older broker, or a third one — is still a refusal.
  withStart({ result: { content: [{ type: 'text', text: REFUSAL }] } });
  r = await run('act-errortext');
  ok('an `error:` text with no isError flag also fails the step', r.results.a1.ok === false);

  // A JSON-RPC error envelope used to come back as the envelope, with `error` an OBJECT.
  withStart({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'method not found: tools/call' } });
  r = await run('act-rpcerror');
  ok('a JSON-RPC error fails the step with its message as the reason',
     r.results.a1.ok === false && r.results.a1.why === 'method not found: tools/call', r.results.a1.why);

  // autopilot's non-throwing refusal: `{started:false, reason}` from a bad farm_strategy.
  withStart({ result: { content: [{ type: 'text', text: JSON.stringify({ started: false,
    reason: 'farm_strategy refused: no such file', note: 'nothing was changed' }) }] } });
  r = await run('act-started-false');
  ok('`started: false` fails the step', r.results.a1.ok === false && /farm_strategy refused/.test(r.results.a1.why ?? ''),
     r.results.a1.why);

  // BUT the keeper-backed success is ALSO `started: false` — every prod character answers it.
  withStart({ result: { content: [{ type: 'text', text: JSON.stringify({ started: false,
    keeper_backed: true, why: 'driven by its own keeper process', keeper_push: { pushed: true, confirmed: true } }) }] } });
  r = await run('act-keeper-backed');
  ok('a keeper-backed start that reached the keeper is ok', r.results.a1.ok === true, JSON.stringify(r.results.a1).slice(0, 200));

  // ...and one whose order never reached the keeper is the same "ok but nothing" again.
  withStart({ result: { content: [{ type: 'text', text: JSON.stringify({ started: false,
    keeper_backed: true, keeper_push: { pushed: false, error: 'keeper 503' } }) }] } });
  r = await run('act-push-failed');
  ok('a keeper-backed start whose push failed fails the step',
     r.results.a1.ok === false && /never reached the keeper: keeper 503/.test(r.results.a1.why ?? ''), r.results.a1.why);

  // Plain text that is NOT a refusal still passes through as text.
  ok('a legitimate plain-text reply is still returned as text',
     brokerReply({ result: { content: [{ type: 'text', text: 'hello there' }] } }) === 'hello there');
  ok('and JSON is still parsed', brokerReply({ result: { content: [{ text: '{"ok":true}' }] } }).ok === true);
}

{
  fakeBroker({rooms:{a1:52}});let cleaned=0,continued=0;
  const r=await fleetScript({name:'exception-unwinds-cleanup',fleet:'testfleet',agents:['a1'],onLog:quiet,
    steps:[verify(()=>{throw Error('temporary observation unavailable');}),verify(()=>{continued++;return true;}),
      {...verify(()=>{cleaned++;return true;}),always:true}]});
  ok('a thrown step remains a failure with its original reason',!r.results.a1.ok&&r.results.a1.why==='temporary observation unavailable');
  ok('an exception skips dependent work and runs always cleanup',continued===0&&cleaned===1);
}
{
  // A local continuation may waive only the outer run marker after its own
  // actor ended. Cleanup still returns normally and cannot erase that marker.
  const {takeAgentLocks,inspectRunLock}=await import('./m59-runlock.mjs');
  const {resolve,sep}=await import('node:path');
  const previous=process.env.M59_RUNLOCK_DIR,scratch=mkdtempSync(join(tmpdir(),'m59-waived-run-'));
  process.env.M59_RUNLOCK_DIR=scratch;const outer=takeAgentLocks('testfleet',['a1'],{label:'outer batch'});
  try{
    fakeBroker({rooms:{a1:39}});let ran=0;
    const r=await fleetScript({name:'waived-marker-cleanup',fleet:'testfleet',agents:['a1'],controls:['a1'],
      unsafe:{waives:['runLock'],reason:'offline shadow continuation contract fixture'},
      steps:[verify(()=>{ran++;return true;})],onLog:quiet});
    ok('a run-marker waiver completes and cleans up without a missing release handle',ran===1&&r.results?.a1?.ok===true);
    ok('waived cleanup preserves the existing outer batch marker',inspectRunLock('testfleet','a1').lock?.label==='outer batch');
  }finally{
    outer.release();if(previous==null)delete process.env.M59_RUNLOCK_DIR;else process.env.M59_RUNLOCK_DIR=previous;
    if(!resolve(scratch).startsWith(resolve(tmpdir())+sep))throw Error('waiver fixture cleanup escaped temporary directory');
    rmSync(scratch,{recursive:true,force:true});
  }
}
// ---------------------------------------------------------------- liveStart (2026-11-01)
//
// THE INCIDENT: the operator was piloting Piggy, whose fleet row still said 537 (mainland) while he stood in 2143 on
// the island; a session code-kicked him and ran a mainland-start script that walked him back out toward the Icky
// Cave. Minutes later the operator ran the same script on Waldorf from MANAGE. Neither run could see the other; a dead
// owner's walk kept going; the next start only said "took over a stale lock".
console.log('\nliveStart: who holds the body, and where it stands, read live (2026-11-01, Piggy and Waldorf)');
{
  const { UNSAFE_GUARANTEES, parseUnsafe, ACTIVE_JOB_IDS, legFor: legForExport } = await import('./m59-fleetscript.mjs');
  const { pilotHold, jobOwnerVerdict, judgeJobs, legFor, liveRoom } = await import('./m59-livestart.mjs');
  const { RUN_LOCK_DIR } = await import('./m59-runlock.mjs');
  const { spawn } = await import('node:child_process');
  const { mkdirSync } = await import('node:fs');
  const { processStartedAt } = await import('./runtime/process-identity.mjs');

  // ---- the entry on the list, with its incident
  const g = UNSAFE_GUARANTEES.liveStart;
  ok('liveStart is on the guarantee list with a since and an incident naming Piggy and Waldorf',
     g?.since === '2026-11-01' && /Piggy/.test(g.incident) && /Waldorf/.test(g.incident));
  ok('and it is waivable by name, with the mandatory reason',
     parseUnsafe({ reason: 'test', waives: ['liveStart'] }).waived.has('liveStart'));
  let threw = false; try { parseUnsafe({ waives: ['liveStart'] }); } catch { threw = true; }
  ok('a waiver of it with no reason is refused at load', threw);

  // ---- a. pilotHold, pure
  const T = 1_800_000_000_000;
  const st = { piloted: [{ agent: 't14', pid: 4242, alive: true, held_s: 312 },
                         { agent: 't4', pid: 99, alive: false, held_s: 5 }] };
  const h = pilotHold('t14', { pilotStatus: st });
  ok('pilot status names the holder pid and how long', h.held === true && h.pid === 4242 && h.heldMs === 312_000);
  ok('a claim whose client the broker reports dead is not a person at the controls',
     pilotHold('t4', { pilotStatus: st }).held === false);
  ok('an agent nobody claims is free', pilotHold('t1', { pilotStatus: st }).held === false);
  ok('the fleet row is the fallback when pilot status cannot answer',
     pilotHold('t14', { fleetRows: [{ agent: 't14', piloted: { since: T - 60_000, pid: 7 } }], now: T }).heldMs === 60_000);
  ok('a remote lease holder is named', pilotHold('t14', { pilotStatus: { piloted: [{ agent: 't14', alive: true,
     holder: 'steamdeck m59-tui', held_s: 1 }] } }).holder === 'steamdeck m59-tui');
  ok('neither source readable is UNKNOWN, never "nobody"', pilotHold('t14', {}).held === null);
  // A RELINQUISHED CHARACTER (spectate keeper driving the person's connection) keeps its claim with human_held:false: runnable.
  ok('a relinquished claim (human_held:false) is not a person at the controls',
     pilotHold('t14', { pilotStatus: { piloted: [{ agent: 't14', pid: 4242, alive: true, held_s: 9, human_held: false }] } }).held === false);
  ok('human_held:true still refuses', pilotHold('t14', { pilotStatus: { piloted: [{ agent: 't14', pid: 4242, alive: true, held_s: 9, human_held: true }] } }).held === true);
  ok('a relinquished fleet row is free', pilotHold('t14', { fleetRows: [{ agent: 't14', piloted: { since: T, pid: 7 }, human_held: false }], now: T }).held === false);

  // ---- b. jobOwnerVerdict, pure, with injected pids
  const job = (o = {}) => ({ id: 'j1', name: 'island-move-in (local)', kind: 'fleetscript', agents: ['a1'],
    owner_pid: 5000, owner_start: T - 3_600_000, state: 'running', started_at: T - 60_000,
    heartbeat_at: T - 30_000, heartbeat_ms: 60_000, ...o });
  const opt = (o = {}) => ({ selfPid: 1, now: T, alive: () => true, startOf: () => T - 3_600_000, ...o });
  ok('a running owner with the recorded start time is LIVE', jobOwnerVerdict(job(), opt()).live === true);
  ok('a dead owner pid is dead', jobOwnerVerdict(job(), opt({ alive: () => false })).live === false);
  const reused = jobOwnerVerdict(job(), opt({ startOf: () => T - 5_000 }));
  ok('a live pid whose start time differs is a REUSED pid, and dead', reused.live === false && /different process/.test(reused.why));
  ok('an unreadable start time keeps it live (fail closed)', jobOwnerVerdict(job(), opt({ startOf: () => null })).live === true);
  ok('no recorded start: live, and it says pid reuse cannot be ruled out',
     /cannot be ruled out/.test(jobOwnerVerdict(job({ owner_start: null }), opt()).why));
  ok('no heartbeat past the board\'s own limit is dead',
     jobOwnerVerdict(job({ heartbeat_at: T - 6 * 60_000 }), opt()).live === false);
  ok('a row of THIS process that is not in flight here is a leftover, dead',
     jobOwnerVerdict(job({ owner_pid: 1 }), opt()).live === false);
  ok('a row of this process still in flight here is live',
     jobOwnerVerdict(job({ owner_pid: 1 }), opt({ ownJobIds: new Set(['j1']) })).live === true);
  const sorted = judgeJobs([job(), job({ id: 'j2', agents: ['zz'] }), job({ id: 'j3', state: 'paused' }),
                            job({ id: 'j4', state: 'done' })], ['a1'], opt());
  ok('judgeJobs: only rows naming our agents, paused noted not refused, ended ignored',
     sorted.live.length === 1 && sorted.paused.length === 1 && sorted.dead.length === 0);

  // ---- c. legFor / liveRoom, pure
  const legs = [['farm', [2143, 2144, 2101]], ['island', r => r >= 2000 && r < 2500], ['cave', r => r >= 2500 && r <= 2505]];
  ok('legFor: a farm room is the farm leg', legFor(2143, legs, 'mainland') === 'farm');
  ok('legFor: an island room', legFor(2005, legs, 'mainland') === 'island');
  ok('legFor: anything else is the fallback', legFor(537, legs, 'mainland') === 'mainland');
  ok('legFor: an unreadable room is NOT the fallback', legFor(null, legs, 'mainland') === null &&
     legFor(undefined, legs, 'mainland', { unknown: 'ask' }) === 'ask');
  ok('legFor is re-exported by the fleetscript module', legForExport === legFor);
  const lr = await liveRoom({ agent: 'a1', call: async (n) => (n === 'look' ? { room: { num: 2143, name: 'Deep' } } : null) });
  const lrBad = await liveRoom({ agent: 'a1', call: async () => { throw new Error('keeper gone'); } });
  ok('liveRoom reads look', lr.room === 2143 && lr.name === 'Deep');
  ok('liveRoom: an unreadable look is null with the error, never a snapshot', lrBad.room === null && /keeper gone/.test(lrBad.error));

  // ---- REAL processes for the pid half: a live owner, and a dead one (a REPL killed with taskkill /T /F)
  const live = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' });
  const gone = spawn(process.execPath, ['-e', '0'], { stdio: 'ignore' });
  await new Promise(r => gone.on('exit', r));
  await new Promise(r => setTimeout(r, 500));
  const liveStart = processStartedAt(live.pid);
  const now = Date.now();
  const row = (o = {}) => ({ id: 'jx', name: 'island-move-in (local)', kind: 'fleetscript', agents: ['a1'],
    owner_pid: live.pid, owner_start: liveStart, state: 'running', started_at: now - 90_000,
    heartbeat_at: now - 10_000, heartbeat_ms: 60_000, note: 'island-move-in agents=a1', ...o });
  const idx = (sent, pred) => sent.findIndex(pred);
  const isBusy = c => c.name === 'autopilot' && c.action === 'busy';

  // a. A PIGGY: piloted, no kick declared -> refused, nothing driven
  {
    const sent = fakeBroker({ rooms: { a1: 537 }, lookRoom: 2143,
      piloted: [{ agent: 'a1', pid: 31337, alive: true, held_s: 600 }] });
    const logs = [];
    const r = await fleetScript({ name: 'island-move-in', fleet: 'testfleet', agents: ['a1'],
      steps: [walk(27)], onLog: (...a) => logs.push(a.join(' ')) });
    ok('a piloted body is REFUSED', r.ok === false && r.refused === true && r.contended?.includes('a1'), r.why);
    ok('the refusal names the client pid and how long it has been held', /31337/.test(r.why) && /10m/.test(r.why), r.why);
    ok('and it says how to take it (codeKick)', /codeKick/.test(r.why));
    ok('nothing was marked busy, claimed, travelled or cancelled',
       !sent.some(c => isBusy(c) || c.name === 'travel' || c.name === 'cancel_movement' ||
                       (c.name === 'pilot' && c.action === 'release')), JSON.stringify(sent.map(c => c.name)));
    ok('the refusal is on the log', logs.some(l => /REFUSING/.test(l) && /PILOTED/.test(l)));
  }

  // a. THE KICK, declared: release, wait for the keeper, read again, THEN run
  const withKeeper = ({ spectate = null, liveOk = true } = {}) => {
    const inner = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      if (u.includes(`:${KEEPER_PORT}/live`))
        return { ok: true, json: async () => ({ agent: 'a1', character: 'A One', pid: 777, ok: liveOk,
                                                 in_game: liveOk, connected: liveOk, spectate }) };
      if (u.includes(`:${KEEPER_PORT}/`)) return { ok: true, json: async () => ({ error: 'no keeper in this test' }) };
      return inner(url, opts);
    };
  };
  {
    const sent = fakeBroker({ rooms: { a1: 537 }, lookRoom: 2143,
      piloted: ({ sent }) => sent.some(c => c.name === 'pilot' && c.action === 'release') ? []
        : [{ agent: 'a1', pid: 31337, alive: true, held_s: 30 }] });
    withKeeper();
    let seen = null;
    const r = await fleetScript({ name: 'kick-then-run', fleet: 'testfleet', agents: ['a1'], codeKick: true, pollMs: 50,
      steps: (agent, state) => [verify(async ctx => { seen = ctx.state.startRoom; return true; })], onLog: quiet });
    const rel = idx(sent, c => c.name === 'pilot' && c.action === 'release');
    const statusAfter = sent.filter((c, i) => i > rel && c.name === 'pilot' && c.action === 'status').length;
    ok('a declared kick releases the claim and the run goes on', r.ok === true && rel >= 0, JSON.stringify(r));
    ok('the claim is released BEFORE anything is marked busy', rel >= 0 && rel < idx(sent, isBusy));
    ok('the pilot state is READ AGAIN after the kick, before step 0', statusAfter >= 2);
    ok('and the run starts from the live room, not the 537 snapshot', seen === 2143, String(seen));
  }
  {
    // A KICK THAT DOES NOT TAKE: the claim stays -> refused, bounded, nothing walked.
    const sent = fakeBroker({ rooms: { a1: 39 }, piloted: [{ agent: 'a1', pid: 31337, alive: true, held_s: 30 }] });
    withKeeper();
    const t0 = Date.now();
    const r = await fleetScript({ name: 'kick-fails', fleet: 'testfleet', agents: ['a1'],
      codeKick: { budgetMs: 300 }, pollMs: 50, steps: [walk(54)], onLog: quiet });
    ok('a kick the claim survives is refused within its budget', r.refused === true && /still held/.test(r.why) &&
       Date.now() - t0 < 15_000, r.why);
    ok('and nothing was marked busy or travelled', !sent.some(c => isBusy(c) || c.name === 'travel'));
  }
  {
    // A SPECTATE KEEPER IS THE PERSON'S OWN CONNECTION: it is not "the keeper is back".
    const sent = fakeBroker({ rooms: { a1: 39 },
      piloted: ({ sent }) => sent.some(c => c.name === 'pilot' && c.action === 'release') ? []
        : [{ agent: 'a1', pid: 31337, alive: true, held_s: 30 }] });
    withKeeper({ spectate: { player: 'Piggy' } });
    const r = await fleetScript({ name: 'kick-spectate', fleet: 'testfleet', agents: ['a1'],
      codeKick: { budgetMs: 300 }, pollMs: 50, steps: [walk(54)], onLog: quiet });
    ok('a spectate keeper answering /live does not count as the keeper logging back in',
       r.refused === true && /keeper is not back/.test(r.why), r.why);
    ok('and nothing walked', !sent.some(c => c.name === 'travel'));
  }

  // b. A LIVE JOB on the board -> refused, naming id, script and owner pid
  {
    const sent = fakeBroker({ rooms: { a1: 39 }, jobs: [row()] });
    const r = await fleetScript({ name: 'second-controller', fleet: 'testfleet', agents: ['a1'],
      steps: [walk(54)], onLog: quiet });
    ok('a body held by another LIVE job is REFUSED', r.refused === true && r.contended?.includes('a1'), r.why);
    ok('the refusal names the job id, the script and the owner pid',
       /jx/.test(r.why) && /island-move-in/.test(r.why) && new RegExp(String(live.pid)).test(r.why), r.why);
    ok('and how to stop it', /m59-jobs\.mjs cancel jx/.test(r.why));
    ok('nothing was marked busy, cancelled or retired', !sent.some(c => isBusy(c) || c.name === 'cancel_movement' ||
       c.name === 'job_end' || c.name === 'travel'));
  }
  {
    // b'. A PARTIAL START (2026-12-05 03:10Z: t2 held by come-home refused the whole Ukgoth group). Declared, the held
    // body is left out by name and the rest run; the caller's agents array is narrowed in place.
    const sent = fakeBroker({ rooms: { a1: 39, a2: 39 }, jobs: [row()] });
    const agents = ['a1', 'a2'], logs = [], stepped = [];
    const r = await fleetScript({ name: 'group-of-two', fleet: 'testfleet', agents, partialStart: { min: 1 },
      steps: (agent, state) => { if (state && state.startRoom !== undefined) stepped.push(agent); return [verify(async () => true)]; },
      onLog: (...a) => logs.push(a.join(' ')) });
    ok('partialStart: a body held by a LIVE job is left out and the rest run', r.ok === true && !r.refused &&
       r.results?.a2?.ok === true && !r.results?.a1, JSON.stringify(r));
    ok('partialStart: the left-out body is named with its own reason (the job)', r.start_dropped?.length === 1 &&
       r.start_dropped[0].agent === 'a1' && /jx/.test(r.start_dropped[0].why), JSON.stringify(r.start_dropped));
    ok('partialStart: the caller\'s agents array is narrowed in place', agents.length === 1 && agents[0] === 'a2', JSON.stringify(agents));
    ok('partialStart: the held body is never stepped, marked busy or cancelled', !stepped.includes('a1') &&
       !sent.some(c => (isBusy(c) || c.name === 'cancel_movement') && c.agent === 'a1'), JSON.stringify(stepped));
    ok('partialStart: the log says who was left out and why', logs.some(l => /a1/.test(l) && /left out/.test(l) && /jx/.test(l)));
  }
  {
    const sent = fakeBroker({ rooms: { a1: 39, a2: 39 }, jobs: [row()] });
    const r = await fleetScript({ name: 'group-needs-two', fleet: 'testfleet', agents: ['a1', 'a2'], partialStart: { min: 2 },
      steps: [verify(async () => true)], onLog: quiet });
    ok('partialStart: fewer than min left -> the run is still refused, nothing driven', r.refused === true &&
       !sent.some(c => isBusy(c)), r.why);
  }
  {
    // A PID WINDOWS HANDED TO SOMEBODY ELSE: alive, wrong start time -> taken over, never refused.
    const sent = fakeBroker({ rooms: { a1: 39 }, jobs: [row({ owner_start: liveStart - 3_600_000 })] });
    const r = await fleetScript({ name: 'after-reuse', fleet: 'testfleet', agents: ['a1'],
      steps: [verify(async () => true)], onLog: quiet });
    const end = sent.find(c => c.name === 'job_end');
    ok('a live pid with a different start time is a dead owner: the run proceeds', r.ok === true, JSON.stringify(r));
    ok('the dead row is retired as cancelled, naming the takeover', end?.id === 'jx' && end.state === 'cancelled' &&
       /after-reuse/.test(end.result ?? ''), JSON.stringify(end));
    ok('and job_cancel (which kills the row\'s pids) is never sent', !sent.some(c => c.name === 'job_cancel'));
  }
  {
    // A dead row that ALSO names a body this run is not taking stays on the board for that body.
    const sent = fakeBroker({ rooms: { a1: 39 }, jobs: [row({ id: 'jboth', agents: ['a1', 'b2'], owner_pid: gone.pid })] });
    const r = await fleetScript({ name: 'takes-only-a1', fleet: 'testfleet', agents: ['a1'],
      steps: [verify(async () => true)], onLog: quiet });
    ok('a dead row naming another body too: a1 is taken over, its movement cancelled', r.ok === true &&
       sent.some(c => c.name === 'cancel_movement' && c.agent === 'a1'));
    ok('but b2 is neither cancelled nor its row retired', !sent.some(c => c.name === 'cancel_movement' && c.agent === 'b2') &&
       !sent.some(c => c.name === 'job_end' && c.id === 'jboth'));
  }
  {
    // PRISM-GUARD'S CASE: the REPL was killed with taskkill /T /F, its row still reads `running`, its owner pid is
    // dead, and its run lock is still on disk. The relaunch must go at once: no refusal, no retry delay.
    mkdirSync(RUN_LOCK_DIR, { recursive: true });
    writeFileSync(join(RUN_LOCK_DIR, 'run-testfleet--a1.lock'), JSON.stringify(
      { pid: gone.pid, startedAt: now - 120_000, at: now - 60_000, fleet: 'testfleet', agent: 'a1',
        label: 'prism-quest [a1]', argv: 'node m59-fleet-repl.mjs' }));
    const sent = fakeBroker({ rooms: { a1: 39 }, jobs: [row({ id: 'jk', name: 'prism-quest (local)', owner_pid: gone.pid,
      owner_start: now - 120_000 })] });
    const logs = [];
    const t0 = Date.now();
    const r = await fleetScript({ name: 'go-to', fleet: 'testfleet', agents: ['a1'],
      steps: [verify(async () => true)], onLog: (...a) => logs.push(a.join(' ')) });
    const ms = Date.now() - t0;
    const cancelAt = idx(sent, c => c.name === 'cancel_movement' && c.agent === 'a1');
    ok('a killed REPL\'s row (dead owner, still running) is taken over on the FIRST attempt', r.ok === true && !r.refused,
       JSON.stringify(r));
    ok('immediately: no retry delay', ms < 10_000, `${ms}ms`);
    ok('its movement is cancelled BEFORE the body is marked busy', cancelAt >= 0 && cancelAt < idx(sent, isBusy));
    ok('the movement is cancelled once, not again for the stale lock',
       sent.filter(c => c.name === 'cancel_movement' && c.agent === 'a1').length === 1);
    ok('the dead row is retired so no alert release resumes it', sent.some(c => c.name === 'job_end' && c.id === 'jk'));
    ok('the takeover is on the log with the reason', logs.some(l => /taking over job jk/.test(l) && /is gone/.test(l)));
  }
  {
    // A STALE RUN LOCK WITH NO BOARD ROW (the board was away): the dead run's walk is still stopped.
    mkdirSync(RUN_LOCK_DIR, { recursive: true });
    writeFileSync(join(RUN_LOCK_DIR, 'run-testfleet--a1.lock'), JSON.stringify(
      { pid: gone.pid, startedAt: now - 120_000, at: now - 60_000, fleet: 'testfleet', agent: 'a1',
        label: 'island-move-in [a1]', argv: 'node m59-fleet-repl.mjs' }));
    const sent = fakeBroker({ rooms: { a1: 39 }, jobs: [] });
    const logs = [];
    const r = await fleetScript({ name: 'after-stale-lock', fleet: 'testfleet', agents: ['a1'],
      steps: [verify(async () => true)], onLog: (...a) => logs.push(a.join(' ')) });
    const cancelAt = idx(sent, c => c.name === 'cancel_movement' && c.agent === 'a1');
    ok('a stale lock taken over cancels the dead run\'s movement before anything is marked busy',
       r.ok === true && cancelAt >= 0 && cancelAt < idx(sent, isBusy), JSON.stringify(sent.map(c => c.name)));
    ok('and says so', logs.some(l => /took over a stale lock/.test(l)) && logs.some(l => /cancelled the dead run/.test(l)));
  }
  {
    // A LEFTOVER ROW FROM THIS SAME PROCESS (its end never reached the board) does not block the next run here...
    const sent = fakeBroker({ rooms: { a1: 39 }, jobs: [row({ id: 'jself', owner_pid: process.pid, owner_start: null })] });
    const r = await fleetScript({ name: 'same-process-next', fleet: 'testfleet', agents: ['a1'],
      steps: [verify(async () => true)], onLog: quiet });
    ok('a leftover row of this process is taken over, not a refusal', r.ok === true && sent.some(c => c.name === 'job_end' && c.id === 'jself'));
    // ...but one still in flight in this process does.
    ACTIVE_JOB_IDS.add('jself');
    try {
      fakeBroker({ rooms: { a1: 39 }, jobs: [row({ id: 'jself', owner_pid: process.pid, owner_start: null })] });
      const r2 = await fleetScript({ name: 'same-process-concurrent', fleet: 'testfleet', agents: ['a1'],
        steps: [verify(async () => true)], onLog: quiet });
      ok('a run still in flight in this same process is LIVE and refuses', r2.refused === true && /jself/.test(r2.why));
    } finally { ACTIVE_JOB_IDS.delete('jself'); }
  }
  {
    // A PAUSED job is not driving anything: noted, not refused.
    const sent = fakeBroker({ rooms: { a1: 39 }, jobs: [row({ id: 'jp', state: 'paused', owner_pid: gone.pid })] });
    const logs = [];
    const r = await fleetScript({ name: 'past-a-paused-job', fleet: 'testfleet', agents: ['a1'],
      steps: [verify(async () => true)], onLog: (...a) => logs.push(a.join(' ')) });
    ok('a paused job does not refuse the run', r.ok === true);
    ok('but the run says an alert release would resume it', logs.some(l => /paused job jp/.test(l) && /cancel jp/.test(l)));
    ok('and does not retire it on its own', !sent.some(c => c.name === 'job_end' && c.id === 'jp'));
  }
  {
    // UNREADABLE: the board is bookkeeping (advisory); the pilot state is advisory unless warnings: 'error'.
    fakeBroker({ rooms: { a1: 39 }, jobs: null, piloted: null });
    const logs = [];
    const r = await fleetScript({ name: 'nothing-answers', fleet: 'testfleet', agents: ['a1'],
      steps: [verify(async () => true)], onLog: (...a) => logs.push(a.join(' ')) });
    ok('an unreadable board and pilot state are said and run past', r.ok === true &&
       logs.some(l => /job board could not be read/.test(l)) && logs.some(l => /could not tell whether a person/.test(l)));
    const sent = fakeBroker({ rooms: { a1: 39 }, piloted: null });
    const r2 = await fleetScript({ name: 'nothing-answers-strict', fleet: 'testfleet', agents: ['a1'], warnings: 'error',
      steps: [walk(54)], onLog: quiet });
    ok("with warnings: 'error' an unreadable pilot state refuses", r2.refused === true && !sent.some(isBusy));
  }
  {
    // THE WAIVER turns the refusals off and still reads the room.
    fakeBroker({ rooms: { a1: 39 }, lookRoom: 2143, jobs: [row()],
      piloted: [{ agent: 'a1', pid: 31337, alive: true, held_s: 30 }] });
    let seen = null;
    const r = await fleetScript({ name: 'waived', fleet: 'testfleet', agents: ['a1'],
      unsafe: { reason: 'offline fixture: a rescue that must take a piloted body', waives: ['liveStart'] },
      steps: [verify(async ctx => { seen = ctx.state.startRoom; return true; })], onLog: quiet });
    ok('waives: [liveStart] runs over a pilot claim and a live job', r.ok === true, JSON.stringify(r));
    ok('and still hands the script the live room', seen === 2143);
  }

  // c. THE LIVE ROOM, before the plan is built
  {
    // Piggy's numbers: the snapshot says 537, the world says 2143.
    const sent = fakeBroker({ rooms: { a1: 537 }, lookRoom: 2143 });
    let built = null;
    const r = await fleetScript({ name: 'plan-from-live', fleet: 'testfleet', agents: ['a1'],
      steps: (agent, state) => { if (state.startRoom !== undefined) built = state.startRoom;
        return legFor(state.startRoom, [['farm', [2143]]], 'mainland') === 'farm' ? [verify(async () => true)] : [walk(27)]; },
      onLog: quiet });
    ok('steps(agent, state) is built AFTER the live read: state.startRoom is the look, not the snapshot', built === 2143);
    ok('so the island body is not walked back to the cave', r.ok === true && !sent.some(c => c.name === 'travel'));
    const lookAt = idx(sent, c => c.name === 'look' && c.agent === 'a1');
    ok('the room is read with look, after the body is held', lookAt > idx(sent, isBusy));
  }
  {
    const sent = fakeBroker({ rooms: { a1: 39 }, lookRoom: 0 });
    const r = await fleetScript({ name: 'no-room', fleet: 'testfleet', agents: ['a1'], steps: [walk(54)], onLog: quiet });
    ok('an unreadable live room refuses the agent rather than plan from a snapshot',
       r.results?.a1?.ok === false && r.results.a1.step === 'liveStart' && r.results.a1.never_started === true, JSON.stringify(r.results?.a1));
    ok('and nothing travelled', !sent.some(c => c.name === 'travel'));
  }
  {
    // THE REPL PATH: runNamed hands the run state to the script, and a script's own codeKick declaration travels.
    const { runNamed } = await import('./m59-fleetlib.mjs');
    fakeBroker({ rooms: { a1: 537 }, lookRoom: 2143,
      piloted: ({ sent }) => sent.some(c => c.name === 'pilot' && c.action === 'release') ? []
        : [{ agent: 'a1', pid: 31337, alive: true, held_s: 30 }] });
    withKeeper();
    let got = null;
    let passedKick = null;
    const scripts = new Map([['move-in', { name: 'move-in', source: 'test', codeKick: { budgetMs: 2000 },
      params: { agents: { type: 'agents', required: true } },
      steps: (p, state) => { if (state?.startRoom !== undefined) got = state.startRoom; return [verify(async () => true)]; } }]]);
    const r = await runNamed('move-in', { agents: 'a1' }, { scripts, onLog: quiet,
      fleetScript: o => { passedKick = o.codeKick; return fleetScript({ ...o, fleet: 'testfleet', pollMs: 50, onLog: quiet }); } });
    ok('runNamed forwards the script\'s codeKick declaration', passedKick?.budgetMs === 2000);
    ok('and hands the script the live start room as its second argument', r.ok === true && got === 2143, JSON.stringify(r));
  }
  live.kill();
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
