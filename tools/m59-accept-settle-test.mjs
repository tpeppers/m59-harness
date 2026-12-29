#!/usr/bin/env node
// m59-accept-settle-test.mjs — offline. The accepting side of a trade is told nothing on success (OFFER_CANCELED goes
// to the other side), so M59Client.acceptOffer settles its own trade after ACCEPT_SETTLE_MS. Pins: the trade is still
// readable right after the accept (callers read c.trade.theirs a beat later); settle closes it and emits trade-ended;
// a settle from an older accept never closes a newer trade. 2026-11-13: make_space refused "a trade is open" on two
// characters with no trade anywhere.
import { M59Client, ACCEPT_SETTLE_MS } from './m59-client.mjs';
import { pauseRefusal } from './m59-faculty-claim.mjs';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const fake = () => { const c = Object.create(M59Client.prototype); c.sent = []; c.events = [];
  c.send = op => c.sent.push(op); c.emit = (k, d) => c.events.push(k); c.tradeRevision = 3; return c; };

ok(ACCEPT_SETTLE_MS >= 5000, 'settle waits long enough for the server to cancel a failed accept');
const c = fake();
c.trade = { withName: 'Rowlf', theirs: [{ id: 1 }] };
c.acceptOffer();
ok(c.sent.length === 1, 'the accept is sent');
ok(c.trade?.theirs?.length === 1 && c.trade.acceptedAt, 'still readable right after the accept');
c.settleAccepted(3);
ok(c.trade === null, 'settle closes an accepted trade the server never closed');
ok(c.events.includes('trade-ended') && c.lastTradeWith?.name === 'Rowlf', 'and says so');

const d = fake();
d.trade = { withName: 'X' }; d.acceptOffer(); d.tradeRevision++; d.trade = { withName: 'Y' };
d.settleAccepted(3);
ok(d.trade?.withName === 'Y', 'an old settle never closes a newer trade');

const e = fake(); e.trade = null; e.acceptOffer();
ok(e.trade === null && e.sent.length === 1, 'accept with no trade is just the send');

// THE SIDE THAT CANCELS IS TOLD NOTHING EITHER (UserCancelOffer, user.kod): the same latch, by the other door.
const pauses = trade => pauseRefusal({ trading: !!trade });
const f = fake(); f.trade = { role: 'offerer', withName: 'Rowlf', ours: [{ id: 1 }] };
ok(pauses(f.trade) === 'in the middle of a trade', 'an open trade refuses an order');
f.cancelOffer();
ok(f.sent.length === 1 && f.trade === null && pauses(f.trade) === null, 'our own cancel closes it, and orders are taken again');
ok(f.events.includes('trade-ended') && !f.lastTradeWith, 'and says so, crediting nobody');
ok(f.lateTradeWord(), 'an echo still on its way opens nothing');
f.tradeCancelledAt -= 60_000; ok(!f.lateTradeWord(), 'but only for a moment');
f.tradeCancelledAt = Date.now(); f.pendingOfferTo = { id: 2 }; ok(!f.lateTradeWord(), 'and a new offer\'s own echo is heard');
const g = fake(); g.trade = null; g.pendingOfferTo = { id: 2 }; g.cancelOffer();
ok(g.trade === null && g.pendingOfferTo === null && !g.events.length, 'cancelled before the server answered: nothing is left open');

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
