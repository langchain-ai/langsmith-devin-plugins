export const PLUGIN_VERSION =
  typeof __LS_INTEGRATION_VERSION__ === "string" ? __LS_INTEGRATION_VERSION__ : "0.0.0-dev";

export const HOOK_EVENTS = [
  "SessionStart",
  "UserPromptSubmit",
  "PreToolUse",
  "PostToolUse",
  "Stop",
  "SessionEnd",
] as const;
export const USAGE = "usage: langsmith-devin-tracing <hook event>";
export const HOOK_WARNING_PREFIX = "langsmith-devin: ";
