import { homedir } from "node:os";
import { join } from "node:path";
import { tracerPaths } from "@langchain/plugins-base/tracer";
import type { LangSmithUploadWriterOptions } from "@langchain/plugins-base/tracing/upload";
import {
  AGENT_ID_ENV,
  API_KEY_ENV,
  API_URL_ENV,
  DEFAULT_API_URL,
  DEFAULT_PROJECT,
  DEVIN_API_KEY_ENV,
  DEVIN_ORG_ID_ENV,
  PLUGIN_DATA_ENV,
  PROJECT_ENV,
  STATE_FOLDER_NAME,
} from "./constants.js";
import type { Settings } from "./models.js";

export function readSettings(env: NodeJS.ProcessEnv): Settings | undefined {
  const apiKey = env[API_KEY_ENV]?.trim();
  if (!apiKey) return undefined;
  const agentId = env[AGENT_ID_ENV]?.trim();
  const devinApiKey = env[DEVIN_API_KEY_ENV]?.trim();
  const devinOrgId = env[DEVIN_ORG_ID_ENV]?.trim();
  return {
    apiKey,
    apiUrl: env[API_URL_ENV]?.trim() || DEFAULT_API_URL,
    project: env[PROJECT_ENV]?.trim() || DEFAULT_PROJECT,
    ...(agentId ? { agentId } : {}),
    stateFolder: env[PLUGIN_DATA_ENV]?.trim() || join(homedir(), STATE_FOLDER_NAME),
    ...(devinApiKey && devinOrgId ? { devin: { apiKey: devinApiKey, orgId: devinOrgId } } : {}),
  };
}

export function writerOptions(settings: Settings): LangSmithUploadWriterOptions {
  return {
    destinations: [
      {
        apiKey: settings.apiKey,
        apiUrl: settings.apiUrl,
        projectName: settings.project,
        ...(settings.agentId ? { agentId: settings.agentId } : {}),
      },
    ],
    redact: true,
    storageRoot: tracerPaths(settings.stateFolder).folder,
  };
}
