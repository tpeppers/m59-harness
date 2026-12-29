// WHAT A PLAYER IS TOLD, AND WHAT MERIDIAN SAID.
//
// The harness reports faults in its own words ("tactical: object_blocked", "RTS context-intent lost work;
// owner is inert:travelling to 27"). Those are for the log. A person leading bots reads `plain(text)`: a sentence
// about the bot, never a code. Text that is already a sentence, the server's own words among them, is kept.
import { classifyCast } from './m59-castoutcomes.mjs';

const CODES = {
  object_blocked: 'something is standing in the way', fall_blocked_by_body: 'something is standing in the way',
  geometry_blocked: 'the ground there turns them back', movement_deviation: 'the ground there turns them back',
  ground_effect_blocked: 'something dangerous lies on the ground there', no_ground_gained: 'the ground there turns them back',
  own_position_unknown: 'they lost track of where they are', position_confirmation_timeout: 'they lost track of where they are',
  start_has_no_floor: 'they are stuck off the floor', position_outside_room_geometry: 'they lost track of where they are',
  edge_out_of_confinement: 'they are not allowed out of there', movement_cancelled: 'they were stopped',
  collision_geometry_unavailable: 'the harness has no map of that room', room_security_unknown: 'the harness has no map of that room',
  room_changed_before_move: 'they are no longer in that room', not_on_door_square: 'they cannot get through the door',
  room_closed: 'that place is closed', route_progressing_exits_exhausted: 'they cannot reach the way out of that room', no_route: 'they know no way there',
};
// First match wins. The left side is the harness's own text; add a line here when a new one shows up in a client.
const SAID = [
  [/at\/below \d+%|multi-swing health|health (?:is )?unknown/i, 'too badly hurt to go on'],
  [/illusion wall/i, 'an illusion closes the way there; Dispel Illusions opens it for half a minute'],
  [/^no route\b|not in the graph|no exit to the next hop/i, 'there is no way there on foot'],
  [/deadline expired|timed? ?out waiting/i, 'it took too long'],
  [/its keeper (?:was restarted|has stopped)/i, 'they are restarting; call them again in a moment'],
  [/no longer owned by this commander/i, 'you no longer command them'],
  // The lease holds; the keeper has the body for a while. Not the same as having lost them.
  [/owner is inert:resting at a wall(?: \((\d+)%\))?$/i, m => `resting at a wall until well${m[1] ? ` (${m[1]} %)` : ''}`],
  [/owner is inert:.*, only tired$/i, 'resting, too tired to go on'],
  [/owner is (?:inert:(?:travelling|walking to cover)|combat)\b/i, 'seeing to their own safety first'],
  [/owner is inert\b/i, 'they are busy with something else'],
  [/lease (?:expired|was released|is over)|unknown commander lease|has no commander owner|lost (?:work|movement|economy|social)\b|no longer lead/i, 'you no longer command them'],
  [/already held by commander lease/i, 'somebody else commands them'],
  [/cancelled(?: or superseded| before)|superseded/i, 'they were stopped'],
  [/client connection changed|not in game|keeper .*(?:not answering|unreachable|vanished)|session is absent|ECONN|fetch failed|socket hang up|(?:stable room number|live room object id) is unavailable|keeper identity could not be verified/i, 'the harness lost contact with them'],
  [/no running keeper|keeper is stopped|has no keeper|lost the running keeper/i, 'nothing is steering them just now'],
  [/already inert/i, 'they are busy with something else'],
  [/played by a local/i, 'a person is playing them'],
  [/outside the keeper confinement|confinement/i, 'they are not allowed to go there'],
  [/room mismatch|room generation changed|room object changed|not \d+$|room wire identity/i, 'they are no longer in that room'],
  [/no validated approach|approach did not arrive|no reachable adjacent|exit approach is unreachable/i, 'they cannot get to it'],
  [/no longer (?:PvE-)?attackable|target identity changed|target .*absent|no longer (?:perceived|gettable)|target left/i, 'it is gone, or cannot be touched'],
  [/may not target players/i, 'attack orders are for creatures, not for players'],
  [/outside the (?:walkable )?room floor|is not walkable|no longer on the walkable floor|no exact next-step/i, 'nobody can stand there'],
  [/ran out of steps|(?:step|movement) budget/i, 'the way there is too long'],
  [/spell not found/i, 'they do not know that spell'],
  [/accepts no target/i, 'that spell takes no target'], [/needs \d+ target/i, 'that spell needs a target'],
  [/combat override/i, 'they are in a fight'],
  [/\bis busy\b|still walking/i, 'they are busy with something else'],
  [/another client|broker (?:generation|restarted)|different broker/i, 'the harness restarted; ask again'],
  [/could not be verified/i, 'nobody can say whether it worked'],
];
const INSIDE = /[a-z0-9]_[a-z0-9]|\b(?:RTS|lease|token|facult(?:y|ies)|keeper|intent|broker|inert|generation|pacer|packet|json|undefined|null|NaN|http|tactical|commander)\b|[{}[\]<>]|=>|(?:Type|Reference|Range|Syntax)Error|is not (?:a function|defined|iterable)|Cannot read|\bat \w+ \(|0x[0-9a-f]+/i;

export function plain(text, otherwise = 'it could not be done') {
  let s = String(text ?? '').replace(/\s+/g, ' ').trim();
  for (let was = null; was !== s;) { was = s; s = s.replace(/^(?:error|tactical|RTS|refused|failed): */i, '').trim(); }
  if (!s) return otherwise;
  if (/^[a-z][a-z0-9_:-]*$/.test(s) && /[_:]/.test(s)) return CODES[s.split(':')[0]] ?? otherwise;
  for (const [re, words] of SAID) { const m = re.exec(s); if (m) return typeof words === 'function' ? words(m) : words; }
  return INSIDE.test(s) ? otherwise : s.slice(0, 200);
}

// MERIDIAN'S OWN SAFETY, IN ITS OWN WORDS. The server refuses the act and says one of these to whoever
// tried it (player.kod player_safety_caught, spell.kod spell_safety_no_unlawful, firewand.kod
// firewand_safety_on, shttrlck.kod, ghall.kod). Nothing here decides when a safety applies.
export const SAFETY_WORDS = /good thing your safety was on|(?:have|turn) your\s+safety off (?:in order|before)/i;
// spell.kod's refusals that m59-castoutcomes.mjs has no use for: they cost nothing, or name the caster.
const NO_CAST = /not yet ready (?:for|to participate in) conflict|antisocial cast|not allowed to attack|may not attack|^you (?:are (?:too tired|not (?:worthy|vile enough|powerful enough))|don't have enough mana|can't cast|cannot cast)\b|no proper targets|resists your (?:spell|attempts)|attacked a player too recently|already in effect|words catch in your throat|can't quite remember this spell|not yet experienced enough to fight|not ready to cast offensive|attacked someone else too recently|tip of your tongue|tangle with the words of your spell|rips the words of the spell|hands are too full to cast|forgotten the incantation|Klaatu Veratu/i;
const NO_ATTACK = /you can(?:'t|not) (?:attack|fight here)|can't bring yourself to attack|not allowed to attack|may not attack|not yet experienced/i;
const tidy = text => String(text ?? '').replace(/~[A-Za-z]/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);
const told = no => text => { const s = tidy(text); return SAFETY_WORDS.test(s) ? `their safety stopped it: ${s}` : no(s) ? s : null; };
/** The server's words when they say this cast or blow did not happen; null when they do not. */
export const castRefusal = told(s => NO_CAST.test(s) || classifyCast([s]) !== null);
export const attackRefusal = told(s => NO_ATTACK.test(s));

const LISTEN_MS = 1_200, TRANCE_MS = 45_000;
/** After a cast went out: listen for the server saying no, and for as long as a casting trance runs. */
export async function listenAfterCast(client, since, { trance = () => false, cancelled = () => false, now = Date.now, listenMs = LISTEN_MS } = {}) {
  const from = now();
  for (;;) {
    const left = trance() ? 300 : Math.min(300, listenMs - (now() - from));
    if (left <= 0 || now() - from > TRANCE_MS || cancelled()) return null;
    const { events } = await client.waitFor({ since, kinds: ['message'], timeoutMs: left, match: e => castRefusal(e.text) !== null });
    if (events.length) return castRefusal(events[0].text);
  }
}
