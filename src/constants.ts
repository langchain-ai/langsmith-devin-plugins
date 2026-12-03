export const LS_INTEGRATION = "devin";
export const PLUGIN_VERSION =
  typeof __LS_INTEGRATION_VERSION__ === "string" ? __LS_INTEGRATION_VERSION__ : "0.0.0-dev";

export const WORKER_ARG = "worker";
export const HOOK_EVENTS = [
  "SessionStart",
  "UserPromptSubmit",
  "PreToolUse",
  "PostToolUse",
  "Stop",
  "SessionEnd",
] as const;
export const USAGE = "usage: langsmith-devin-tracing <hook event> | worker";

export const API_KEY_ENV = "LANGSMITH_API_KEY";
export const API_URL_ENV = "LANGSMITH_ENDPOINT";
export const PROJECT_ENV = "LANGSMITH_PROJECT";
export const PLUGIN_DATA_ENV = "PLUGIN_DATA";
export const DEFAULT_API_URL = "https://api.smith.langchain.com";
export const DEFAULT_PROJECT = "devin";
export const STATE_FOLDER_NAME = ".langsmith-devin";
export const GITHUB_LOGIN_MARKER = "github-login.json";
export const CD_PATTERN = /(?:^|[;&|\n(])\s*cd\s+("[^"]*"|'[^']*'|[^\s;&|)]+)/gu;

export const TURN_RUN_NAME = "Devin";
export const REPLY_TOOL_NAME = "message_user";
export const CHAT_MESSAGE_PATTERN =
  /^<received_chat_message\b[^>]*>([\s\S]*)<\/received_chat_message>$/u;
export const EXIT_CODE_PATTERN = /(?:^|\n)Exit code: (-?\d+)\s*$/u;
export const HOOK_WARNING_PREFIX = "langsmith-devin: ";
export const DEVIN_API_FALLBACK_WARNING =
  "could not read Devin's API with DEVIN_API_KEY and DEVIN_ORG_ID, so this worker traces from hooks only";

export const DEVIN_API_KEY_ENV = "DEVIN_API_KEY";
export const DEVIN_ORG_ID_ENV = "DEVIN_ORG_ID";
export const DEVIN_API_URL = "https://api.devin.ai/v3beta1";
export const EVENTS_PAGE_SIZE = 100;
export const EVENT_DETAILS_BATCH = 20;
export const EVENTS_REQUEST_TIMEOUT_MS = 10_000;
export const DEVIN_KEY_REJECTED_STATUSES = new Set([401, 403, 404]);
export const EVENTS_POLL_MS = 2_000;
export const EVENTS_SETTLE_MS = 3_000;
export const EVENTS_GIVE_UP_MS = 60_000;
export const EVENT_NOTE = "DevinEvent";
export const EVENTS_SYNCED_NOTE = "DevinEventsSynced";
export const MODEL_RUN_NAME = "Devin model";
export const MODEL_STEP_START = "deciding_action";
export const MODEL_STEP_END = "finish_deciding_action";
export const PROMPT_EVENTS = new Set(["initial_user_message", "user_message"]);
export const TOOL_START_EVENTS: Record<string, string> = {
  shell_process_started: "exec",
  mcp_tool_call_started: "mcp",
  scripted_tools_started: "script",
};
export const TOOL_END_EVENTS = new Set([
  "shell_process_completed",
  "shell_process_completed_background",
  "mcp_tool_call",
  "scripted_tools",
]);
export const FILE_EVENTS: Record<string, string> = {
  multi_read_result: "read_files",
  multi_edit_result: "edit_files",
  search_file_commands: "search_files",
};
export const TRACED_EVENT_TYPES = new Set([
  ...PROMPT_EVENTS,
  ...Object.keys(TOOL_START_EVENTS),
  ...TOOL_END_EVENTS,
  ...Object.keys(FILE_EVENTS),
  "devin_message",
  "devin_thoughts",
  "simple_activity_update",
]);
