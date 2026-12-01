import type { HOOK_EVENTS } from "./constants.js";

declare global {
  const __LS_INTEGRATION_VERSION__: string | undefined;
}

export type HookEvent = (typeof HOOK_EVENTS)[number];

export interface DevinHookInput {
  session_id: string;
  prompt_id?: string;
  prompt?: string;
  tool_name?: string;
  tool_input?: unknown;
  tool_use_id?: string;
  tool_response?: unknown;
  last_assistant_message?: string;
}

export interface Settings {
  apiKey: string;
  apiUrl: string;
  project: string;
  stateFolder: string;
}

export interface NoteDetails {
  time: number;
  promptId?: string | undefined;
  prompt?: string | undefined;
  toolName?: string | undefined;
  toolInput?: unknown;
  toolUseId?: string | undefined;
  toolResponse?: unknown;
  lastAssistantMessage?: string | undefined;
}

export interface RunPlace {
  id: string;
  traceId: string;
  dottedOrder: string;
}

export interface OpenRun extends RunPlace {
  name: string;
  runType: "chain" | "tool";
  start: string;
  parentId?: string;
  toolName?: string;
}

export interface OpenTurn {
  run: OpenRun;
  turnNumber: number;
  tools: Record<string, OpenRun>;
  replies: string[];
}

export interface BuilderState {
  turnCount: number;
  turns: Record<string, OpenTurn>;
}

export interface ToolResponse {
  success?: boolean;
  output?: unknown;
  error?: unknown;
}
