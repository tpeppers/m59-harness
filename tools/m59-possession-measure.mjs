// HOW FAST THE PICTURE FOLLOWS A CHARACTER THAT CHANGES HANDS (the targets of docs/m59-possession.md).
//
//   node tools/m59-possession-measure.mjs [rounds]          ten rounds: about eight minutes, offline
//
// Each round a person takes a character from its keeper, walks for 20 seconds and leaves, while C&C's read
// is polled ten times a second. The programs are real, the game server is m59-possession-rig.mjs's: it logs a
// keeper in without the wait a real server can add. So these numbers are the harness's own share.
import { Rig, sleep, until, percentile } from './m59-possession-rig.mjs';

const rounds = Number(process.argv[2] ?? 10), rig = new Rig({ agents: ['t1', 't2'], log: m => console.log('  ' + m) });
const taking = [], leaving = [], gaps = [], ages = [], shown = [], jumps = []; let missing = 0, frames = 0, unseen = 0, code = 0;
const p = v => v.length ? { n: v.length, p50: percentile(v, .5), p90: percentile(v, .9), p95: percentile(v, .95), max: Math.max(...v) } : { n: 0 };
try {
  await rig.start({ flags: { observation: 'on', agents: [], self_forward: true, orders: true } });
  await until(async () => { const v = await rig.read().catch(() => null); return v && rig.agents.every(a => rig.live(v.looks[a])); }, 120_000, 'the keepers');
  for (let i = 0; i < rounds; i++) {
    const a = rig.agents[i % 2], s = rig.sample(a), man = await rig.person(a, { enter: false }), me = rig.game.people[a];
    await man.enter(); const from = man.enteredAt;
    await until(() => s.frames.find(f => f.t > from && f.holder === 'person' && rig.live(f.row) && f.row.observation.position.source === 'watcher'), 90_000, 'creatures live again');
    taking.push(s.frames.find(f => f.t > from && f.holder === 'person' && rig.live(f.row)).t - from);
    const walk = Date.now(), x = 1200, y = 1600;
    for (let k = 0; k < 7; k++) { man.say({ cmd: 'walk', x: x + (k % 2 ? 0 : 480), y }); await sleep(3000); }
    const stop = Date.now(), moves = rig.game.events('move', a).filter(e => e.at >= walk && e.at < stop - 1500);
    await man.leave(); const left = Date.now();
    await until(() => s.frames.find(f => f.t > left && f.holder === 'keeper' && rig.live(f.row)), 120_000, 'the keeper'); leaving.push(s.frames.find(f => f.t > left && f.holder === 'keeper' && rig.live(f.row)).t - left);
    const all = await s.stop(); frames += all.length; missing += all.filter(f => f.row.error).length;
    let last = null;
    for (const f of all.filter(f => f.t >= walk && f.t <= stop && f.row.you)) { shown.push(f.t + f.took - f.row.observation.position.at_ms); const k = `${f.row.you.x},${f.row.you.y}`; if (k !== last?.k) { if (last) gaps.push(f.t - last.t); last = { k, t: f.t }; } }
    for (const m of moves) { const f = all.find(f => f.t + f.took >= m.at && f.row.you && Math.abs(f.row.you.x - m.x) <= 1 && Math.abs(f.row.you.y - m.y) <= 1); if (f && f.t - m.at < 5000) ages.push(f.t + f.took - m.at); else unseen++; }
    // A place in the picture that was over a square from everywhere the server had the character.
    const been = [...rig.game.events('move', a).filter(e => e.at > all[0].t), { x: all[0].row.you?.x, y: all[0].row.you?.y }, { x: me.x, y: me.y }];
    for (const f of all) if (f.row.you && !been.some(q => Math.hypot(q.x - f.row.you.x, q.y - f.row.you.y) <= 64)) jumps.push([f.row.you.x, f.row.you.y, f.row.observation.position.source]);
    console.log(`  round ${i + 1} (${a}): control ${taking.at(-1)} ms, keeper back ${leaving.at(-1)} ms`);
  }
  console.log(JSON.stringify({ between_position_updates_while_walking: p(gaps), move_until_shown: p(ages), moves_never_shown_as_such: unseen, stated_position_age: p(shown), taking_control_until_creatures_live: p(taking), leaving_until_keeper_live: p(leaving), frames, frames_without_a_row: missing, places_nobody_was: jumps.length, examples: jumps.slice(0, 5) }, null, 1));
} catch (e) { code = 1; rig.keep = true; console.log('STOPPED: ' + e.stack); }
const over = await rig.close(); if (over.length) { code = 1; console.log('left behind: ' + over.join(', ')); } if (rig.keep) console.log('left for reading: ' + rig.tmp);
process.exit(code);
