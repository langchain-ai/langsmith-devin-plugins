import type {
  CreateTranscriptBuilder,
  HookNote,
  TracingMode,
} from "@langchain/plugins-base/tracer";
import type { CodingAgentMetadataOptions } from "@langchain/plugins-base/metadata";
import {
  CHAT_MESSAGE_PATTERN,
  EXIT_CODE_PATTERN,
  LS_INTEGRATION,
  PLUGIN_VERSION,
  REPLY_TOOL_NAME,
  TURN_RUN_NAME,
} from "./constants.js";
import type {
  BuilderState,
  NoteDetails,
  OpenRun,
  OpenTurn,
  RunPlace,
  ToolResponse,
} from "./models.js";
import { dottedOrderSegment, stableRunId } from "./utils/ids.js";

function restoredState(saved: unknown): BuilderState {
  const state = saved as Partial<BuilderState> | undefined;
  return { turnCount: state?.turnCount ?? 0, turns: state?.turns ?? {} };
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

function replyText(toolInput: unknown): string | undefined {
  const message = (toolInput as { message?: unknown } | undefined)?.message;
  return typeof message === "string" && message.trim() ? message : undefined;
}

export const createTranscriptBuilder: CreateTranscriptBuilder = (context) => {
  const { sessionId, savedState, sink } = context;
  const state = restoredState(savedState);
  let mode: TracingMode = context.tracingMode ?? "full";

  function metadata(turn: OpenTurn, toolName?: string): CodingAgentMetadataOptions {
    return {
      integration: LS_INTEGRATION,
      integrationVersion: PLUGIN_VERSION,
      threadId: sessionId,
      turnNumber: turn.turnNumber,
      agentType: "root",
      runType: toolName === undefined ? "root" : "tool",
      ...(toolName === undefined ? {} : { toolName }),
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
      metadata: metadata(turn, run.toolName),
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

  function openTool(turn: OpenTurn, toolUseId: string, time: string, details: NoteDetails) {
    const id = stableRunId(time, sessionId, toolUseId);
    const parent: RunPlace = turn.run;
    const toolName = details.toolName ?? "tool";
    const run: OpenRun = {
      id,
      traceId: parent.traceId,
      dottedOrder: `${parent.dottedOrder}.${dottedOrderSegment(time, id)}`,
      parentId: parent.id,
      name: toolName,
      runType: "tool",
      start: time,
      toolName,
    };
    turn.tools[toolUseId] = run;
    sink.post({ ...identity(run, turn), start_time: time, inputs: { input: details.toolInput } });
    return run;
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
    closeRun(turn.run, turn, time, { outputs: { messages } });
    delete state.turns[key];
  }

  function receiveNote(note: HookNote) {
    if (note.tracingMode !== undefined) mode = note.tracingMode;
    const details = (note.details ?? {}) as unknown as NoteDetails;
    const time = new Date(details.time).toISOString();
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
    turnOpen: () => false,
    state: () => state,
  };
};
