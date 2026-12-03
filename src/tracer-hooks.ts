import { join } from "node:path";
import { text } from "node:stream/consumers";
import { createRepositoryAttributor } from "@langchain/plugins-base/git";
import { launchDetachedWorker } from "@langchain/plugins-base/plugin";
import {
  sendHookNote,
  startTracerWorker,
  tracerPaths,
  type TranscriptBuilder,
} from "@langchain/plugins-base/tracer";
import { readSettings, writerOptions } from "./config.js";
import {
  DEVIN_API_FALLBACK_WARNING,
  GITHUB_LOGIN_MARKER,
  HOOK_EVENTS,
  HOOK_WARNING_PREFIX,
  LS_INTEGRATION,
  PLUGIN_VERSION,
  WORKER_ARG,
} from "./constants.js";
import { devinRejectsKey } from "./devin-events-api.js";
import { startEventsPoller } from "./events-poller.js";
import type {
  BuilderState,
  DevinApi,
  DevinHookInput,
  HookEvent,
  NoteDetails,
  SendNote,
  Settings,
} from "./models.js";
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
    cwd: input.cwd,
  };
}

export function noteEvent(event: HookEvent, settings: Settings): string {
  return event === "SessionEnd" && settings.devin !== undefined ? "Stop" : event;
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
      event: noteEvent(event, settings),
      sessionId: input.session_id,
      details: noteDetails(input),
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

function sendWorkerNote(settings: Settings): SendNote {
  const paths = tracerPaths(settings.stateFolder);
  return (sessionId, event, details) =>
    sendHookNote(
      { integration: LS_INTEGRATION, event, sessionId, details, writer: writerOptions(settings) },
      { paths, version: PLUGIN_VERSION, startWorker: () => undefined },
    );
}

export async function workingDevinApi(
  settings: Settings,
  log: (line: string) => void,
): Promise<DevinApi | undefined> {
  if (settings.devin === undefined) return undefined;
  if (!(await devinRejectsKey(settings.devin))) return settings.devin;
  log(DEVIN_API_FALLBACK_WARNING);
  return undefined;
}

export async function runTracerWorker(): Promise<void> {
  const settings = readSettings(process.env);
  if (settings === undefined) return;
  const builders = new Map<string, TranscriptBuilder>();
  const states = () =>
    new Map([...builders].map(([id, builder]) => [id, builder.state() as BuilderState]));
  const newAttributor = () =>
    createRepositoryAttributor({
      githubLoginMarkerPath: join(settings.stateFolder, GITHUB_LOGIN_MARKER),
    });
  const log = (line: string) => process.stderr.write(`${HOOK_WARNING_PREFIX}${line}\n`);
  const devin = await workingDevinApi(settings, log);
  const stopPoller =
    devin === undefined
      ? undefined
      : startEventsPoller(devin, states, sendWorkerNote(settings), log);
  await startTracerWorker({
    agentStateFolder: settings.stateFolder,
    integration: LS_INTEGRATION,
    version: PLUGIN_VERSION,
    credentials: writerOptions(settings),
    createBuilder: (context) => {
      const builder = createTranscriptBuilder(context, devin !== undefined, newAttributor);
      builders.set(context.sessionId, builder);
      return builder;
    },
    readLegacySessions: () => [],
  });
  stopPoller?.();
}
