// WHO IS CALLING THE BROKER: the x-m59-caller header every harness client sends (2026-12-23).
//
// The broker's per-call log (m59-calllog.mjs) keeps the tag; nothing else reads it and it grants
// no authority -- it is a label for telling Claude-driven work from DUM from FleetScript from a
// daemon in substrate/history/<fleet>/calls/, which is training data for a model that plays.
//
// The tag is `<parent>><name>`: M59_CALLER from the environment when a parent set one (DUM, a
// supervisor, ops/call.mjs), then this script's own name. A process descended from a Claude Code
// shell (CLAUDECODE=1, which Claude Code sets for every command it runs) gets " (claude-env)":
// that marks descent, not authorship -- a daemon Claude started detached carries it too.
import { basename } from 'node:path';

export const CALLER_HEADER = 'x-m59-caller';

export function callerTag(name, env = process.env, argv = process.argv) {
  const own = String(name || basename(argv?.[1] || 'node').replace(/\.m?js$/, '')).trim();
  const tag = [env?.M59_CALLER, own].filter(Boolean).join('>');
  return (env?.CLAUDECODE === '1' ? `${tag} (claude-env)` : tag).slice(0, 80);
}

/** Spread into a fetch's headers: { 'content-type': ..., ...callerHeaders('m59-almoner') }. */
export const callerHeaders = (name, env, argv) => ({ [CALLER_HEADER]: callerTag(name, env, argv) });
