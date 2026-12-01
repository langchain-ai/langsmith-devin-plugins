import type { HOOK_EVENTS } from "./constants.js";

declare global {
  const __LS_INTEGRATION_VERSION__: string | undefined;
}

export type HookEvent = (typeof HOOK_EVENTS)[number];
