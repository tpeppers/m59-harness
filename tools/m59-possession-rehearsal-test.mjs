// TWO COMPUTERS, REHEARSED ON ONE, AND THE DEPLOYMENT IN ITS ORDER.
//
//   node tools/m59-possession-rehearsal-test.mjs            about seven minutes
//   node tools/m59-possession-rehearsal-test.mjs --long     with the five-minute cut: about fourteen
//   ... --only=<word>                                       the start, and the steps with this word in them
//
// Home: the old release first, then this one, installed under a running fleet: broker, keepers, plan desk,
// plan proxy, friend gate with its own proxy. Away: a client with its own folders, its own key and a clock
// 90 seconds wrong, on the far side of a line that is 40 to 120 ms slow each way, stops for two seconds once in a hundred
// messages, and is cut. Everything is 127.0.0.1 with invented names. It says how the programs behave on a
// bad line. It is NOT Tailscale, a Steam Deck, Proton or the real game server.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Rig, BadLine, ROOT, sleep, until, freePort, percentile, alive } from './m59-possession-rig.mjs';

const OLD = 'f748f2f7', ONLY = process.argv.find(a => a.startsWith('--only='))?.slice(7), LONG = process.argv.includes('--long');
const rig = new Rig({ keep: process.argv.includes('--keep'), log: m => console.log('       ' + m) }), measured = {};
const steps = [], step = (name, f) => steps.push([name, f]);
let atHome, away, gate, second, line, connector, key;

// ---------------------------------------------------------------- C&C's half: the order book's own address
const book = async (what, body) => { const r = await fetch(`http://127.0.0.1:${rig.port}/orders/v1/${what}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${readFileSync(rig.tokenFile, 'utf8').trim()}` }, body: JSON.stringify(body) }); return { ...await r.json(), status: r.status }; };
async function order(agent, action, target) {
  const v = await rig.read(agent), row = v.looks[agent], id = randomBytes(16).toString('hex'), at = Date.now();
  const r = await book('submit', { schema: 'm59-orders/1', order: { id, clicked_at: at, action, target, binding: { fleet: rig.fleet, broker_pid: v.health.pid, agent, character: rig.who[agent].character,
    player_id: row.you?.object_id ?? row.you?.id, room: row.room?.num ?? row.room, room_resource_id: row.room_wire?.room_resource_id, room_security_u32: row.room_wire?.room_security_u32 } } });
  return { id, at, ...r };
}
const accepted = r => { assert.equal(r.status, 200, JSON.stringify(r)); return r; };
const ends = (o, state, ms = 60_000) => until(async () => { const v = await book('state', { id: o.id }); return (v.done || v.state === state) && v; }, ms, `order ${state}`, 100).then(v => { assert.equal(v.state, state, JSON.stringify(v)); return v; });
const row = async a => (await rig.read(a)).looks[a];
const holder = async a => (await rig.read(a)).control[a].holder;
const watched = (a, ms = 60_000) => until(async () => { const r = await row(a); return rig.live(r) && r.observation.position.source === 'watcher' && r; }, ms, `${a} watched`);
const ready = a => until(async () => (await book('people', {})).people?.some(p => p.agent === a && p.display === 'ready'), 12_000, `${a} shows orders`);
const backHome = (a, ms = 100_000) => until(async () => { const v = await rig.read(a); return v.control[a].holder === 'keeper' && rig.live(v.looks[a]); }, ms, `${a} with its keeper`);
const bumps = (a, from) => rig.game.log.filter(e => e.agent === a && e.what === 'BUMP' && e.at >= from).length;
// A person walks to and fro while C&C looks. How old is the place it shows? (Both ends on this computer's clock.)
async function follows(p, agent, seconds = 12) {
  const s = rig.sample(agent), from = Date.now(), me = () => rig.game.people[agent], x = me().x, y = me().y;
  for (let i = 0; Date.now() - from < seconds * 1000; i++) { p.say({ cmd: 'walk', x: x + (i % 2 ? 0 : 384), y }); await sleep(3000); }
  p.say({ cmd: 'walk', x, y }); const frames = await s.stop(), moves = rig.game.events('move', agent).filter(e => e.at >= from), ages = [], gaps = [];
  let last = null;
  for (const m of moves.slice(0, -1)) { const f = frames.find(f => f.t + f.took >= m.at && f.row.you && Math.abs(f.row.you.x - m.x) <= 1 && Math.abs(f.row.you.y - m.y) <= 1); if (f) ages.push(f.t + f.took - m.at); }
  for (const f of frames) { const k = `${f.row.you?.x},${f.row.you?.y}`; if (k !== last?.k) { if (last) gaps.push(f.t - last.t); last = { k, t: f.t }; } }
  assert.deepEqual(frames.filter(f => f.row.error).map(f => f.row.error), [], 'a row in every frame');
  assert.ok(ages.length >= moves.length * 0.6, `${ages.length} of ${moves.length} moves seen`);
  return { moves: moves.length, seen: ages.length, age_p50: percentile(ages, .5), age_p95: percentile(ages, .95), update_p50: percentile(gaps, .5), update_p90: percentile(gaps, .9) };
}
// A click is refused while the person's own file is over 3 s old (section 4.5), which one held message on the
// lease road can cause. Then C&C says "not in the game yet" and one clicks again: this does, and counts it.
let refused = 0;
const again = async (f, ms = 5000) => { const end = Date.now() + ms; for (;;) { const o = await f(); if (o.status === 200) return o; assert.equal(o.code, 'no-client', JSON.stringify(o)); refused++; assert.ok(Date.now() < end, `still refused after ${ms} ms: ${JSON.stringify(o)}`); await sleep(500); } };
async function toScreen(p, agent, n = 15, click = async f => accepted(await f())) {
  const t = [];
  for (let i = 0; i < n; i++) { const col = 14 + i, o = await click(() => order(agent, 'move', { col, row: 20 + (i % 2) * 14 }));
    await until(() => p.events.some(e => e.what === 'mark' && e.t >= o.at && e.ground?.col === col), 15_000, 'the mark on their screen', 10); t.push(p.events.find(e => e.what === 'mark' && e.t >= o.at && e.ground?.col === col).t - o.at); await sleep(300); }
  await book('cancel', { agent }); return { p50: percentile(t, .5), p95: percentile(t, .95), max: Math.max(...t) };
}

// ---------------------------------------------------------------- the deployment, in the contract's order (section 9.3)
step('the old release runs, and somebody is playing at home', async () => {
  const old = rig.file('old'); mkdirSync(old);
  const tar = spawnSync('git', ['-c', 'safe.directory=*', '-C', ROOT, 'archive', '--format=tar', '-o', join(old, 'a.tar'), OLD, 'tools'], { windowsHide: true, encoding: 'utf8' }); assert.equal(tar.status, 0, tar.stderr);
  const un = spawnSync('tar', ['-xf', 'a.tar'], { cwd: old, windowsHide: true, encoding: 'utf8' }); assert.equal(un.status, 0, un.stderr); rig.old = join(old, 'tools');
  await rig.start({ tools: rig.old });
  await until(async () => { const v = await rig.read(...rig.agents).catch(() => null); return v && rig.agents.every(a => v.looks[a]?.you && v.looks[a].objects?.length); }, 120_000, 'the keepers');
  atHome = await rig.person('t1');
  // The old release throws a person out when it is handed the fleet before their watching keeper runs
  // (fixed in this one, below), so wait for it, as the deployment must.
  await until(async () => (await fetch(`http://127.0.0.1:${rig.port}/health`).then(r => r.json())) && /\[keeper\] t1 ready[^]*\[pilot\] t1 claimed[^]*\[keeper\] t1 ready/.test(readFileSync(rig.file('broker.log'), 'utf8')), 100_000, 'the watching keeper');
  await sleep(3000); assert.equal((await rig.health()).person_orders, undefined);
});
step('step 2: broker handover to the new release with no flags: nobody is thrown out, nothing changes; back; and again', async () => {
  const from = Date.now(), s = rig.sample('t2'), logins = rig.game.events('login').length;
  rig.install(join(ROOT, 'tools')); let h = await rig.handover(); assert.equal(h.ok, true, JSON.stringify(h)); assert.ok(!(await rig.health()).person_orders, 'orders are off'); assert.equal((await row('t2')).observation, undefined, 'no new field while the flag is off');
  rig.install(rig.old); h = await rig.handover(); assert.equal(h.ok, true, 'back to the old release: ' + JSON.stringify(h)); assert.equal((await rig.health()).person_orders, undefined);
  rig.install(join(ROOT, 'tools')); h = await rig.handover(); assert.equal(h.ok, true, JSON.stringify(h));
  const f = await s.stop(); assert.deepEqual(f.filter(x => x.row.error).map(x => x.row.error), []);
  assert.equal(rig.game.events('login').length, logins, 'no new login'); assert.equal(bumps('t1', from), 0); assert.equal(atHome.child.exitCode, null, 'the person plays on');
});
step('step 3: the proxy restarts with nobody on it, on the same ports; back; and again', async () => {
  await atHome.leave(); await until(async () => (await holder('t1')) === 'keeper' && rig.game.people.t1.session, 100_000, 'the keeper in the game');
  await sleep(2000);                                         // a keeper that is still loading must not find half of another version
  const { listen, gate, attach } = rig.proxy, ports = { listen, gate, attach };
  for (const tools of [join(ROOT, 'tools'), rig.old, join(ROOT, 'tools')]) {
    const st = await fetch(`http://127.0.0.1:${gate}/status`).then(r => r.json()); assert.equal((st.sessions ?? []).length, 0, 'empty first');
    rig.proxy.child.kill(); await rig.proxy.child.done; rig.install(tools); rig.proxy = await rig.startProxy('proxy', ports);
  }
  for (const a of ['t1', 't2', 't3']) assert.equal(await holder(a), 'keeper');
});
step('step 4: observation on trial for one character, then on for all; the flag file takes it back', async () => {
  rig.flags({ observation: 'trial', agents: ['t1'], self_forward: true, orders: false }); await until(async () => (await row('t1')).observation, 8000, 'the trial');
  assert.equal((await row('t2')).observation, undefined, 'only the named one');
  atHome = await rig.person('t1'); await watched('t1'); measured.at_home_taking_control_ms = Date.now() - atHome.enteredAt;
  rig.flags({ observation: 'off', agents: [], self_forward: false, orders: false }); await until(async () => !(await row('t1')).observation, 8000, 'taken back'); assert.equal(atHome.child.exitCode, null);
  rig.flags({ observation: 'on', agents: [], self_forward: true, orders: false }); await watched('t1'); measured.at_home = await follows(atHome, 't1');
});
step('steps 5 and 6: the new client before orders are on, orders for one, then for all; off again takes the order off the screen', async () => {
  assert.ok((await order('t1', 'move', { col: 30, row: 30 }).catch(e => ({ status: 0, e }))).status !== 200, 'off');
  // `agents` is read with "trial" only: "on" is everybody, whatever it says there.
  rig.flags({ observation: 'trial', agents: ['t2'], self_forward: true, orders: true }); await until(async () => (await rig.health()).person_orders, 8000, 'orders');
  const not = await order('t1', 'move', { col: 30, row: 30 }); assert.equal(not.status, 409, 'not this one yet: ' + JSON.stringify(not));
  rig.flags({ observation: 'trial', agents: ['t1'], self_forward: true, orders: true }); await ready('t1'); atHome.say({ cmd: 'obey', how: 'decline' }); await ends(accepted(await order('t1', 'move', { col: 30, row: 30 })), 'declined');
  rig.flags({ observation: 'on', agents: [], self_forward: true, orders: true }); await ready('t1'); atHome.say({ cmd: 'obey', how: 'accept' });
  const o = accepted(await order('t1', 'move', { col: 30, row: 30 })); await ends(o, 'accepted');
  rig.flags({ observation: 'on', agents: [], self_forward: true, orders: false }); await until(() => !atHome.state.orders.some(x => x.state === 'accepted'), 8000, 'off the screen'); assert.equal(atHome.child.exitCode, null);
  rig.flags({ observation: 'on', agents: [], self_forward: true, orders: true }); await ready('t1'); atHome.say({ cmd: 'obey', how: 'follow' }); await ends(accepted(await order('t1', 'move', { col: 30, row: 30 })), 'completed');
  measured.at_home_click_to_screen = await toScreen(atHome, 't1');
  await atHome.leave(); const left = Date.now(); await backHome('t1'); measured.at_home_keeper_back_ms = Date.now() - left;
});
step('a handover in the seconds before the watching keeper is up does not log in over the person', async () => {
  const from = Date.now(), p = await rig.person('t2'), n = bumps('t2', from); assert.equal(n, 1, 'only the person, over the keeper');
  const h = await rig.handover(); assert.equal(h.ok, true, JSON.stringify(h)); await sleep(3000);
  assert.equal(bumps('t2', from), 1, 'nobody logged in over them'); assert.equal(p.child.exitCode, null); await watched('t2'); await p.leave(); await backHome('t2');
});
const homeEnv = () => ({ M59_PRIVATE: rig.file('private'), M59_STATE_FILE: rig.roster, M59_CONTROL_URL: `http://127.0.0.1:${rig.port}/` }), awayEnv = { M59_GATE_HOME: rig.file('away-key'), M59_CLIENT_CONTEXT_DIR: rig.file('away-context') };
const cli = async (args, env) => { const k = rig.run(rig.tool('m59-gate.mjs', ...args), { name: `gate-${args[0]}-${randomBytes(3).toString('hex')}`, env }); await k.done; return { code: k.exitCode, text: k.text() }; };
const lend = async () => { const r = await cli(['authorize', 'robin', key, '--role', 'friend', '--agents', 't3'], homeEnv()); assert.equal(r.code, 0, r.text); };
const openGate = async () => { const port = gate?.at ?? await freePort(); gate = rig.run(rig.tool('m59-gate.mjs', 'serve', '--listen', `127.0.0.1:${port}`, '--proxy', second.listen, '--proxy-gate', second.gate, '--proxy-attach', second.attach, '--context', rig.ctx), { name: `gate-serve-${randomBytes(3).toString('hex')}`, env: homeEnv() }); gate.at = port;
  await until(() => /logins go through the second proxy/.test(gate.text()), 20_000, 'the gate'); };
const plug = async clock => { if (connector) { connector.kill(); await connector.done; } const near = await freePort(); connector = rig.run(rig.tool('m59-gate.mjs', 'play', `127.0.0.1:${line.port}`, '--port', near, '--context', awayEnv.M59_CLIENT_CONTEXT_DIR), { name: `connector-${randomBytes(3).toString('hex')}`, env: awayEnv, clock }); connector.near = near;
  await until(() => /point the client at/.test(connector.text()), 30_000, 'the connector'); };
const friend = clock => rig.person('t3', { port: connector.near, ctx: awayEnv.M59_CLIENT_CONTEXT_DIR, account: 't3', claim: false, clock, name: `t3-away${clock}` });
step('step 7: the second proxy, the gate and a lent character; stopping the gate takes it all back', async () => {
  for (const d of ['private/credentials', 'away-context/native', 'away-context/guide/in', 'away-context/guide/out', 'away-key']) mkdirSync(rig.file(d), { recursive: true });
  key = (await cli(['keygen'], awayEnv)).text.match(/ed25519:\S+/)[0]; await lend(); second = await rig.startProxy('friend-proxy'); await openGate();
  line = await new BadLine({ to: gate.at, delay: [40, 120], stall: 0 }).listen(); rig.lines.push(line);
  await plug(90_000); away = await friend(90_000); await watched('t3'); measured.away_taking_control_ms = Date.now() - away.enteredAt;
  gate.kill(); await gate.done; await away.child.done; await backHome('t3');
  assert.equal(await holder('t1'), 'keeper'); await openGate(); away = null;
});
// ---------------------------------------------------------------- playing from away
step('away: checkout, seen live, orders both ways, with a clock 90 seconds fast and then slow', async () => {
  for (const clock of [90_000, -90_000]) {
    if (away) { await away.leave(); await backHome('t3'); }
    await plug(clock); away = await friend(clock); await watched('t3'); await sleep(1500);
    away.say({ cmd: 'obey', how: 'follow' }); await ends(accepted(await order('t3', 'move', { col: 30, row: 32 })), 'completed');
    away.say({ cmd: 'obey', how: 'decline' }); await sleep(1100); await ends(accepted(await order('t3', 'move', { col: 20, row: 22 })), 'declined');
  }
  const b = { ...line.bytes }, c = { ...line.chunks }, t = Date.now(); measured.away = await follows(away, 't3', 20); const s = (Date.now() - t) / 1000;
  measured.gate_line_per_second = { up_bytes: Math.round((line.bytes.up - b.up) / s), down_bytes: Math.round((line.bytes.down - b.down) / s), up_messages: +((line.chunks.up - c.up) / s).toFixed(1), down_messages: +((line.chunks.down - c.down) / s).toFixed(1) };
  measured.away_click_to_screen = await toScreen(away, 't3');
  line.stall = 0.01; measured.away_click_to_screen_with_stalls = await toScreen(away, 't3', 30); line.stall = 0;
  assert.ok(measured.away_click_to_screen.p95 <= 1500, JSON.stringify(measured.away_click_to_screen));
});
step('away: the line stops for 5 seconds; the order is still there and goes on', async () => {
  away.say({ cmd: 'obey', how: 'accept' }); const from = Date.now(), o = accepted(await order('t3', 'move', { col: 36, row: 32 })); await ends(o, 'accepted'); line.cut(5000); await sleep(7000);
  assert.equal(away.child.exitCode, null); away.say({ cmd: 'obey', how: 'follow' }); await ends(o, 'completed'); assert.equal(bumps('t3', from), 0);
});
for (const [name, ms, on] of [['30 seconds', 30_000, true], ['5 minutes', 300_000, LONG]]) if (on) step(`away: the line stops for ${name}; the bot has the character in the meantime or the person still does, never both; the person can come back`, async () => {
  away.say({ cmd: 'obey', how: 'accept' }); const o = accepted(await order('t3', 'move', { col: 22, row: 32 })); await ends(o, 'accepted'); const t = Date.now(), s = rig.sample('t3', 250); line.cut(ms);
  await sleep(ms + 11_000);                                  // the whole cut: the bot must keep the character for all of it
  const survived = away.child.exitCode === null, f = await s.stop(); assert.deepEqual(f.filter(x => x.row.error).map(x => x.row.error), [], 'a row in every frame');
  measured[`cut_${ms / 1000}_s`] = { person_still_in: survived, keeper_had_it_after_ms: (f.find(x => x.t > t && x.holder === 'keeper')?.t ?? NaN) - t || null };
  // Fifteen seconds of silence ends an order (section 4.5), also when the person is still there afterwards.
  const v = await book('state', { id: o.id }); assert.deepEqual([v.done, v.code], [true, v.state === 'expired' ? 'time' : 'client-gone'], JSON.stringify(v));
  if (survived) { away.say({ cmd: 'obey', how: 'follow' }); await watched('t3'); await ready('t3'); await ends(accepted(await order('t3', 'move', { col: 26, row: 32 })), 'completed'); }
  else { assert.ok(f.filter(x => x.t > t + 70_000 && x.holder !== 'keeper').length === 0, 'the bot kept it'); await backHome('t3'); await plug(-90_000); away = await friend(-90_000); await watched('t3'); }
});
step('away: the broker crashes and starts again; the friend plays on and never becomes the operator', async () => {
  const speech = async () => { const r = (await rig.mcp('pilot', { action: 'status' }).catch(() => null))?.piloted?.find(p => p.agent === 't3'); return r && r.operator_speech; }, from = Date.now();
  assert.equal(await speech(), false); const old = (await rig.health()).pid; process.kill(old, 'SIGKILL'); await until(() => !alive(old), 5000, 'the broker killed');
  await rig.startBroker(); await until(async () => await speech() !== undefined, 60_000, 'the friend held again');
  // It answers before it has found all its characters again.
  await until(() => rig.read(...rig.agents).then(v => rig.agents.every(a => v.looks[a]?.you), () => false), 60_000, 'all of them known again');
  const heard = new Set(), look = async ms => { for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) heard.add(await speech()); };
  await watched('t3'); await look(12_000);
  const pid = (await rig.mcp('pilot', { action: 'status' })).attached.find(a => a.agent === 't3').attached.pid; process.kill(pid);
  await look(4000); await watched('t3', 150_000); await look(2000); heard.delete(undefined);
  assert.deepEqual([...heard], [false], 'at no moment'); assert.equal(away.child.exitCode, null); assert.equal(bumps('t3', from), 0);
  await until(async () => (await rig.health()).person_orders, 8000, 'orders'); await ready('t3');
  away.say({ cmd: 'obey', how: 'follow' }); await ends(accepted(await order('t3', 'move', { col: 30, row: 32 })), 'completed');
});
step('away: the bot is back when they leave, and "revoke" ends it within five seconds', async () => {
  await away.leave(); let t = Date.now(); await backHome('t3'); measured.away_keeper_back_ms = Date.now() - t;
  away = await friend(-90_000); await watched('t3'); t = Date.now(); const r = await cli(['revoke', 'robin'], homeEnv()); assert.equal(r.code, 0, r.text); await until(() => away.child.exitCode !== null, 8000, 'out'); measured.revoked_after_ms = Date.now() - t;
  await backHome('t3'); await lend();
});
// ---------------------------------------------------------------- the older road: a lease, a direct login, the operator gateway
step('the lease road: through the operator gateway, own position and orders, a cut line, and hand-back', async () => {
  const from = Date.now(), dir = awayEnv.M59_CLIENT_CONTEXT_DIR, url = f => JSON.stringify(pathToFileURL(join(rig.tree, 'tools', f)).href);
  const js = (code, o) => rig.run(['--input-type=module', '-e', code], o);
  js(`const {runGateway}=await import(${url('m59-operator-gateway.mjs')});await runGateway({file:'rehearsal',listen:['127.0.0.2'],ports:[${rig.port}],operators:[{name:'test',addresses:['127.0.0.1','127.0.0.2']}]});`, { name: 'operator-gateway', env: { M59_OPERATOR_GATEWAY_CONTROL_PORT: await freePort() } });
  const web = await new BadLine({ to: rig.port, toHost: '127.0.0.2', delay: [40, 120], stall: 0.01 }).listen(), game = await new BadLine({ to: rig.game.port, delay: [40, 120], stall: 0 }).listen(); rig.lines.push(web, game);
  await until(() => fetch(`http://127.0.0.1:${web.port}/health`).then(r => r.ok, () => false), 15_000, 'the gateway');
  const p = await rig.person('t3', { port: game.port, ctx: dir, claim: false, clock: 90_000, name: 't3-lease', enter: false });
  const hold = js(`const {createHold,carryOrders,rpc,health}=await import(${url('m59-remote-pilot.mjs')});const b='http://127.0.0.1:${web.port}',alive=p=>{try{process.kill(p,0);return true}catch{return false}},log=(...m)=>console.log(...m);
const held=createHold({agent:'t3',account:'${rig.who.t3.account}',holder:'away test',leaseMs:15000,waitMs:60000,beat:5000},{rpc:(n,a,ms)=>rpc(b,n,a,ms),health:()=>health(b),findClient:async()=>({pid:${p.pid}}),pidAlive:alive,sleep:ms=>new Promise(r=>setTimeout(r,ms)),log});
carryOrders({broker:b,agent:'t3',account:'${rig.who.t3.account}',dir:${JSON.stringify(dir)},held});const {code}=await held.run();process.exit(code);`, { name: 'lease-holder', clock: 90_000 });
  await until(async () => (await holder('t3')) === 'person', 20_000, 'the lease'); await p.enter();
  await until(async () => { const r = await row('t3'); return r.you && r.observation?.position.source === 'client'; }, 40_000, 'their own position'); assert.equal(rig.live(await row('t3')), false, 'the creatures are not known on this road');
  p.say({ cmd: 'obey', how: 'follow' }); let o; await until(async () => (o = await order('t3', 'move', { col: 30, row: 32 })).status === 200, 20_000, `taken: ${JSON.stringify(o)}`, 1100); await ends(o, 'completed');
  assert.notEqual((await order('t3', 'attack', { object_id: rig.game.rooms.get(rig.game.people.t3.room).creatures[0].id, name: 'giant rat' })).status, 200, 'attack is not offered here');
  const b = { ...web.bytes }, c = { ...web.chunks }, t = Date.now(); measured.lease_road_click_to_screen = await toScreen(p, 't3', 15, again); assert.ok(refused <= 5, `${refused} clicks refused`); measured.lease_road_clicks_refused = refused; const s = (Date.now() - t) / 1000;
  measured.lease_line_per_second = { up_bytes: Math.round((web.bytes.up - b.up) / s), down_bytes: Math.round((web.bytes.down - b.down) / s), up_messages: +((web.chunks.up - c.up) / s).toFixed(1) };
  web.cut(5000); await sleep(7000); assert.equal(await holder('t3'), 'person'); refused = 0; const back = Date.now(), o2 = await again(() => order('t3', 'move', { col: 26, row: 32 })); measured.lease_road_cut_5_s = { refused, taken_after_ms: 2000 + Date.now() - back }; await ends(o2, 'completed');
  const left = Date.now(); await p.leave(); await until(() => hold.exitCode !== null, 40_000, 'the lease given back'); await backHome('t3'); measured.lease_keeper_back_ms = Date.now() - left;
});

let failed = 0, ran = 0;
for (const [name, f] of steps.filter(([n], i) => !i || !ONLY || n.includes(ONLY))) {
  ran++; const t = Date.now();
  try { await f(); console.log(`  ok   ${name}  (${((Date.now() - t) / 1000).toFixed(1)} s)`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${String(e.stack ?? e).split('\n').slice(0, 9).join('\n       ')}`); break; }       // each step stands on the one before
}
const bad = rig.game?.log.filter(e => e.what === 'bad-security') ?? []; if (bad.length) { failed++; console.log('  FAIL the server hung up on a bad security value'); }
console.log('\nmeasured ' + JSON.stringify(measured, null, 1));
if (failed) rig.keep = true; const left = await rig.close(); if (left.length) { failed++; console.log('  FAIL left behind: ' + left.join(', ')); } if (rig.keep) console.log('left for reading: ' + rig.tmp);
console.log(`\n${ran - Math.min(failed, ran)} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
