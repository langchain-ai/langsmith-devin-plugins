import { dispatchHookCommand } from "@langchain/plugins-base/plugin";
import { HOOK_EVENTS, HOOK_WARNING_PREFIX, PLUGIN_VERSION, USAGE } from "../constants.js";
import type { HookEvent } from "../models.js";

const HOOKS = Object.fromEntries(HOOK_EVENTS.map((event) => [event, async () => {}])) as Record<
  HookEvent,
  () => Promise<void>
>;

void dispatchHookCommand(process.argv.slice(2), {
  usage: USAGE,
  version: PLUGIN_VERSION,
  hooks: HOOKS,
  onHookError: (name, error) => {
    process.stderr.write(`${HOOK_WARNING_PREFIX}${name} hook failed: ${error}\n`);
    process.exit(0);
  },
  onUnknown: (argument) => {
    process.stderr.write(`${HOOK_WARNING_PREFIX}unknown hook event: ${argument ?? "(none)"}\n`);
  },
});
