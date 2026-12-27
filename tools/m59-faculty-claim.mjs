// A standing faculty claim remains takeable. An active operation's busy window is
// different: DUM's missing-claim heartbeat must not restore its old claim over the
// FleetScript that borrowed the character. Explicitly releasing the busy operation,
// or letting its lease expire, makes the character available again.
const DIRECTIONAL = new Set(['work', 'movement', 'economy', 'social']);

export function busyClaimRefusal({ busy, faculty, by, now = Date.now() } = {}) {
  if (!DIRECTIONAL.has(faculty) || !busy || !(busy.until > now) || busy.by === (by || 'unnamed')) return null;
  const doing = busy.label || busy.kind || 'an operation';
  return { faculty, code: 'busy', by: busy.by, kind: busy.kind ?? null,
    expires_in_ms: busy.until - now,
    why: `${busy.by ?? 'another holder'} is busy with ${doing}; wait for it to finish or explicitly release the operation` };
}

// A PERSON LEADING A BOT OUTRANKS EVERY SCRIPT, BOT AND STANDING BRAIN. Prod 2026-12-27: `farm-practice`
// claimed work straight off the keeper one second into a person's `follow`; the claim overwrote the
// commander's, the order ended, and the next acquire was refused because the script now held the body.
// `commander:` owners are issued by the broker only (tool commander_lease).
export const isCommander = owner => /^commander:/.test(String(owner ?? ''));
const nameOf = by => String(by ?? 'something').replace(/^(?:fleet)?script:/, '');

/** Somebody else asks for a faculty a commander holds. Said in one fixed form, LED_WORDS: scripts wait on it. */
export function commanderClaimRefusal({ claim, faculty, by, now = Date.now() } = {}) {
  if (!DIRECTIONAL.has(faculty) || !claim || !(claim.until > now) || !isCommander(claim.owner) || claim.owner === by) return null;
  return { faculty, code: 'commander', by: claim.owner, expires_in_ms: claim.until - now, why: ledBy(claim.why) };
}
/** A lease's owner as a player reads it: C&C signs with the bot's own agent name, some programs with none. */
export const leaderWord = owner => /^cnc:/i.test(owner ?? '') ? 'C&C' : !owner || /^(mcs|strategy-ui)$/i.test(owner) ? null : String(owner);
export const ledBy = who => `this character is being led by ${leaderWord(who) || 'a person'}; try again when they let go`;
export const LED_WORDS = /is being led by .*; try again when they let go/;

/**
 * May a commander set this outside work aside? Null, or why not, as words for the person.
 * MONEY OR GOODS IN FLIGHT IS NEVER PAUSED: half a purchase is a loss nobody sees. A FleetScript says
 * `cargo: false` once its plan has no step that touches either; one that says nothing may be carrying some.
 */
export function pauseRefusal({ busy = null, trading = false, now = Date.now() } = {}) {
  if (trading) return 'in the middle of a trade';
  if (!busy || !(busy.until > now) || busy.cargo === false || isCommander(busy.by)) return null;
  return `on an errand with money or goods: ${busy.label || busy.kind || nameOf(busy.by)}`;
}
export const pausedName = nameOf;
