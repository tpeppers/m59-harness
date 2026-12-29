// PLAN ROWS: LEADING BOTS. The Allies list, the order menu and typed orders of the debug client all end in
// these two rows; m59-ally-desk.mjs does the work. docs/m59-ally-client.md.
import { createAllyDesk, ORDER_WORDS } from '../m59-ally-desk.mjs';

const WHO = 'all (those in this room or already with you), fleet (every bot), a name, a group, or several with commas';
const LABEL = { follow: 'Follow me', assist: 'Fight beside me', attack: 'Attack one', attack_all: 'Attack all of a kind', take: 'Take one', take_all: 'Take all of a kind',
  go: 'Go to where I stand, or to a room', hold: 'Hold here', rest: 'Rest', heal: 'Heal me', cast: 'Cast a spell', bring: 'Bring me an item', safety_on: 'Safety on', safety_off: 'Safety off: they can harm players', stand_down: 'As you were' };
// Protocol 5: what an older client's form never offers.
const LABEL5 = { ...LABEL, retreat: 'Retreat to safety', support: 'Help me: heal or buff', equip: 'Wear or wield', unequip: 'Take off', use: 'Use an item', eat: 'Eat', errand: 'Errand: shop, bank, restock',
  receive: 'Take what I offer in trade', give: 'Give me an item (a person)', formation: 'Formation', stance: 'Stance', say: 'Say something' };
const FORM5 = [
  { id: 'what', title: 'Which', type: 'choice', optional: true, help: 'For Help me, Wear and Errand.', options: [['heal', 'Heal me', 'support'], ['buff', 'Buff me', 'support'], ['best', 'Best weapon and armour', 'equip'],
    ['buy', 'Buy', 'errand'], ['sell', 'Sell', 'errand'], ['bank', 'Bank the money', 'errand'], ['restock', 'Restock', 'errand']].map(([value, label, order]) => ({ value, label, when: `order=${order}` })) },
  { id: 'shape', title: 'Shape', type: 'choice', optional: true, options: ['line', 'column', 'wedge'].map(value => ({ value, label: value, when: 'order=formation' })) },
  { id: 'stance', title: 'Stance', type: 'choice', optional: true, options: ['passive', 'defensive', 'aggressive'].map(value => ({ value, label: value, when: 'order=stance' })) },
  { id: 'text', title: 'Words', type: 'text', optional: true, help: 'Only for Say.' }, { id: 'to', title: 'Tell only', type: 'text', optional: true, help: 'A character. Empty: said aloud.' },
  { id: 'pick', title: 'Only one of them', type: 'choice', optional: true, options: [{ value: 'one', label: 'The nearest that can' }] }];
export function createAlliesProvider(options = {}) {
  let desk = null;
  const get = ctx => desk ??= createAllyDesk({ fleet: ctx.fleet, log: ctx.log, ...options });
  return {
    id: 'allies',
    async entries(ctx) {
      const p = get(ctx).see(ctx);
      ctx.desk.allies = get(ctx).view(p);
      const v4 = ctx.client.version >= 4, v5 = ctx.client.version >= 5;
      if (v4) { ctx.scriptRuns = get(ctx).scriptsFor(ctx); ctx.desk.sheet = p && p.pid === ctx.client.pid ? get(ctx).sheet(p, ctx) : {}; }
      const no = !p ? 'This account is not in the fleet.' : p.problem ?? p.denied;
      const row = { group: 'Allies', icon: '', disabled: !!no };
      const say = text => no ? `Not now: ${no}.` : text;
      return [
        { ...row, id: 'ally.order', title: 'Give an order', describe: say('Tell bots of your fleet what to do. In the game: Alt+right-click, or type order.'), args: [
          { id: 'who', title: 'Who', type: 'text', default: 'all', help: WHO },
          { id: 'order', title: 'Order', type: 'choice', default: 'follow', options: Object.entries(v5 ? LABEL5 : LABEL).map(([value, label]) => ({ value, label })) },
          { id: 'name', title: 'Creature or item', type: 'text', optional: true, help: 'Empty: your own target.' },
          { id: 'spell', title: 'Spell', type: 'text', optional: true },
          { id: 'room', title: 'Room number', type: 'text', optional: true, help: 'Only for Go. Empty: where you stand.' },
          { id: 'at', title: 'Cast at', type: 'text', optional: true, help: 'me, target, or a name' },
          // Filled in by the menu, for the thing that was clicked.
          { id: 'id', title: 'Object', type: 'text', optional: true }, { id: 'col', title: 'Column', type: 'text', optional: true }, { id: 'row', title: 'Row', type: 'text', optional: true },
          ...(v4 ? [{ id: 'amount', title: 'How many', type: 'text', optional: true, help: v5 ? 'Bring, give, buy, take. Empty: one.' : 'Only for Bring. Empty: one.' }] : []), ...(v5 ? FORM5 : []) ] },
        { ...row, id: 'ally.line', title: 'Type an order', describe: say(`order <who> <${Object.keys(ORDER_WORDS).length} orders>. ${WHO}.`), args: [
          { id: 'line', title: 'Order', type: 'text', help: 'e.g. all attack all giant rats' }] },
        ...(v4 && ctx.client.agent ? [
          { group: 'Allies', icon: '', id: 'me.share', title: 'What others see of me', describe: 'Off until you turn it on. Empty leaves a part as it is.', args:
            ['pack', 'vault', 'abilities', 'vitals'].map(part => ({ id: part, title: part, type: 'boolean', optional: true })) },
          { group: 'Allies', icon: '', id: 'me.accept', title: 'Take orders from others', describe: 'Off: no orders are shown to you.', args: [{ id: 'on', title: 'Show me orders', type: 'boolean', default: 'true' }] } ] : []),
      ];
    },
    /** Between two passes, while the client shows its list. True when a row differs from the one it was given. */
    live(ctx) {
      if (!desk || ctx.client.version < 4 || !ctx.client.visible) return false;
      const rows = desk.view(desk.see(ctx)), bars = v => JSON.stringify(v?.map?.(({ age_ms, ...r }) => r));
      if (bars(rows) === bars(ctx.desk.allies)) return false;
      ctx.desk.allies = rows; return true;
    },
    async run(entry, args, ctx) {
      if (entry === 'me.share') return get(ctx).setOwn(ctx, { share: Object.fromEntries(['pack', 'vault', 'abilities', 'vitals'].filter(k => args[k]).map(k => [k, args[k] === 'true'])) });
      if (entry === 'me.accept') return get(ctx).setOwn(ctx, { accepting: args.on === 'true' });
      return get(ctx).order(ctx, entry === 'ally.line' ? { line: args.line } : args);
    },
  };
}
export const provider = createAlliesProvider();
