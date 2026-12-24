#!/usr/bin/env node
// OFFLINE. THE x-m59-caller TAG (m59-caller.mjs): own name, a parent's M59_CALLER before it, and a
// claude-env marker for a process descended from a Claude Code shell (CLAUDECODE=1).
import { callerTag, callerHeaders, CALLER_HEADER } from './m59-caller.mjs';

let failed = 0;
const check = (ok, what) => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); };

check(callerTag('m59-almoner', {}) === 'm59-almoner', 'own name alone');
check(callerTag('m59-fleetscript', { M59_CALLER: 'dum' }) === 'dum>m59-fleetscript', 'parent before own name');
check(callerTag('m59-fs', { CLAUDECODE: '1' }) === 'm59-fs (claude-env)', 'claude-env marker');
check(callerTag('m59-fs', { CLAUDECODE: '0' }) === 'm59-fs', 'CLAUDECODE other than 1 is not the marker');
check(callerTag(null, {}, ['node', 'C:/x/tools/m59-patrol.mjs']) === 'm59-patrol', 'falls back to the script file name');
check(callerTag('x'.repeat(200), {}).length === 80, 'capped at 80 characters (the broker keeps 80)');
check(CALLER_HEADER === 'x-m59-caller' && callerHeaders('a', {})[CALLER_HEADER] === 'a', 'header object');

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
