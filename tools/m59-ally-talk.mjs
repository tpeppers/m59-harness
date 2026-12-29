// WHAT IS SAID TO A BOT BY WHOEVER LEADS IT, AND WHAT THE BOT SAYS BACK.
//
//   heardOrder(text)          the order in a spoken sentence, or null. Pure
//   addressed(text, names)    who a sentence is for: { to: name|null, rest }
//   createTalkLog()           the last 20 things bots said to the player
//   spokenOrders              methods of the order book (m59-ally-orders.mjs): listen, answer
//
// A STRANGER IS NOT ANSWERED AND NOT OBEYED. A line counts only when its speaker is the character who leads that bot:
// the name the lease was taken under, or the `leader` an order under that lease named. Everything anybody types on a
// shared server is untrusted text, so nothing in a line is ever carried on: it selects one of the orders below, or not.
import { leaderWord } from './m59-faculty-claim.mjs';
import { plain } from './m59-plain-words.mjs';
import { unwrapSpeech } from './m59-inbox.mjs';

const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
/** `Anna says, "follow me"` on the wire; the words alone here. */
const wordsOf = text => { const u = unwrapSpeech(String(text ?? '')); return u.wrapped ? u.said : String(text ?? ''); };
const KEEP = 20, LISTEN_MS = 1_000, ANSWER_AFTER_MS = 600, ANSWER_BY_MS = 2_000, HEARD_EVERY_MS = 5_000, LEAD_UNSEEN_MS = 30_000;

// Whole sentences only, with the small words people put round them. "do not follow me" is no order to follow.
const TRIM = /^(?:please|ok(?:ay)?|hey|now)[\s,]+|[\s,]+(?:please|now|will you|would you|all of you|everybody|everyone|guys|all|again)$/i;
const SPOKEN = [
  [/^(?:follow|come with|stay with|come to|come here|with) ?(?:me)?$/, 'follow'],
  [/^(?:stop|stop (?:it|that|there)|halt|as you were|dismissed|stand down|at ease)$/, 'stand_down'],
  [/^(?:hold|hold (?:here|position|on|this spot|your position|the line)|stay|stay (?:here|there|put)|wait|wait (?:here|there))$/, 'hold'],
  [/^(?:attack|kill|hit|get|help me (?:attack|kill|with)) (?:my target|this one|it|him|her|that one)$|^(?:attack|assist|assist me|help me fight)$/, 'attack'],
  [/^(?:heal|heal me|help me|i need (?:a heal|healing)|i am hurt|i'm hurt)$/, 'heal'],
  [/^(?:buff me|buff|bless me)$/, 'buff'],
  [/^(?:rest|rest here|sit|sit down|take a rest|recover|rest up)$/, 'rest'],
  [/^(?:retreat|run|run away|flee|get out|get out of (?:here|there)|get to safety|fall back|back to safety)$/, 'retreat'],
];
/** 'follow' | 'stand_down' | 'hold' | 'attack' | 'heal' | 'buff' | 'rest' | 'retreat' | null */
export function heardOrder(text) {
  let s = String(text ?? '').toLowerCase().replace(/[’`]/g, "'").replace(/[.!?;:"()]+/g, ' ').replace(/\s+/g, ' ').trim();
  for (let was = null; was !== s;) { was = s; s = s.replace(TRIM, '').trim(); }
  return SPOKEN.find(([re]) => re.test(s))?.[1] ?? null;
}
/** "Kermit, follow me" is for Kermit alone. A sentence that begins with nobody's name is for all who hear it. */
export function addressed(text, names) {
  const s = String(text ?? '').trim(), all = [...new Set([...names].filter(Boolean))], first = n => n.split(/\s+/)[0];
  // Whole names before first names; a first name that two of them have calls neither.
  const calls = [...all.map(n => [n, n]), ...all.filter(n => all.filter(o => same(first(o), first(n))).length === 1).map(n => [first(n), n])];
  for (const [call, name] of calls.sort((a, b) => b[0].length - a[0].length)) {
    if (call.length < 3 || !s.toLowerCase().startsWith(call.toLowerCase())) continue;
    const rest = s.slice(call.length);
    if (/^[\s,:!.]+\S/.test(rest)) return { to: name, rest: rest.replace(/^[\s,:!.]+/, '') };
  }
  return { to: null, rest: s };
}

export function createTalkLog({ keep = KEEP } = {}) {
  const lines = []; let n = 0;
  return {
    add({ agent, from, text, at = Date.now() }) {
      lines.push({ id: `${agent}-${at}-${++n}`, agent, from: from ?? agent, text: String(text ?? '').slice(0, 200), at });
      if (lines.length > keep) lines.splice(0, lines.length - keep);
    },
    list: () => lines.map(l => ({ ...l })),
  };
}

export const spokenOrders = {
  /**
   * Every bot led through here: agent -> { lease, pid, owner, leader }. `b.lead` is the one record of it, and it ends here:
   * when the gateway no longer holds that lease (given back, run out, replaced), or in checkLeads when the harness says so.
   */
  leads() {
    const held = new Map((this.io.leads?.() ?? []).map(l => [l.agent, l]));
    for (const [agent, l] of held) {
      const b = this.book(agent);
      // The harness said this lease is over. Only a later heartbeat that was accepted says otherwise.
      if (b.over?.lease === l.lease && !(l.until > b.over.until)) continue;
      if (b.lead && b.lead.lease !== l.lease) this.endLead(b);
      b.lead = { seen_at: this.now(), ...b.lead, ...l, leader: b.lead?.leader ?? null, here: true };
    }
    const out = new Map();
    for (const [agent, b] of this.agents) {
      if (!b.lead) continue;
      if (b.lead.here && held.get(agent)?.lease !== b.lead.lease || this.now() - b.lead.seen_at > LEAD_UNSEEN_MS && !b.lead.here) this.endLead(b);
      else out.set(agent, { ...b.lead });
    }
    return out;
  },
  /** Nobody leads this bot any more, or somebody else does: nothing it hears is an order, and it owes nobody an answer. */
  endLead(b) {
    const { agent, lease, until } = b.lead ?? {};
    if (!lease) return;
    b.lead = null; b.over = { lease, until: until ?? 0 };
    if (b.stance?.lease === lease) b.stance = null;
    this.ears.delete(agent); this.targets.delete(lease);
    this.answers = this.answers.filter(x => x.agent !== agent);
  },
  /** What the harness says about each lead: active, on the same broker, and still the same lease. */
  checkLeads(world) {
    for (const [agent, lead] of this.leads()) {
      const c = world.control?.[agent], b = this.agents.get(agent);
      if (!c) continue;
      const other = c.lease_state === 'active' && (c.lease_id && lead.lease_id && c.lease_id !== lead.lease_id || lead.owner && c.owner && c.owner !== lead.owner);
      if (c.lease_state === 'active' && !other && (!world.health?.pid || !lead.pid || world.health.pid === lead.pid)) { b.lead.seen_at = this.now(); b.lead.lease_id ??= c.lease_id ?? null; continue; }
      if (other && b.current?.lease === lead.lease) this.finish(b, 'lease-ended', 'somebody else leads them now');
      this.endLead(b);
    }
  },
  /** At most once a second. Asks for what each led bot heard since the last time, and acts on the leader's words. */
  async listen() {
    const t = this.now();
    if (!this.io.hears || t - (this.listenedAt ?? -Infinity) < LISTEN_MS || this.listening) return;
    this.listenedAt = t; this.listening = true;
    try {
      const leads = this.leads();
      for (const a of this.ears.keys()) if (!leads.has(a)) this.ears.delete(a);
      if (!leads.size) return;
      const heard = [];
      await Promise.all([...leads].map(async ([agent, lead]) => {
        const ear = this.ears.get(agent);
        // The first question only finds the place: what was said before the lead began is nobody's order.
        const got = await this.io.hears(agent, ear?.seq ?? null).catch(() => null);
        if (!got || !Number.isFinite(got.seq) || this.agents.get(agent)?.lead?.lease !== lead.lease) return;     // it ended meanwhile
        this.ears.set(agent, { ...ear, seq: got.seq, name: got.heard_by ?? lead.character ?? ear?.name ?? null });
        if (!ear || got.seq < ear.seq) return;            // a new keeper counts from the start again
        const who = lead.leader ?? leaderWord(lead.owner);
        for (const line of got.messages ?? [])
          if (!line.self && who && who !== 'C&C' && same(line.name, who) && ['say', 'yell', 'dm', 'tell', 'group-one', 'group'].includes(line.channel))
            heard.push({ agent, lead, line: { ...line, text: wordsOf(line.text) }, who });
      }));
      await this.obey(heard);
    } finally { this.listening = false; }
  },
  async obey(heard) {
    const t = this.now(), names = [...this.ears.values()].map(e => e.name), aloud = new Map();
    for (const h of heard) {
      const tell = !['say', 'yell'].includes(h.line.channel);
      const { to, rest } = tell ? { to: null, rest: addressed(h.line.text, [this.ears.get(h.agent)?.name]).rest } : addressed(h.line.text, names);
      if (to && !same(to, this.ears.get(h.agent)?.name)) continue;
      const said = heardOrder(rest), one = { ...h, tell, said };
      if (tell) await this.obeyOne(one);
      else { const key = `${h.who}\0${h.line.text}`; aloud.set(key, [...(aloud.get(key) ?? []), one]); }     // one sentence, heard by many
    }
    for (const all of aloud.values()) {
      all.sort((a, b) => a.agent.localeCompare(b.agent));
      const said = all[0].said;
      // Healing one person takes one healer, and one answer that a remark was heard is enough.
      if (!said) { await this.obeyOne(all[0]); continue; }
      if (['heal', 'buff'].includes(said) && all.length > 1) {
        try {
          const lease = Object.fromEntries(all.map(h => [h.agent, h.lead.lease]));
          const best = await this.pick({ agents: all.map(h => h.agent), order: this.spokenOrder(all[0]) , leases: lease });
          await this.obeyOne(all.find(h => h.agent === best.agent)); continue;
        } catch (error) { this.reply(all[0], plain(error?.message, 'nobody here can do that'), t); continue; }
      }
      for (const h of all) await this.obeyOne(h);
    }
  },
  spokenOrder({ said, who, lead }) {
    const target = this.targets.get(lead.lease);
    return said === 'follow' ? { kind: 'follow', leader: who }
      : said === 'attack' ? { kind: 'assist', leader: who, ...(target ? { target_id: target.id, target_name: target.name } : {}) }
      : said === 'heal' || said === 'buff' ? { kind: 'support', leader: who, what: said }
      : { kind: said };
  },
  async obeyOne(h) {
    const t = this.now(), ear = this.ears.get(h.agent);
    if (!h.said) {
      if (t - (ear.heardAt ?? -Infinity) < HEARD_EVERY_MS) return;
      ear.heardAt = t; return this.reply(h, 'I hear you.', t);
    }
    if (h.said === 'attack' && !this.targets.get(h.lead.lease)) this.reply(h, 'I do not see what you have as target; I stay with you.', t);
    try {
      const id = `said-${h.agent}-${t}`;
      this.submit({ id, agents: [h.agent], order: this.spokenOrder(h), lease_token: h.lead.lease, broker_pid: h.lead.pid });
      this.answers.push({ h, id, from: t });
    } catch (error) { this.reply(h, plain(error?.message, 'I cannot do that'), t); }
  },
  /** Answers wait a moment for the order to have something to say. */
  answer() {
    const t = this.now();
    this.answers = this.answers.filter(a => {
      const b = this.agents.get(a.h.agent), rec = b?.current?.id === a.id ? b.current : b?.past.find(r => r.id === a.id);
      if (t - a.from < ANSWER_AFTER_MS || (!rec?.detail && t - a.from < ANSWER_BY_MS)) return true;
      this.reply(a.h, rec?.detail ?? 'on it', t);
      return false;
    });
  },
  /** Back the way it came: a tell is answered by a tell, a word aloud aloud. It is in the list even if the words get lost. */
  reply(h, text, t = this.now()) {
    this.talk.add({ agent: h.agent, from: this.ears.get(h.agent)?.name ?? h.agent, text, at: t });
    this.io.call('say', { agent: h.agent, text: String(text).slice(0, 200), ...(h.tell ? { type: 'tell', to: h.who } : { type: 'say' }) })
      .catch(error => this.log(`[ally] ${h.agent} could not answer: ${error?.message ?? error}`));
  },
};
