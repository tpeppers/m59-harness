// /faction — WHO IN THE FLEET SERVES WHOM, HOW HIGH, AND WHAT IT IS WORTH TO THEM RIGHT NOW.
//
// Three caches, none of them live, all of them evidence:
//
//   substrate/faction-status/<Character>.json   membership, soldier, loyalty clock (m59-faction-status.mjs)
//   substrate/faction-intel.jsonl               everything overheard about the struggle (m59-faction-intel.mjs),
//                                               and every answer the court gave when one of ours ASKED
//                                               (m59-faction-ask.mjs: ask / ask_result rows and the facts parsed)
//   the roster                                  which characters are ours, and which server
//
// The server never reports faction power. COURT STANDINGS is what the court SAID, when asked: a
// townsperson's power band (majority of at least three lines — about 8% of single lines are wrong,
// parlia.kod:734-736), a liege's exact councilor allegiance and member count. It is intersected with
// the arithmetic from flags and councilors overheard, which runs from "only what we saw" to "every
// unseen flag and councilor theirs"; a disagreement is shown, not resolved quietly. Neutral is never
// rumoured (library.kod:1295-1299), so its row is the estimate alone.
//
// "Personal strength" is parlia.kod's Effects Part — spell power, learn chance, to-hit, defense,
// regen, vigor, prices, damage — scaled by base × A × M / 10000 (CalcFactionBonus, :998-1074), A from
// power and M from membership. Both are RANGES here; an unknown membership is M 25–100, not 100.
// Factions grant NO attribute points; nothing in the kod touches a stat. Expected values assume the
// character is INTRIGUING (PK switch on and 40 base health).
//
// The log is read INCREMENTALLY (IntelTail): the broker keeps one reader per file and server and parses
// only what was appended since the last request, never the whole 11 MB again.

import { resolve } from 'node:path';
import { FactionStatusCache } from './m59-faction-status.mjs';
import { IntelTail, estimatePower, inferStandings, benefitValue, BENEFITS, POWER_BANDS, MEMBERSHIP_BUCKETS,
         FACTIONS, FLAG_COUNT, COUNCILORS, COUNCILOR_HOMES, COUNCILOR_POINTS, FLAG_POINTS, LAZY_DEFAULT_FLAGS,
         TOKEN_LOCATION_WRONG_CHANCE, INTEL_FILE } from './m59-faction-intel.mjs';
import { fleetFactionAsk, effectiveFactionAsk, ASK_NPCS } from './m59-faction-ask.mjs';
import { loyaltyDebt } from './m59-factions.mjs';
import { esc, ago, heroLink, NAV, STYLE } from './m59-page-chrome.mjs';

const NAMES = { duke: 'Duke', princess: 'Princess', rebel: 'Rebel', neutral: 'Unfactioned', unknown: 'Unknown' };
const COLOURS = { duke: '#c0392b', princess: '#8e44ad', rebel: '#27ae60', neutral: 'var(--dim)', unknown: 'var(--dim)' };
// soldshld.kod rank bands; a fresh shield is rank 4, the top is 10, one rank per enemy troop.
const RANK_MIN = { 'a lowly peon': 1, 'an average soldier': 3, 'a notable fighter': 5, 'a great warrior': 7, 'a supreme hero': 9 };
const ROOM_NPC = Object.fromEntries(ASK_NPCS.map(n => [n.room, n.name]));

// One incremental reader per (file, server), kept for the life of the process.
const tails = new Map();
export function intelTailFor(intelFile = INTEL_FILE, server = null) {
  const key = `${resolve(intelFile)}|${server ?? ''}`;
  let t = tails.get(key);
  if (!t) tails.set(key, t = new IntelTail({ file: intelFile, server }));
  return t;
}

/**
 * @param characters [{ agent, character }] — the fleet, from the roster
 * @param server     "host:port" the roster plays on, to keep two servers' intel apart
 * @param fleet      the fleet name, for its faction_ask policy file
 */
export function factionReport({ characters = [], server = null, statusDir = 'substrate/faction-status',
                                intelFile = INTEL_FILE, now = Date.now(), fleet = null, policyDir = undefined } = {}) {
  const cache = new FactionStatusCache({ dir: statusDir, now: () => now });
  const fp = fleetFactionAsk(fleet, { report: () => {}, ...(policyDir ? { dir: policyDir } : {}) });
  const tail = intelTailFor(intelFile, server);
  const state = tail.snapshot({ now, fresh: fp.policy.needs });
  const power = estimatePower(state);
  const standings = inferStandings(state, power, { now });

  const people = characters.map(({ agent, character }) => {
    const st = character ? cache.read(character) : null;
    const faction = st?.faction ?? 'unknown';
    const rank = state.ranks[character] ?? state.ranks[agent] ?? null;
    const lo = RANK_MIN[rank?.title];
    const sf = standings.factions[faction];
    const benefits = sf ? sf.benefits.map(b => ({ ...b, flat: BENEFITS.find(x => x.kind === b.kind)?.flat ?? null })) : [];
    return {
      agent, character, faction, soldier: st?.soldier === true, observed_at: st?.observed_at ?? null,
      loyalty: st?.loyalty ?? null, debt: st ? loyaltyDebt(st, now) : null,
      rank, kills_to_max: lo ? { min: Math.max(0, 9 - (lo + 1)), max: Math.max(0, 9 - lo) } : null,
      measured: state.bonuses[character] ?? state.bonuses[agent] ?? {},
      benefits,
    };
  });

  const counts = Object.fromEntries([...FACTIONS, 'unknown'].map(f => [f, people.filter(x => x.faction === f).length]));
  for (const f of FACTIONS) standings.factions[f].fleet_members = counts[f];
  return { now, server, fleet, rows: tail.stats.rows, state, power, standings, people, counts,
           soldiers: people.filter(x => x.soldier).length,
           asks: state.asks, tokenRumours: state.tokenRumours,
           policy: { ...effectiveFactionAsk({ fleet: fp }), file: fp.file, exists: fp.exists, problems: fp.problems } };
}

const range = (a, b, unit = '') => a === b ? `${a}${unit}` : `${a}–${b}${unit}`;
const badge = f => `<span class="fbadge" style="--c:${COLOURS[f] ?? 'var(--dim)'}">${esc(NAMES[f] ?? f)}</span>`;
const where = v => {
  if (!v) return '';
  const room = v.room != null ? ` (${v.room})` : '';
  const from = v.npc ? `from ${esc(v.npc)}${room}` : (v.room != null ? `in room ${v.room}` : '');
  const by = v.by ? ` via ${esc(v.by)}` : '';
  const how = v.via && v.via !== 'ask' ? ` <span class="dim">(${esc(v.via)})</span>` : '';
  return `${from}${by}${how}`;
};

export function renderFaction(opts = {}) {
  const r = opts.report ?? factionReport(opts);
  const { power, state, standings } = r;

  const cards = ['duke', 'princess', 'rebel', 'neutral', 'unknown'].map(f =>
    `<div class="card"><div class="k">${esc(NAMES[f])}</div><div class="v" style="color:${COLOURS[f]}">${r.counts[f]}</div>` +
    `<div class="n">${f === 'unknown' ? 'never observed' : 'characters'}</div></div>`).join('') +
    `<div class="card"><div class="k">Soldiers</div><div class="v">${r.soldiers}</div><div class="n">wearing a shield</div></div>` +
    `<div class="card"><div class="k">Power shift</div><div class="v sm">${esc(ago(state.shifts.at(-1)))}</div><div class="n">${state.shifts.length} heard</div></div>`;

  // ---------------------------------------------------------------- court standings
  const standRows = ['duke', 'princess', 'rebel', 'neutral'].map(f => {
    const s = standings.factions[f], v = s.votes, est = power.factions[f];
    let pw;
    if (s.never_rumoured) pw = '<span class="dim">never rumoured — estimate only</span>';
    else if (s.band) {
      const newest = v.newest;
      pw = `<b>${s.band} — ${esc(s.band_phrase ?? POWER_BANDS[s.band])}</b>` +
        `<div class="dim small">${v.agree} of ${v.n} agree${v.enough ? '' : ` (want ${state.fresh?.power_votes ?? 3})`}; ` +
        `newest ${where(newest)}, ${esc(ago(newest?.at))}</div>`;
    } else if (v?.stale) {
      const last = v.newest;
      pw = `<span class="stale">STALE</span> <span class="dim">last: ${last?.band} ${where(last)}, ${esc(ago(last?.at))} — ${esc(v.stale_reason)}</span>`;
    } else pw = '<span class="dim">no rumour yet</span>';
    const pts = s.census
      ? `<b>${range(s.points[0], s.points[1])}</b><div class="dim small">council exact: ${s.seats} × ${COUNCILOR_POINTS}</div>`
      : `<b>${range(s.points[0], s.points[1])}</b><div class="dim small">seen ${est.flags} flag(s), ${est.councilors} councilor(s)${s.conflict ? ' · <span class="bad">band disagrees with the claims heard</span>' : ''}</div>`;
    const flags = `${range(s.flags_implied[0], s.flags_implied[1])}<div class="dim small">prior ${s.prior_flags} (untouched server)</div>`;
    const m = s.membership;
    const mem = m ? `${esc(MEMBERSHIP_BUCKETS[m.bucket])}<div class="dim small">M ${range(s.M[0], s.M[1], '%')}; ${where(m)}, ${esc(ago(m.at))}` +
        `${m.stale ? ' <span class="stale">STALE</span>' : ''}; our fleet: ${s.fleet_members ?? 0}</div>`
      : `<span class="dim">unknown (M 25–100%)</span><div class="dim small">our fleet: ${s.fleet_members ?? 0} at least</div>`;
    const ben = s.benefits.filter(b => b.max != null).map(b =>
      `<span class="ben">${esc(b.label)} <b>${range(b.low, b.high)}</b><span class="dim">/${b.max}${esc(b.unit)}</span></span>`).join(' ');
    return `<tr><td>${badge(f)}</td><td>${pw}</td><td class="num">${pts}</td><td class="num">${flags}</td><td>${mem}</td>` +
      `<td class="num">${range(s.A[0], s.A[1], '%')}</td><td class="strength">${ben}</td></tr>`;
  }).join('');

  // ---------------------------------------------------------------- ask health
  const a = r.asks ?? { day: 0, by_outcome: {}, by_room: {}, unparsed: [] };
  const pol = r.policy ?? { on: true, source: 'default' };
  const outcomes = Object.entries(a.by_outcome).map(([k, n]) => `${esc(k)} ${n}`).join(' · ') || 'none';
  const rooms = Object.entries(a.by_room).map(([room, o]) =>
    `<tr><td>${esc(ROOM_NPC[room] ?? '?')} <span class="dim">(${esc(room)})</span></td><td>${Object.entries(o).map(([k, n]) => `${esc(k)} ${n}`).join(' · ')}</td></tr>`).join('');
  const unparsed = (a.unparsed ?? []).map(u => `<li><b>${esc(u.npc ?? '?')}</b> to "${esc(u.word ?? '')}": ${esc(u.text)} <span class="dim">${esc(ago(u.at))}</span></li>`).join('');
  const askCard = `<div class="askcard"><b>Asking is ${pol.on ? 'ON' : 'OFF'}</b> <span class="dim">(${esc(pol.source)}${pol.exists ? `, ${esc(pol.file)}` : ', no fleet file: committed defaults'})</span>` +
    `${(pol.problems ?? []).map(p => `<div class="bad small">${esc(p)}</div>`).join('')}` +
    `<div>Last 24 h: ${a.day} word(s) — ${outcomes}${a.last ? `; last ${esc(a.last.outcome)} from ${esc(a.last.npc ?? '?')} via ${esc(a.last.by ?? '?')} ${esc(ago(a.last.at))}` : ''}</div>` +
    (rooms ? `<div class="tablewrap"><table><tr><th>Where</th><th>Outcomes (24 h)</th></tr>${rooms}</table></div>` : '') +
    (unparsed ? `<div class="small">Replies that did not parse — the server words a line differently from the kod:<ul>${unparsed}</ul></div>` : '') +
    '</div>';

  const flagRows = Object.entries(state.flags).sort((x, y) => y[1].at - x[1].at).map(([place, v]) =>
    `<tr><td>${esc(place)}</td><td>${badge(v.holder)}</td><td class="dim">${esc(ago(v.at))}</td></tr>`).join('');
  const conRows = COUNCILORS.map(c => {
    const v = state.councilors[c];
    const st = v?.stale_reason ? ` <span class="stale" title="${esc(v.stale_reason)}">STALE</span>` : '';
    const lever = v && v.strength === 'weak' ? ' <span class="good small">lever</span>' : '';
    return `<tr><td>${esc(c)} <span class="dim small">(${COUNCILOR_HOMES[c]})</span></td><td>${v ? badge(v.faction) : '<span class="dim">unknown</span>'}</td>` +
      `<td class="dim">${esc(v?.strength ?? '')}${lever}</td><td class="dim small">${v ? `${where(v) || esc(v.source ?? '')}` : ''}</td>` +
      `<td class="dim">${v ? esc(ago(v.at)) : ''}${st}</td></tr>`;
  }).join('');
  const tokenRows = state.tokens.slice(-10).reverse().map(t =>
    `<tr><td>${esc(t.token)}</td><td class="dim">${esc(ago(t.at))}</td></tr>`).join('');
  const sightRows = (r.tokenRumours ?? []).slice().reverse().map(t =>
    `<tr><td>${esc(t.token)}${t.seat ? ` <span class="dim small">→ ${esc(t.seat)}</span>` : ''}</td><td>${esc(t.place)}</td>` +
    `<td class="dim small">${esc(t.source)} ${where(t)}</td><td class="dim">${esc(ago(t.at))}</td></tr>`).join('');

  const personRows = r.people.map(x => {
    const rank = x.rank
      ? `${esc(x.rank.title)}${x.kills_to_max ? ` <span class="dim">· ${range(x.kills_to_max.min, x.kills_to_max.max)} to max</span>` : ''}` +
        `<div class="dim small">read ${esc(ago(x.rank.at))}</div>`
      : (x.soldier ? '<span class="dim">not read</span>' : '');
    const l = x.loyalty;
    let favour = '';
    if (l?.served_at) favour = `served ${esc(ago(l.served_at))}`;
    if (x.debt) favour += `${favour ? '<br>' : ''}<span class="${x.debt.soldier ? 'dim' : 'bad'}">asked ${esc(ago(x.debt.warned_at))}` +
      `${x.debt.due_in_ms != null ? `, due in ${Math.max(0, Math.round(x.debt.due_in_ms / 60000))} min` : ' (a soldier is never expelled)'}</span>`;
    if (l?.lost_at) favour += `${favour ? '<br>' : ''}<span class="bad">expelled ${esc(ago(l.lost_at))}</span>`;
    if (!favour && x.faction !== 'neutral' && x.faction !== 'unknown') favour = '<span class="dim">no service seen</span>';
    const strength = x.benefits.filter(b => b.max != null).map(b => {
      const m = x.measured[b.kind];
      const hint = m ? ` <span class="${m.last === 'up' ? 'good' : 'bad'}" title="${m.up} up, ${m.down} down, last ${esc(ago(m.last_at))}">${m.last === 'up' ? '▲' : '▼'}</span>` : '';
      return `<span class="ben">${esc(b.label)} <b>${range(b.low, b.high)}</b><span class="dim">/${b.max}${esc(b.unit)}</span>${hint}</span>`;
    }).join(' ');
    return `<tr><td><b>${x.character ? heroLink(x.character) : esc(x.agent)}</b> <span class="dim">${esc(x.agent)}</span></td><td>${badge(x.faction)}</td>
      <td>${x.soldier ? '🛡' : ''}</td><td>${rank}</td><td>${favour}</td><td class="strength">${strength}</td>
      <td class="dim">${esc(ago(x.observed_at))}</td></tr>`;
  }).join('');

  const benefitRows = BENEFITS.map(b => `<tr><td>${esc(b.label)}</td>` + ['duke', 'princess', 'rebel', 'neutral'].map(f => {
    if (!b.applies[f]) return '<td class="dim">—</td>';
    const s = standings.factions[f];
    const lo = benefitValue(b, f, { contribution: s.A[0], members: s.M[0] });
    const hi = benefitValue(b, f, { contribution: s.A[1], members: s.M[1] });
    const v = b.base == null ? (b.fixed == null ? 'yes' : `${b.fixed}${b.unit}`)
      : `<b>${range(lo.value, hi.value)}</b><span class="dim">/${lo.max}${esc(b.unit)}</span>`;
    return `<td>${v}<div class="dim small">${esc(b.applies[f])}</div></td>`;
  }).join('') + '</tr>').join('');

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Factions</title>
<style>${STYLE}
  .bad { color:var(--bad); } .good { color:var(--good); } .dim { color:var(--dim); } .small { font-size:.75rem; }
  .card .v.sm { font-size:1.1rem; }
  table { border-collapse:collapse; width:100%; font-size:.85rem; }
  th { text-align:left; color:var(--dim); font-weight:500; font-size:.75rem; text-transform:uppercase;
       letter-spacing:.04em; border-bottom:1px solid var(--line); padding:.3rem .5rem; }
  td { padding:.28rem .5rem; border-bottom:1px solid var(--line); vertical-align:top; }
  td.num { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
  .tablewrap { overflow-x:auto; }
  .fbadge { display:inline-block; font-size:.72rem; font-weight:600; padding:.05rem .5rem; border-radius:999px;
            border:1px solid var(--c); color:var(--c); white-space:nowrap; }
  .stale { display:inline-block; font-size:.68rem; font-weight:700; padding:0 .4rem; border-radius:4px;
           border:1px solid var(--bad); color:var(--bad); }
  .askcard { border:1px solid var(--line); border-radius:8px; padding:.6rem .8rem; margin:.6rem 0; font-size:.85rem; }
  .ben { display:inline-block; margin:0 .6rem .15rem 0; white-space:nowrap; font-size:.8rem; }
  td.strength { min-width:260px; }
  .cols { display:grid; grid-template-columns:repeat(auto-fit,minmax(260px,1fr)); gap:1.25rem; }
  @media (max-width:600px) { body { padding:1rem 16px 3rem; } }
</style></head><body><div class="wrap">
${NAV('faction')}
<h1>Factions</h1>
<div class="sub">The fleet's cached faction standing, what the court said when our characters asked, and an estimate of
  each faction's power built from everything the fleet has overheard (${r.rows} sightings${r.server ? ` on ${esc(r.server)}` : ''}).
  Nothing here is read live.</div>
<div class="cards">${cards}</div>

<h2>Court standings</h2>
<div class="tablewrap"><table>
<tr><th>Faction</th><th>Power (what the court says)</th><th>Points of 2000</th><th>Flags implied</th><th>Members</th><th>Power factor A</th><th>Bonus to a member (range/max)</th></tr>
${standRows}
</table></div>
<div class="caveat">Power is the majority of the townspeople's rumour lines since the last power shift and within
  ${Math.round((state.fresh?.power_fresh_ms ?? 0) / 3600000)} h: one line in ten is re-rolled at random, so about 8% are wrong
  and a single line decides nothing. Points intersect the band's range (band 5 ≥ 1000, 4 750–999, 3 500–749, 2 250–499, 1 below)
  with what the claims and councilors heard allow; a fresh census of all five councilors (${COUNCILOR_POINTS} points each, worth about
  ${(COUNCILOR_POINTS / FLAG_POINTS).toFixed(1)} flags) makes the council half exact. Flags implied is what is left for the territory game
  at ${FLAG_POINTS.toFixed(1)} points a flag; the prior is an untouched server's ${LAZY_DEFAULT_FLAGS.duke}/${LAZY_DEFAULT_FLAGS.princess}/${LAZY_DEFAULT_FLAGS.rebel}/${LAZY_DEFAULT_FLAGS.neutral}.
  A member's bonus is base × A × M ÷ 10000: A from power (−10% to 150%), M from the membership bucket
  (few or small 100%, average 50–100%, large 25–50%, huge 25%; no penalty at all below 12 intriguing players on the server).
  Our own members are a floor on the count, never the count.</div>
${askCard}

<h2>Characters</h2>
<div class="tablewrap"><table>
<tr><th>Character</th><th>Faction</th><th>Soldier</th><th>Rank</th><th>Last favour</th><th>Personal strength (range/max)</th><th>Observed</th></tr>
${personRows || '<tr><td colspan="7" class="dim">No roster.</td></tr>'}
</table></div>
<div class="caveat">Rank is the shield's own band (rank 1–10 in pairs, a fresh shield is 4), read when
  <code>max-faction-shield</code> inspects it; kills to max count one rank per enemy troop. "Last favour" is the liege's loyalty
  service: when one was seen completed, and any request still open. Strength is the faction's bonus at the court standings
  above, if the character is intriguing (PK switch on, 40+ base health) — otherwise a small flat bonus. ▲/▼ is the server's own
  1-in-101 hint that the bonus is currently positive or not. Factions give no attribute points.</div>

<div class="cols">
<div><h2>Flags</h2><div class="tablewrap"><table><tr><th>Place</th><th>Held by</th><th>Seen</th></tr>
${flagRows || '<tr><td colspan="3" class="dim">No claim heard yet.</td></tr>'}</table></div>
<div class="caveat">${power.seen_flags} of ${FLAG_COUNT} flags seen claimed; an unseen flag is unknown, not neutral.</div></div>
<div><h2>Council</h2><div class="tablewrap"><table><tr><th>Councilor (home)</th><th>Leans</th><th>Strength</th><th>Source</th><th>Seen</th></tr>
${conRows}</table></div>
<div class="caveat">A liege's answer to a councilor's name is exact. A returned token flips a councilor of another faction
  whose strength is at most the deliverer's bump (tokngame.kod SetState :300-360), so a <b>weak</b> councilor is a lever:
  one token is ${COUNCILOR_POINTS} points to the faction that takes the seat. Token N belongs to seat N (runed coffer → Alzahakar,
  jeweled egg → Bei Naq, jade cat → Cylill, demon skull → Drechx, crystal sphere → Esseldi); a returned token marks its
  councilor stale, and a scandal makes him neutral and weak.</div>
<h2>Token returns</h2><div class="tablewrap"><table><tr><th>Token</th><th>When</th></tr>
${tokenRows || '<tr><td colspan="2" class="dim">None heard.</td></tr>'}</table></div>
<h2>Token sightings</h2><div class="tablewrap"><table><tr><th>Token</th><th>Seen near</th><th>Source</th><th>When</th></tr>
${sightRows || '<tr><td colspan="4" class="dim">None heard.</td></tr>'}</table></div>
<div class="caveat">${TOKEN_LOCATION_WRONG_CHANCE}% of the places named are a random room (TOKEN_LOCATION_WRONG_CHANCE). A liege
  tells only its own members.</div></div>
</div>

<h2>What each faction grants</h2>
<div class="tablewrap"><table>
<tr><th>Benefit</th><th>${badge('duke')}</th><th>${badge('princess')}</th><th>${badge('rebel')}</th><th>${badge('neutral')}</th></tr>
${benefitRows}
</table></div>
<div class="caveat">Range at the court standings / the most the formula allows (150% of normal; unfactioned get a quarter).
  The Princess price perk and the Rebel damage perk are fixed: their functions never read power or membership.</div>
<div class="caveat small">Sources (kod): court rumours parlia.kod:709-805 (CourtStateRumor), membership 827-902 (CourtNumberRumor),
  the bonus formula 998-1074 (CalcFactionBonus); councilor and token answers tokngame.kod:764-958; earshot holder.kod:604-627
  (SAY_RADIUS 50, squared, in squares); who answers what library.kod:1302-1311 (lieges), 1366-1374 (Paddock), 1534-1540
  (Ran er'Hoth), 1562-1568 (D'Franco), 1625-1631 (Yevitan).</div>
</div></body></html>`;
}
