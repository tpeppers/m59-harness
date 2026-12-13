// A sector packet announces the destination, not completion of its animation.
// Match this door and its OPEN height; waitFor resolves even when it times out.
//
// A RUN OF SECTORS IS OPEN WHEN ITS LAST ONE IS. The Wryn's Keep (704) entrance is sectors 1, 2
// and 3 raised one second apart by a counter (`plan.sectors`, `plan.sequence_ms`), so the event
// worth waiting for is the LAST sector's, and it arrives `sequence_ms` after the press. The event
// window is widened by exactly that much: the fixed 1.5s gave up before the third sector had
// even been asked to move, and every press read "no matching opening event". The animation that
// follows is the slow part (76 units at speed 16 is 4.85s, the operator's "3-5s for guild hall
// doors"), and it is waited out from that event, never guessed.
//
// A RISING CEILING IS OPEN ONCE A BODY FITS UNDER IT, NOT ONCE IT STOPS. `passableHeight` (kod) is
// the ceiling height at which the door's sector gives a body PLAYER_HEIGHT of headroom
// (`ceilingPassableKod` in m59-ceiling-doors.mjs); given one between the shut and open heights, the
// wait ends when the ceiling reaches it rather than at the top of the swing. The Temple of Qor's
// north door (tempqor.kod) lifts 192 -> 270 at speed 16, 4.98 s, and its DoorTimer drops it again
// 5.0 s after the press — so a wait for the full swing ended 25 ms before the close event, and in
// the offline model (where the close arrives on the press's clock) never ended at all: "pressed
// three times and no sector moved", while the ceiling had been head-high from 3.0 s to 6.9 s of
// every press. Without one, the full swing is waited, as before.
export async function waitForDoorOpen(c, plan, { since, cancelled = () => false,
  now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)),
  eventTimeoutMs = 1500, pressedAt = null, passableHeight = null } = {}) {
  const began = now(), room = c.room?.id;
  const press=Number.isFinite(pressedAt)?pressedAt:began;
  const window=Number.isFinite(plan.within_ms)&&plan.within_ms>0?plan.within_ms:8000;
  const deadline=press+window;
  const sectors = plan.sectors?.length ? plan.sectors : [plan.sector];
  const lastSector = sectors[sectors.length - 1];
  const eventWindowMs = Math.min(eventTimeoutMs + Math.max(0, Number(plan.sequence_ms) || 0),deadline-began);
  const stopped = () => cancelled() || c.room?.id !== room;
  const matches = e => e.sector === lastSector && e.height === plan.to_height &&
    (e.room == null || e.room === room);
  // A sector of the run that is KNOWN to be somewhere other than open.
  const shut = () => sectors.some(s => {
    const latest = c.room?.sectorHeights?.get(s);
    return latest && latest.height !== plan.to_height;
  });
  // A RUN THAT HAS STARTED IS WAITED FOR UNTIL ITS DEADLINE, not until a nominal window. The window
  // above is the run's spacing on paper (704: six 1000 ms timers) plus 1.5 s; a server whose timers
  // each run a little late -- a busy blakserv, a remote one -- delivers the last sector after it, and
  // the opening was being refused while the floors were visibly coming down. Once ANY earlier sector
  // of the run has reached the open height since the press, the server plainly heard it, so keep
  // waiting for the last one up to the deadline; the animation check below still refuses a crossing
  // that would not finish before the close.
  const runStarted = () => sectors.length > 1 &&
    (c.eventsSince?.(since) ?? (c.events ?? []).filter(e => e.seq > since)).some(e => e.kind === 'sector-height' &&
      e.sector !== lastSector && sectors.includes(e.sector) && e.height === plan.to_height && (e.room == null || e.room === room));
  const waiting = () => now() - began < eventWindowMs || (now() < deadline && runStarted());
  let event = null;
  while (!stopped() && waiting()) {
    const left = Math.max(now() - began < eventWindowMs ? eventWindowMs - (now() - began) : deadline - now(), 1);
    const reply = await c.waitFor({ since, kinds: ['sector-height'], match: matches,
      timeoutMs: Math.min(100, left) });
    event = reply?.events?.find(matches);
    if (event) break;
  }
  if (stopped()) return { opened: false, reason: 'movement cancelled' };
  if (!event) {
    // WHAT DID MOVE, so "the server never heard us" and "we missed what it sent" stop being the same
    // sentence. Prod 2026-12-13, 704's storage run: six sayings, six of this reason, and nothing on
    // record could say whether sectors 8..13 had moved without 14, moved to another height, or never
    // moved at all -- three different defects (timing, matching, a word the door did not take).
    const seen = (c.eventsSince?.(since) ?? (c.events ?? []).filter(e => e.seq > since))
      .filter(e => e.kind === 'sector-height' && sectors.includes(e.sector) && (e.room == null || e.room === room));
    const moved = seen.length
      ? `; seen since the press: ${seen.map(e => `${e.sector}->${e.height}${e.type != null ? `/t${e.type}` : ''}`).join(' ')}`
      : sectors.length > 1 ? '; no sector of the run moved at all since the press' : '; the sector did not move at all since the press';
    return { opened: false, moved: seen.map(e => ({ sector: e.sector, height: e.height, type: e.type ?? null })),
      reason: 'no matching opening event' +
        (sectors.length > 1 ? ` (sector ${lastSector}, the last of ${sectors.join('+')})` : '') + moved };
  }
  if (!Number.isFinite(event.speed) || event.speed < 0)
    return { opened: false, reason: 'door animation speed unknown' };
  const duration = event.speed === 0 ? 0 :
    Math.ceil(Math.abs(plan.to_height - plan.from_height) * 1000 / event.speed) + 100;
  const started = event.at ?? now();
  // Never claim completion beyond the known open window, or wait without a bound.
  if (!Number.isFinite(duration))
    return { opened: false, reason: 'door animation exceeds its opening window' };
  const rising = Number.isFinite(plan.from_height) && Number.isFinite(plan.to_height) &&
    plan.to_height > plan.from_height;
  const passable = rising && event.speed > 0 && Number.isFinite(passableHeight) &&
    passableHeight > plan.from_height && passableHeight < plan.to_height
    ? Math.ceil((passableHeight - plan.from_height) * 1000 / event.speed) + 100 : null;
  const until = started + (passable != null ? Math.min(duration, passable) : duration);
  // Its close timer starts at the press, not at the response. A delayed sector
  // packet can leave insufficient time even when the animation alone fits.
  if(until>=deadline)return {opened:false,reason:'door animation exceeds the remaining opening window'};
  while (!stopped() && now() < until) {
    if(now()>=deadline)return {opened:false,reason:'door opening window expired'};
    if (shut()) return { opened: false, reason: 'door closed before its animation settled' };
    await sleep(Math.min(100, until - now()));
  }
  if (stopped()) return { opened: false, reason: 'movement cancelled' };
  if (shut()) return { opened: false, reason: 'door closed before crossing' };
  if(now()>=deadline)return {opened:false,reason:'door opening window expired'};
  return { opened: true, animation_ms: duration, ...(passable != null ? { passable_ms: passable } : {}),
           waited_ms: now() - began,remaining_ms:deadline-now() };
}

// Door cycles differ: Konima holds for ten seconds, ordinary guild doors for
// five. An unanswered press spends the actual cycle before requesting another.
//
// A DOOR THAT CLOSES SLOWLY IS DEAF UNTIL IT IS SHUT. 704's storage run holds 16 s from the saying and
// then takes another 6 s to raise its seven floors one by one; a saying in those 6 s finds the counter
// past 6 and is IGNORED (guildh4.kod OpenSecretDoor `if piPos1 > 6 return`). So a plan that names its
// whole `cycle_ms` is retried after the cycle, not after the open window.
export function doorRetryAt(plan,pressedAt){
  const cycle=Number.isFinite(plan?.cycle_ms)&&plan.cycle_ms>0?plan.cycle_ms:0;
  return pressedAt+Math.max(1000,cycle,Number.isFinite(plan?.within_ms)&&plan.within_ms>0?plan.within_ms:5000)+200;
}

// A PRESS THE SERVER REFUSED IS NOT A DOOR THAT STAYED SHUT.
// `UserGo` (user.kod:5657) answers "You are unable to go anywhere." when PFLAG_NO_MOVE is
// set -- which `ResetPlayerFlagList` (player.kod:1162) does for as long as the character
// is RESTING -- and never reaches the room's SomethingTryGo at all. From the door's side
// that is indistinguishable from a slow door, so without this a seated character reports
// "no matching opening event" for ever. Kermit and Robin did, 1,900 times, 2026-09-24.
export const CANT_GO = /unable to go anywhere/i;
export function refusedToGo(c, since) {
  const events = c.eventsSince?.(since) ?? (c.events ?? []).filter(e => e.seq > since);
  return events.some(e => e.kind === 'message' && CANT_GO.test(String(e.text ?? '')));
}
