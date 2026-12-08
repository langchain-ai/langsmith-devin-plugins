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
  cwd?: string;
}

export interface DevinApi {
  apiKey: string;
  orgId: string;
}

export interface Settings {
  apiKey: string;
  apiUrl: string;
  project: string;
  agentId?: string;
  stateFolder: string;
  devin?: DevinApi;
}

export type NoteDetails = {
  time: number;
  promptId?: string | undefined;
  prompt?: string | undefined;
  toolName?: string | undefined;
  toolInput?: unknown;
  toolUseId?: string | undefined;
  toolResponse?: unknown;
  lastAssistantMessage?: string | undefined;
  cwd?: string | undefined;
  event?: DevinEvent;
  cursor?: EventsCursor;
  session?: DevinSession;
};

export interface DevinSession {
  acus_consumed?: number;
  devin_mode?: string;
}

export type ChildRunType = "tool" | "llm";

export interface RunPlace {
  id: string;
  traceId: string;
  dottedOrder: string;
}

export interface OpenRun extends RunPlace {
  name: string;
  runType: "chain" | ChildRunType;
  start: string;
  parentId?: string;
  toolName?: string;
  repository?: Record<string, unknown> | undefined;
  costs?: Record<string, unknown>;
}

export interface OpenTurn {
  run: OpenRun;
  turnNumber: number;
  tools: Record<string, OpenRun>;
  replies: string[];
  origins?: ToolOrigin[];
  acu?: number;
}

export interface ToolOrigin {
  path?: string;
  cwd?: string;
  namedAPath: boolean;
}

export type StepBlock =
  | { type: "thinking"; thinking: string }
  | { type: "text"; text: string }
  | { type: "tool_call"; name: string; args: unknown; id: string };

export interface OpenModelStep {
  run: OpenRun;
  content: StepBlock[];
  decidedAt?: string;
}

export interface EventsState {
  cursor?: EventsCursor;
  syncAt?: number;
  stopAt?: number;
  session?: DevinSession;
  turnKey?: string;
  lastAt?: string;
  modelStep?: OpenModelStep;
}

export interface BuilderState {
  turnCount: number;
  turns: Record<string, OpenTurn>;
  events?: EventsState;
}

export interface ToolResponse {
  success?: boolean;
  output?: unknown;
  error?: unknown;
}

export interface EventSummary {
  event_id: string;
  event_type: string;
  created_at: number;
}

export interface EventPage {
  items: EventSummary[];
  end_cursor?: string | null;
  has_next_page?: boolean;
}

export interface EventDetails {
  event_id: string;
  created_at: number;
  contents: Record<string, unknown>;
}

export interface EventDetailsPage {
  items: EventDetails[];
}

export interface FileUpdate {
  file_path?: string;
  action_type?: string;
  lines_added?: number;
  lines_removed?: number;
}

export interface DevinEvent {
  eventId: string;
  createdAt: number;
  type: string;
  timestamp?: string;
  message?: string;
  enum?: string;
  command?: string;
  process_id?: string;
  starting_dir?: string;
  shell_id?: string;
  exit_code?: string | number;
  output_trunc?: string;
  server?: string;
  tool_name?: string;
  tool_input?: unknown;
  script?: string;
  file_updates?: FileUpdate[];
  search_commands?: unknown;
  search_result_filenames?: string[];
  app?: string;
  url?: string;
  acu_consumption?: number;
  actions?: unknown[];
}

export interface EventsCursor {
  since: number;
  seen: string[];
}

export type SendNote = (sessionId: string, event: string, details: NoteDetails) => void;
