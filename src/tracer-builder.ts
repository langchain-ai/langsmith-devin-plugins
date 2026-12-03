import type {
  BuilderContext,
  HookNote,
  TracingMode,
  TranscriptBuilder,
} from "@langchain/plugins-base/tracer";
import type { RepositoryAttributor } from "@langchain/plugins-base/git";
import type { CodingAgentMetadataOptions } from "@langchain/plugins-base/metadata";
import {
  ACTIONS_END,
  APP_EVENT,
  CHAT_MESSAGE_PATTERN,
  DEVIN_MODE_KEY,
  EVENT_NOTE,
  EVENTS_GIVE_UP_MS,
  EVENTS_SETTLE_MS,
  EVENTS_SYNCED_NOTE,
  EXIT_CODE_PATTERN,
  FILE_EVENTS,
  LS_INTEGRATION,
  MODEL_RUN_NAME,
  MODEL_STEP_END,
  MODEL_STEP_START,
  PLUGIN_VERSION,
  PROMPT_EVENTS,
  REPLY_TOOL_NAME,
  SESSION_ACU_KEY,
  SESSION_NOTE,
  STATUS_EVENT,
  STEP_ACU_KEY,
  SYNC_HOOKS,
  TOOL_END_EVENTS,
  TOOL_START_EVENTS,
  TURN_ACU_KEY,
  TURN_END_STATUSES,
  TURN_RUN_NAME,
} from "./constants.js";
import type {
  BuilderState,
  ChildRunType,
  DevinEvent,
  DevinSession,
  NoteDetails,
  OpenRun,
  OpenTurn,
  RunPlace,
  ToolOrigin,
  ToolResponse,
} from "./models.js";
import { withoutDevinGitProxy } from "./devin-git-proxy.js";
import { dottedOrderSegment, stableRunId } from "./utils/ids.js";
import { lastFolderCdInto } from "./utils/paths.js";

function restoredState(saved: unknown): BuilderState {
  const state = saved as Partial<BuilderState> | undefined;
  return {
    turnCount: state?.turnCount ?? 0,
    turns: state?.turns ?? {},
    ...(state?.events === undefined ? {} : { events: state.events }),
  };
}

function promptText(prompt: string | undefined): string | undefined {
  const trimmed = prompt?.trim();
  if (!trimmed) return undefined;
  return CHAT_MESSAGE_PATTERN.exec(trimmed)?.[1]?.trim() ?? trimmed;
}

function toolError(response: unknown): string | undefined {
  const { success, error, output } = (response ?? {}) as ToolResponse;
  if (error !== null && error !== undefined) return String(error);
  if (success === false) return "tool call failed";
  const exitCode = typeof output === "string" ? EXIT_CODE_PATTERN.exec(output)?.[1] : undefined;
  return exitCode === undefined || exitCode === "0" ? undefined : `exit code ${exitCode}`;
}

function toolOutput(response: unknown): unknown {
  const output = (response as ToolResponse | undefined)?.output;
  return typeof output === "string" ? output : response;
}

function eventToolInput(event: DevinEvent): unknown {
  if (event.command !== undefined) return { command: event.command };
  if (event.script !== undefined) return { script: event.script };
  return { server: event.server, tool: event.tool_name, input: event.tool_input };
}

function eventToolName(event: DevinEvent, fallback: string): string {
  return event.type === "mcp_tool_call_started" ? (event.tool_name ?? fallback) : fallback;
}

function fileInput(event: DevinEvent): unknown {
  return (
    event.file_updates?.map((update) => ({
      file: update.file_path,
      action: update.action_type,
      ...(update.lines_added === undefined
        ? {}
        : { linesAdded: update.lines_added, linesRemoved: update.lines_removed }),
    })) ?? event.search_commands
  );
}

function hookOrigin(details: NoteDetails): ToolOrigin {
  const filePath = (details.toolInput as { file_path?: unknown } | undefined)?.file_path;
  return typeof filePath === "string"
    ? { path: filePath, namedAPath: true, ...(details.cwd ? { cwd: details.cwd } : {}) }
    : { namedAPath: false, ...(details.cwd ? { path: details.cwd, cwd: details.cwd } : {}) };
}

function eventOrigin(event: DevinEvent): ToolOrigin {
  const filePath = event.file_updates?.find((update) => update.file_path)?.file_path;
  if (filePath !== undefined) return { path: filePath, namedAPath: true };
  if (event.starting_dir === undefined) return { namedAPath: false };
  const folder = event.command && lastFolderCdInto(event.command, event.starting_dir);
  return { path: folder || event.starting_dir, namedAPath: false };
}

function endsWork(event: DevinEvent): boolean {
  return (
    TOOL_END_EVENTS.has(event.type) ||
    (event.type === "simple_activity_update" && event.enum !== MODEL_STEP_START)
  );
}

function stepCosts(event: DevinEvent): Record<string, unknown> | undefined {
  return event.acu_consumption === undefined
    ? undefined
    : { [STEP_ACU_KEY]: event.acu_consumption };
}

function turnCosts(turn: OpenTurn, session: DevinSession | undefined): Record<string, unknown> {
  return {
    ...(turn.acu === undefined ? {} : { [TURN_ACU_KEY]: turn.acu }),
    ...(session?.acus_consumed === undefined ? {} : { [SESSION_ACU_KEY]: session.acus_consumed }),
    ...(session?.devin_mode === undefined ? {} : { [DEVIN_MODE_KEY]: session.devin_mode }),
  };
}

function replyText(toolInput: unknown): string | undefined {
  const message = (toolInput as { message?: unknown } | undefined)?.message;
  return typeof message === "string" && message.trim() ? message : undefined;
}

export function createTranscriptBuilder(
  context: BuilderContext,
  eventsFeed = false,
  newAttributor?: () => RepositoryAttributor,
): TranscriptBuilder {
  const { sessionId, savedState, sink } = context;
  const state = restoredState(savedState);
  let mode: TracingMode = context.tracingMode ?? "full";

  function metadata(turn: OpenTurn, run: OpenRun): CodingAgentMetadataOptions {
    return {
      integration: LS_INTEGRATION,
      integrationVersion: PLUGIN_VERSION,
      threadId: sessionId,
      turnNumber: turn.turnNumber,
      agentType: "root",
      runType: run.runType === "chain" ? "root" : run.runType,
      ...(run.toolName === undefined ? {} : { toolName: run.toolName }),
      ...(run.repository === undefined ? {} : { base: withoutDevinGitProxy(run.repository) }),
      ...(run.costs === undefined ? {} : { runSpecific: run.costs }),
    };
  }

  function identity(run: OpenRun, turn: OpenTurn) {
    return {
      id: run.id,
      name: run.name,
      run_type: run.runType,
      trace_id: run.traceId,
      dotted_order: run.dottedOrder,
      ...(run.parentId === undefined ? {} : { parent_run_id: run.parentId }),
      metadata: metadata(turn, run),
      tracingMode: mode,
    };
  }

  function closeRun(run: OpenRun, turn: OpenTurn, end: string, content: object = {}) {
    sink.patch({ ...identity(run, turn), end_time: end > run.start ? end : run.start, ...content });
  }

  function openTurn(key: string, time: string, prompt: string | undefined): OpenTurn {
    const turnNumber = ++state.turnCount;
    const id = stableRunId(time, sessionId, key, turnNumber);
    const run: OpenRun = {
      id,
      traceId: id,
      dottedOrder: dottedOrderSegment(time, id),
      name: TURN_RUN_NAME,
      runType: "chain",
      start: time,
    };
    const turn: OpenTurn = { run, turnNumber, tools: {}, replies: [] };
    state.turns[key] = turn;
    const messages = prompt === undefined ? [] : [{ role: "user", content: prompt }];
    sink.post({ ...identity(run, turn), start_time: time, inputs: { messages } });
    return turn;
  }

  function openChild(
    turn: OpenTurn,
    key: string,
    time: string,
    name: string,
    runType: ChildRunType,
    inputs: object,
    origin?: ToolOrigin,
    costs?: Record<string, unknown>,
  ) {
    const id = stableRunId(time, sessionId, key);
    const parent: RunPlace = turn.run;
    const run: OpenRun = {
      id,
      traceId: parent.traceId,
      dottedOrder: `${parent.dottedOrder}.${dottedOrderSegment(time, id)}`,
      parentId: parent.id,
      name,
      runType,
      start: time,
      ...(runType === "tool" ? { toolName: name } : {}),
      ...(costs === undefined ? {} : { costs }),
    };
    if (newAttributor !== undefined && origin !== undefined) {
      (turn.origins ??= []).push(origin);
      run.repository = newAttributor().toolMetadata(undefined, origin);
    }
    if (runType === "tool") turn.tools[key] = run;
    sink.post({ ...identity(run, turn), start_time: time, inputs });
    return run;
  }

  function openTool(turn: OpenTurn, toolUseId: string, time: string, details: NoteDetails) {
    const toolName = details.toolName ?? "tool";
    return openChild(
      turn,
      toolUseId,
      time,
      toolName,
      "tool",
      { input: details.toolInput },
      hookOrigin(details),
    );
  }

  function finishTool(turn: OpenTurn, time: string, details: NoteDetails) {
    if (details.toolName === REPLY_TOOL_NAME) {
      const reply = replyText(details.toolInput);
      if (reply !== undefined) turn.replies.push(reply);
      return;
    }
    const toolUseId = details.toolUseId ?? `${details.toolName}:${time}`;
    const run = turn.tools[toolUseId] ?? openTool(turn, toolUseId, time, details);
    delete turn.tools[toolUseId];
    const error = toolError(details.toolResponse);
    closeRun(run, turn, time, {
      outputs: { output: toolOutput(details.toolResponse) },
      ...(error === undefined ? {} : { error }),
    });
  }

  function finishTurn(key: string, time: string, lastMessage: string | undefined) {
    const turn = state.turns[key];
    if (turn === undefined) return;
    for (const tool of Object.values(turn.tools)) closeRun(tool, turn, time);
    const reply = lastMessage?.trim() || turn.replies.join("\n\n");
    const messages = reply ? [{ role: "assistant", content: reply }] : [];
    turn.run.repository = newAttributor?.().turnMetadata(undefined, undefined, turn.origins ?? []);
    closeRun(turn.run, turn, time, { outputs: { messages } });
    delete state.turns[key];
  }

  function eventTurn(time: string): OpenTurn {
    const events = (state.events ??= {});
    const open = events.turnKey === undefined ? undefined : state.turns[events.turnKey];
    if (open !== undefined) return open;
    events.turnKey = `events:${time}`;
    return openTurn(events.turnKey, time, undefined);
  }

  function finishModelStep(turn: OpenTurn, time: string) {
    const step = state.events?.modelStep;
    if (step === undefined) return;
    delete state.events?.modelStep;
    closeRun(
      step.run,
      turn,
      step.decidedAt ?? time,
      step.content.length > 0
        ? { outputs: { messages: [{ role: "assistant", content: step.content }] } }
        : {},
    );
  }

  function addToolCall(run: OpenRun, args: unknown) {
    state.events?.modelStep?.content.push({ type: "tool_call", name: run.name, args, id: run.id });
  }

  function openEventTurn(): OpenTurn | undefined {
    const turnKey = state.events?.turnKey;
    return turnKey === undefined ? undefined : state.turns[turnKey];
  }

  function closeEventTurn() {
    const events = state.events;
    const turn = openEventTurn();
    if (events?.turnKey === undefined || turn === undefined) return;
    const end = events.lastAt ?? turn.run.start;
    turn.run.costs = turnCosts(turn, events.session);
    finishModelStep(turn, end);
    finishTurn(events.turnKey, end, undefined);
    delete events.turnKey;
  }

  function receiveEvent(event: DevinEvent, time: string) {
    const events = (state.events ??= {});
    events.lastAt = time;
    if (PROMPT_EVENTS.has(event.type)) {
      closeEventTurn();
      events.turnKey = `events:${event.eventId}`;
      openTurn(events.turnKey, time, promptText(event.message));
      return;
    }
    if (event.type === STATUS_EVENT) {
      if (TURN_END_STATUSES.has(event.enum ?? "")) closeEventTurn();
      return;
    }
    if (openEventTurn() === undefined && endsWork(event)) return;
    const turn = eventTurn(time);
    const costs = stepCosts(event);
    if (event.acu_consumption !== undefined) turn.acu = (turn.acu ?? 0) + event.acu_consumption;
    const processKey = event.process_id ?? event.shell_id;
    const startName = TOOL_START_EVENTS[event.type];
    const fileTool = FILE_EVENTS[event.type];
    if (event.type === "devin_message" && event.message?.trim()) {
      turn.replies.push(event.message);
      events.modelStep?.content.push({ type: "text", text: event.message });
    } else if (event.type === "devin_thoughts" && event.message)
      events.modelStep?.content.push({ type: "thinking", thinking: event.message });
    else if (event.type === "simple_activity_update" && event.enum === MODEL_STEP_START) {
      finishModelStep(turn, time);
      const run = openChild(turn, event.eventId, time, MODEL_RUN_NAME, "llm", {});
      events.modelStep = { run, content: [] };
    } else if (event.type === "simple_activity_update" && event.enum === MODEL_STEP_END) {
      if (events.modelStep !== undefined) events.modelStep.decidedAt = time;
    } else if (event.type === "simple_activity_update" && event.enum === ACTIONS_END)
      finishModelStep(turn, time);
    else if (startName !== undefined && processKey !== undefined) {
      const input = eventToolInput(event);
      const run = openChild(
        turn,
        processKey,
        time,
        eventToolName(event, startName),
        "tool",
        { input },
        eventOrigin(event),
        costs,
      );
      addToolCall(run, input);
    } else if (TOOL_END_EVENTS.has(event.type) && processKey !== undefined) {
      const run = turn.tools[processKey];
      if (run === undefined) return;
      delete turn.tools[processKey];
      const exitCode = String(event.exit_code ?? 0);
      closeRun(run, turn, time, {
        outputs: { output: event.output_trunc },
        ...(exitCode === "0" ? {} : { error: `exit code ${exitCode}` }),
      });
    } else if (fileTool !== undefined) {
      const input = fileInput(event);
      const run = openChild(
        turn,
        event.eventId,
        time,
        fileTool,
        "tool",
        { input },
        eventOrigin(event),
        costs,
      );
      addToolCall(run, input);
      delete turn.tools[event.eventId];
      closeRun(run, turn, time, { outputs: { output: event.search_result_filenames ?? null } });
    } else if (event.type === APP_EVENT) {
      const run = openChild(
        turn,
        event.eventId,
        time,
        event.app ?? "app",
        "tool",
        { input: { actions: event.actions } },
        undefined,
        costs,
      );
      addToolCall(run, { actions: event.actions });
      delete turn.tools[event.eventId];
      closeRun(run, turn, time, { outputs: { output: { url: event.url } } });
    }
  }

  function receiveFeedNote(event: string, details: NoteDetails, time: string) {
    const events = (state.events ??= {});
    if (event === EVENT_NOTE && details.event !== undefined) receiveEvent(details.event, time);
    else if (event === SESSION_NOTE && details.session !== undefined)
      events.session = details.session;
    else if (SYNC_HOOKS.has(event)) events.syncAt = details.time;
    else if (event === "Stop") {
      events.syncAt = details.time;
      events.stopAt = details.time;
    } else if (event === EVENTS_SYNCED_NOTE) {
      if (details.cursor !== undefined) events.cursor = details.cursor;
      const syncAt = events.syncAt;
      if (syncAt === undefined || details.time < syncAt + EVENTS_SETTLE_MS) return;
      const gaveUp = details.time - syncAt >= EVENTS_GIVE_UP_MS;
      if (gaveUp && events.stopAt !== undefined) closeEventTurn();
      if (openEventTurn() === undefined || gaveUp) {
        delete events.syncAt;
        delete events.stopAt;
      }
    }
  }

  function waitingForEvents(): boolean {
    const syncAt = state.events?.syncAt;
    return eventsFeed && syncAt !== undefined && Date.now() - syncAt < EVENTS_GIVE_UP_MS;
  }

  function receiveNote(note: HookNote) {
    if (note.tracingMode !== undefined) mode = note.tracingMode;
    const details = (note.details ?? {}) as unknown as NoteDetails;
    const time = new Date(details.time).toISOString();
    if (eventsFeed) {
      receiveFeedNote(note.event, details, time);
      return;
    }
    const key = details.promptId ?? sessionId;
    const turn = () => state.turns[key] ?? openTurn(key, time, undefined);
    switch (note.event) {
      case "UserPromptSubmit":
        if (state.turns[key] === undefined) openTurn(key, time, promptText(details.prompt));
        return;
      case "PreToolUse":
        if (details.toolUseId !== undefined && details.toolName !== REPLY_TOOL_NAME)
          openTool(turn(), details.toolUseId, time, details);
        return;
      case "PostToolUse":
        finishTool(turn(), time, details);
        return;
      case "Stop":
        finishTurn(key, time, details.lastAssistantMessage);
        return;
      case "SessionEnd":
        for (const openKey of Object.keys(state.turns)) finishTurn(openKey, time, undefined);
        return;
    }
  }

  return {
    lineId: () => undefined,
    readLine: () => undefined,
    receiveNote,
    transcripts: () => [],
    turnOpen: waitingForEvents,
    state: () => state,
  };
}
