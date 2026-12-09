// JOIN THE ASSASSIN GAME: walk to Roq in Barloque, say "blade", and prove a black dagger arrived.
//
// PUBLIC. The first half of the Underworld-node-for-free plan (operator, 2026-12-08); the second
// half is `assassin-node-run`. A Black Dagger "death" costs nothing -- AssassinDies sets the death
// cost to 0 (bkdagger.kod:352-355) and sends the body to the Underworld with its gear on it -- and
// the keeper takes the Underworld node on a first death (docs/m59-underworld-node.md). So every
// member of a match except the winner can get the node at no penalty. The game mechanics are in
// m59-research/reports/underworld.md ("Black Dagger deaths").
//
// WHAT THE SERVER DOES WITH "blade" (barlqtwn/assassin.kod:136-200, assgame.kod:282-319), in the
// order it checks, and the reply each refusal gives:
//
//   * not PK-enabled                 -> "You are not ready."  A character is PK-enabled once it is
//                                       guilded, or has base max health >= 30, or is an outlaw or
//                                       murderer (player.kod:11050-11100). No retry will help.
//   * already a combatant            -> "You are already marked."  Counted as success: the dagger
//                                       is already in the pack, and the verify below finds it.
//   * a match is in session          -> "You may not join in while a game is in session."
//   * not accepting yet              -> "I am not accepting combatants at this time."
//   * otherwise                      -> "Here is your blade."  plus a black dagger (assgame.kod:316).
//
// THE GAME'S CLOCK, which decides when this can work at all (assgame.kod:25-31,155-232,758-845):
// after a match ends it waits 24-37.3 h, then ACCEPTS for 6-12 h, then starts if at least two have
// joined (otherwise it accepts again). Run this during the accept window. "advertise" is said too,
// so the character is told when the next window opens.
//
// WHAT THE DAGGER DOES TO A FLEET CHARACTER BEFORE THE MATCH: nothing it can act on. It cannot be
// wielded until the match is in session (bkdagger.kod ReqUse), and cannot be dropped, sold, given
// or vaulted (ReqNewOwner refuses) -- a keeper's sell or vault pass will be refused on it, every
// time, without harm. AFTER the match starts it CAN be wielded, and a dagger swung at anything that
// is not one of your two named opponents loses one of its five charges per hit and shatters on the
// fifth, which expels you from the game without a death (bkdagger.kod AssassinHitWrongTarget). Keep
// that in mind before letting a participant farm with its keeper re-arming freely during a match.
//
// ROQ STANDS AT ROW 13, COL 20 of room 110, "A shadowy corner" (asshq.kod:110); the room is entered
// from the Barloque sewers (108) at row 13, col 2, eighteen columns away, which is out of earshot.
// The walk_to below closes that before speaking.
import { walk, walkTo, say, verify, pack } from '../m59-fleetscript.mjs';

export const ROQ_ROOM = 110;
export const ROQ_SQUARE = Object.freeze({ row: 13, col: 20 });
export const DAGGER_RE = /^black dagger$/i;

// What Roq said, read for the one sentence that explains the outcome.
export function roqVerdict(lines = []) {
  const text = lines.map(l => String(l?.text ?? l ?? '')).join('\n');
  if (/Here is your blade/i.test(text)) return { joined: true, why: 'Roq handed over a blade' };
  if (/already marked/i.test(text)) return { joined: true, why: 'already a combatant' };
  if (/not ready/i.test(text))
    return { joined: false, why: 'Roq says "not ready": the character is not PK-enabled ' +
      '(needs a guild, or base max health 30+). Re-running will not change it' };
  if (/while a game is in session/i.test(text))
    return { joined: false, why: 'a match is already in session; joining reopens only after it ends ' +
      'and the next 24-37 h wait has passed' };
  if (/not accepting combatants/i.test(text))
    return { joined: false, why: 'Roq is not accepting combatants right now (between matches); ' +
      'run again during the 6-12 h accept window' };
  return { joined: null, why: text ? `Roq said: ${text.slice(0, 200)}` : 'no reply was heard from Roq' };
}

export const script = {
  name: 'assassin-join',
  describe: 'Walk to Roq (Barloque, room 110), say "blade" to join the next Assassin match, and verify the black dagger arrived.',
  recipe: {
    effect: 'Each named character becomes a combatant in the NEXT Assassin match and carries a black ' +
            'dagger. Nothing else changes until the match starts.',
    run: 'assassin-join agents=<a,b,...> [home=<room>]',
    needs: ['the game must be ACCEPTING: 6-12 h windows that open 24-37 h after the last match ended',
            'PK-enabled characters: guilded, or base max health 30+',
            'a route to the Barloque sewers (108); rats and lupoggs live there, so the health floor applies'],
    cost: { money: 'none', time: 'a walk to Barloque and back', risk: 'ordinary road risk; the sewers' },
    notes: ['afterwards run assassin-node-run once the match is in session',
            'the dagger cannot be dropped or sold; a keeper sell pass is refused on it harmlessly',
            'source: m59-research/reports/underworld.md'],
  },
  provenance: {
    pinned: '4cec2735', verified: '2026-12-08',
    touches: ['tools/m59-fleetscript.mjs', 'tools/m59-sayrange.mjs'],
    refuseOnDrift: false,
  },
  params: {
    agents: { type: 'agents', required: true, describe: 'who joins' },
    home: { type: 'room', describe: 'walk here afterwards (omit to leave them at Roq for the keeper)' },
    minHealth: { type: 'number', default: 1, describe: 'fraction of health required to set out' },
  },
  async steps({ home }) {
    return [
      walk(ROQ_ROOM, { why: 'Roq, the assassin game master' }),
      walkTo(ROQ_SQUARE.col - 2, ROQ_SQUARE.row, { within: 2, room: ROQ_ROOM, why: 'into earshot of Roq' }),
      say('blade', { to: 'Roq', expect: /blade|marked|not ready|in session|not accepting/i, retries: 1 }),
      // Told when the next match opens; harmless if already advertised.
      { ...say('advertise', { to: 'Roq' }), optional: true },
      verify(async ({ agent, state }) => {
        // The pack is the evidence: a reply is a claim, the dagger is the fact.
        const sayResult = Object.entries(state.results ?? {}).find(([k, r]) =>
          k.endsWith(':say') && /blade|marked|ready|session|accepting/i.test(JSON.stringify(r?.replies ?? '')));
        const verdict = roqVerdict(sayResult?.[1]?.replies ?? []);
        for (let i = 0; i < 5; i++) {
          const items = await pack(agent).catch(() => []);
          if (items.some(it => DAGGER_RE.test(String(it?.name ?? ''))))
            return { ok: true, joined: true, roq: verdict.why };
          if (verdict.joined === false) break;
          await new Promise(r => setTimeout(r, 3000));
        }
        return { ok: false, joined: false, why: verdict.why };
      }, 'no black dagger in the pack after saying "blade" to Roq'),
      ...(home != null ? [{ ...walk(Number(home)), always: true }] : []),
    ];
  },
};
