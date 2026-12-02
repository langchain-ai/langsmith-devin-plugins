import { dispatchHookCommand } from "@langchain/plugins-base/plugin";
import { HOOK_WARNING_PREFIX, PLUGIN_VERSION, USAGE, WORKER_ARG } from "../constants.js";
import { NOTE_HANDLERS, runTracerWorker } from "../tracer-hooks.js";

void dispatchHookCommand(process.argv.slice(2), {
  usage: USAGE,
  version: PLUGIN_VERSION,
  hooks: NOTE_HANDLERS,
  worker: { command: WORKER_ARG, run: () => runTracerWorker() },
  onHookError: (name, error) => {
    process.stderr.write(`${HOOK_WARNING_PREFIX}${name} hook failed: ${error}\n`);
    process.exit(0);
  },
  onUnknown: (argument) => {
    process.stderr.write(`${HOOK_WARNING_PREFIX}unknown hook event: ${argument ?? "(none)"}\n`);
  },
});
