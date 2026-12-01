import { text } from "node:stream/consumers";
import { launchDetachedWorker } from "@langchain/plugins-base/plugin";
import { sendHookNote, startTracerWorker, tracerPaths } from "@langchain/plugins-base/tracer";
import { readSettings, writerOptions } from "./config.js";
import {
  HOOK_EVENTS,
  HOOK_WARNING_PREFIX,
  LS_INTEGRATION,
  PLUGIN_VERSION,
  WORKER_ARG,
} from "./constants.js";
import type { DevinHookInput, HookEvent, NoteDetails } from "./models.js";
import { createTranscriptBuilder } from "./tracer-builder.js";

function noteDetails(input: DevinHookInput): NoteDetails {
  return {
    time: Date.now(),
    promptId: input.prompt_id,
    prompt: input.prompt,
    toolName: input.tool_name,
    toolInput: input.tool_input,
    toolUseId: input.tool_use_id,
    toolResponse: input.tool_response,
    lastAssistantMessage: input.last_assistant_message,
  };
}

async function sendNote(event: HookEvent): Promise<void> {
  const input = JSON.parse(await text(process.stdin)) as DevinHookInput;
  const settings = readSettings(process.env);
  if (settings === undefined || !input.session_id) return;
  const paths = tracerPaths(settings.stateFolder);
  let launch: Promise<unknown> | undefined;
  sendHookNote(
    {
      integration: LS_INTEGRATION,
      event,
      sessionId: input.session_id,
      details: { ...noteDetails(input) },
      writer: writerOptions(settings),
    },
    {
      paths,
      version: PLUGIN_VERSION,
      startWorker: () => {
        launch = launchDetachedWorker([WORKER_ARG], { storageRoot: paths.folder }).catch(
          (error: unknown) => {
            process.stderr.write(`${HOOK_WARNING_PREFIX}could not start the worker: ${error}\n`);
          },
        );
      },
    },
  );
  await launch;
}

export const NOTE_HANDLERS = Object.fromEntries(
  HOOK_EVENTS.map((event) => [event, () => sendNote(event)]),
) as Record<HookEvent, () => Promise<void>>;

export async function runTracerWorker(): Promise<void> {
  const settings = readSettings(process.env);
  if (settings === undefined) return;
  await startTracerWorker({
    agentStateFolder: settings.stateFolder,
    integration: LS_INTEGRATION,
    version: PLUGIN_VERSION,
    credentials: writerOptions(settings),
    createBuilder: createTranscriptBuilder,
    readLegacySessions: () => [],
  });
}
