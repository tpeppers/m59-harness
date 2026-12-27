// PLAN ROWS: LEADING BOTS. The Allies list, the order menu and typed orders of the debug client all end in
// these two rows; m59-ally-desk.mjs does the work. docs/m59-ally-client.md.
import { createAllyDesk, ORDER_WORDS } from '../m59-ally-desk.mjs';

const WHO = 'all (those in this room or already with you), fleet (every bot), a name, a group, or several with commas';
const LABEL = { follow: 'Follow me', assist: 'Fight beside me', attack: 'Attack one', attack_all: 'Attack all of a kind', take: 'Take one', take_all: 'Take all of a kind',
  go: 'Go to where I stand, or to a room', hold: 'Hold here', rest: 'Rest', heal: 'Heal me', cast: 'Cast a spell', stand_down: 'As you were' };
export function createAlliesProvider(options = {}) {
  let desk = null;
  const get = ctx => desk ??= createAllyDesk({ fleet: ctx.fleet, log: ctx.log, ...options });
  return {
    id: 'allies',
    async entries(ctx) {
      const p = get(ctx).see(ctx);
      ctx.desk.allies = get(ctx).view(p);
      const no = !p ? 'This account is not in the fleet.' : p.problem ?? p.denied;
      const row = { group: 'Allies', icon: '', disabled: !!no };
      const say = text => no ? `Not now: ${no}.` : text;
      return [
        { ...row, id: 'ally.order', title: 'Give an order', describe: say('Tell bots of your fleet what to do. In the game: Alt+right-click, or type order.'), args: [
          { id: 'who', title: 'Who', type: 'text', default: 'all', help: WHO },
          { id: 'order', title: 'Order', type: 'choice', default: 'follow', options: Object.entries(LABEL).map(([value, label]) => ({ value, label })) },
          { id: 'name', title: 'Creature or item', type: 'text', optional: true, help: 'Empty: your own target.' },
          { id: 'spell', title: 'Spell', type: 'text', optional: true },
          { id: 'room', title: 'Room number', type: 'text', optional: true, help: 'Only for Go. Empty: where you stand.' },
          { id: 'at', title: 'Cast at', type: 'text', optional: true, help: 'me, target, or a name' },
          // Filled in by the menu, for the thing that was clicked.
          { id: 'id', title: 'Object', type: 'text', optional: true }, { id: 'col', title: 'Column', type: 'text', optional: true }, { id: 'row', title: 'Row', type: 'text', optional: true } ] },
        { ...row, id: 'ally.line', title: 'Type an order', describe: say(`order <who> <${Object.keys(ORDER_WORDS).length} orders>. ${WHO}.`), args: [
          { id: 'line', title: 'Order', type: 'text', help: 'e.g. all attack all giant rats' }] },
      ];
    },
    async run(entry, args, ctx) {
      return get(ctx).order(ctx, entry === 'ally.line' ? { line: args.line } : args);
    },
  };
}
export const provider = createAlliesProvider();
