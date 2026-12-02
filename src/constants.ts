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

export const TURN_RUN_NAME = "Devin";
export const REPLY_TOOL_NAME = "message_user";
export const CHAT_MESSAGE_PATTERN =
  /^<received_chat_message\b[^>]*>([\s\S]*)<\/received_chat_message>$/u;
export const EXIT_CODE_PATTERN = /(?:^|\n)Exit code: (-?\d+)\s*$/u;
export const HOOK_WARNING_PREFIX = "langsmith-devin: ";
