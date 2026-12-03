#!/usr/bin/env node
// THE UNDERWORLD NODE, TAKEN ON A CHARACTER'S FIRST DEATH (operator, 2026-12-03).
//
// "If anyone dies, have them get the underworld node ... 1x for each character that doesn't have
// it yet ... if someone dies more than once, we'd like them to only bother getting the node the
// first time since the second time won't actually give them the mana node."
//
// The keeper's Underworld exit (`passUnderworld`, tools/autopilot/death.mjs) asks this module
// BEFORE the ordinary portal escape. It is recovery, so it is the keeper's and stays bounded:
//
//   - policy `underworldNode` (broker `underworld_node`), default ON, false switches it off;
//   - "already has it" is node memory (tools/m59-node-memory.mjs, bit NODE_CORPSENODE = 128,
//     scoped by game server and character) — set by a 'melded' or by the server's own
//     "You have already bonded with the corpsenode." (corpnode.kod:27,147), either of which the
//     runner reads through meldVerdict;
//   - every attempt is written to that same memory BEFORE it starts, so a crash mid-walk still
//     counts, and at most UNDERWORLD_NODE_MAX_ATTEMPTS are ever made for one character;
//   - any failure, timeout or absent rip returns `left: false` and the caller runs the ordinary
//     escape exactly as before.
//
// The mechanics (kod, M59_ROOT/kod):
//   - the node is a CorpseNode "rip in space" at r16c16, placed only when all five braziers are lit
//     (uworld.kod PuzzleSolved, :389-437) and deleted 60 s later (DELETE_PORTAL_DELAY, uworld.kod:18,434);
//   - activation bonds only from within 2 squares per axis (CORPSENODE_RANGE 3, corpnode.kod:17,135);
//     a character that has it already gets corpsenode_already_melded and no mana (corpnode.kod:145-149);
//   - stepping onto the rip is ZaptoCorpse (corpnode.kod:61-66, uworld.kod:336-385): to the corpse
//     when it still exists, otherwise AdminGoToSafety;
//   - a player corpse decays after 600 s (body.kod:94), so the attempt is held well under that;
//   - the Underworld is ROOM_NO_COMBAT (uworld.kod:62) and nothing removes a ghost on a timer, so
//     the cost of trying is time, not danger.
//
// The walk itself is runUnderworldNode (tools/m59-underworld-node.mjs; docs/m59-underworld-node.md):
// brazier puzzle, checked timed return, bond, exit through the rip.
import { readNodeMemory, updateNodeMemory } from './m59-node-memory.mjs';

export const UNDERWORLD_NODE_BIT = 128;          // NODE_CORPSENODE, blakston.khd Nodes enum
export const UNDERWORLD_NODE_KEY = 'corpse';     // m59-stones.mjs / m59-node-objectives.mjs
// Two, not one: a failed first try (another ghost relit a brazier, the rip expired on the return)
// gets one more death's chance; never a third. A success or "already bonded" ends it at once.
export const UNDERWORLD_NODE_MAX_ATTEMPTS = 2;
// Native runs took 201 s and 219 s (docs/m59-underworld-node.md), and 247 s from a keeper death on the lab
// (2026-12-03). Six minutes still leaves the ordinary escape inside the corpse's ten (body.kod:94).
export const UNDERWORLD_NODE_MAX_MS = 360_000;

/** true | false; null/undefined resets to the default (true). Anything else is refused. */
export function normUnderworldNode(v) {
  if (v === null || v === undefined) return true;
  if (v === true || v === false) return v;
  if (v === 'on') return true;
  if (v === 'off') return false;
  throw new Error(`underworld_node must be true, false or null, not ${JSON.stringify(v)}`);
}

/** Who the node memory is about, or why this session cannot run the walk at all. */
export function nodeSessionReadiness(s, character) {
  const host = s?.credentials?.host, port = s?.credentials?.port;
  if (!host || !port) return { ok: false, why: 'no server identity on this session' };
  if (!character) return { ok: false, why: 'no character name yet' };
  for (const fn of ['walkFine', 'confirmPosition', 'movementWasCancelled', 'validateFineTarget'])
    if (typeof s[fn] !== 'function') return { ok: false, why: `session cannot ${fn}` };
  if (!s.world?.geometry || !s.pacer || typeof s.client?.activate !== 'function')
    return { ok: false, why: 'session has no room geometry, pacer or activate' };
  return { ok: true, who: { server: `${host}:${port}`, character } };
}

export function attemptsOf(memory) {
  return Number(memory?.attempts?.[UNDERWORLD_NODE_BIT]?.count) || 0;
}

/** THE DECISION, pure. */
export function underworldNodeDecision({ enabled = true, memory = null, ready = { ok: true } } = {}) {
  if (enabled === false) return { attempt: false, why: 'policy underworld_node is off' };
  if (!ready?.ok) return { attempt: false, why: ready?.why ?? 'session not ready' };
  if (!memory) return { attempt: false, why: 'node memory unreadable — not guessing' };
  if ((memory.mask & UNDERWORLD_NODE_BIT) && (memory.known_mask & UNDERWORLD_NODE_BIT))
    return { attempt: false, why: 'already has the Underworld node (node memory: ' +
      (memory.observations?.[UNDERWORLD_NODE_BIT]?.status ?? 'present') + ')' };
  const n = attemptsOf(memory);
  if (n >= UNDERWORLD_NODE_MAX_ATTEMPTS)
    return { attempt: false, why: `already tried ${n} time(s) (cap ${UNDERWORLD_NODE_MAX_ATTEMPTS}); ordinary exit`,
             attempts: n };
  return { attempt: true, why: n ? `retry ${n + 1} of ${UNDERWORLD_NODE_MAX_ATTEMPTS}` : 'first death without the node',
           attempts: n };
}

/**
 * Decide, and if yes, run the node walk. Never throws. Returns
 *   { attempted, why, left, arrived_in, via, status, error }
 * `left: true` means the body is out of the Underworld (normally on its corpse) and the caller
 * treats it as an escape; `left: false` means run the ordinary escape now.
 */
export async function underworldNodeOnDeath({
  s, character, enabled = true, maxMs = UNDERWORLD_NODE_MAX_MS, isInterrupted = () => false,
  run = null, read = readNodeMemory, update = updateNodeMemory, onEvent = () => {},
} = {}) {
  const ready = nodeSessionReadiness(s, character);
  let memory = null;
  if (ready.ok && enabled !== false) {
    try { memory = await read(ready.who); } catch (e) { return { attempted: false, why: 'node memory read failed: ' + e.message, left: false }; }
  }
  const decision = underworldNodeDecision({ enabled, memory, ready });
  if (!decision.attempt) return { attempted: false, why: decision.why, left: false };
  const at = () => new Date().toISOString();
  // WRITTEN BEFORE THE WALK, so a keeper that dies mid-attempt has still spent it.
  try {
    await update(ready.who, { kind: 'attempt', node: UNDERWORLD_NODE_KEY, phase: 'start', at: at(),
      evidence: 'keeper death recovery: Underworld node attempt' });
  } catch (e) { return { attempted: false, why: 'could not record the attempt, not starting: ' + e.message, left: false }; }

  let verdict = null, result = null, error = null;
  try {
    const runner = run ?? (await import('./m59-underworld-node.mjs')).runUnderworldNode;
    result = await runner(s, { maxMs, exit: true, isInterrupted, onEvent: e => {
      if (e.kind === 'activate_node') verdict = e.verdict?.verdict ?? null;
      try { onEvent(e); } catch { /* evidence only */ }
    } });
    verdict = result?.status ?? verdict;
  } catch (e) { error = e?.message ?? String(e); }

  // What the server said about the bond is the fact worth keeping, even if the exit then failed.
  if (verdict === 'melded' || verdict === 'already') {
    try {
      await update(ready.who, { kind: 'observe', node: UNDERWORLD_NODE_KEY, status: verdict, at: at(),
        evidence: verdict === 'melded' ? 'corpsenode_meld: feel the course of magic flow (keeper death recovery)'
                                       : 'corpsenode_already_melded (keeper death recovery)' });
    } catch { /* the bond is real either way */ }
  }
  const room = s?.world?.room?.num ?? null;
  const left = result?.escaped === true || (room != null && room !== 1);
  const outcome = error ? 'failed: ' + error : (verdict ?? 'unknown');
  try { await update(ready.who, { kind: 'attempt', node: UNDERWORLD_NODE_KEY, phase: 'end', outcome, at: at(),
    evidence: 'keeper death recovery: Underworld node attempt ended' }); } catch { /* counted at start */ }
  return { attempted: true, why: decision.why, status: verdict, error, left,
           arrived_in: result?.exit_room ?? (left ? room : null), via: 'rip in space (Underworld node)',
           mana_grant: result?.mana_grant ?? null, elapsed_ms: result?.elapsed_ms ?? null };
}
