import { homedir } from "node:os";
import { join } from "node:path";
import { tracerPaths } from "@langchain/plugins-base/tracer";
import type { LangSmithUploadWriterOptions } from "@langchain/plugins-base/tracing/upload";
import {
  API_KEY_ENV,
  API_URL_ENV,
  DEFAULT_API_URL,
  DEFAULT_PROJECT,
  PLUGIN_DATA_ENV,
  PROJECT_ENV,
  STATE_FOLDER_NAME,
} from "./constants.js";
import type { Settings } from "./models.js";

export function readSettings(env: NodeJS.ProcessEnv): Settings | undefined {
  const apiKey = env[API_KEY_ENV]?.trim();
  if (!apiKey) return undefined;
  return {
    apiKey,
    apiUrl: env[API_URL_ENV]?.trim() || DEFAULT_API_URL,
    project: env[PROJECT_ENV]?.trim() || DEFAULT_PROJECT,
    stateFolder: env[PLUGIN_DATA_ENV]?.trim() || join(homedir(), STATE_FOLDER_NAME),
  };
}

export function writerOptions(settings: Settings): LangSmithUploadWriterOptions {
  return {
    destinations: [
      { apiKey: settings.apiKey, apiUrl: settings.apiUrl, projectName: settings.project },
    ],
    redact: true,
    storageRoot: tracerPaths(settings.stateFolder).folder,
  };
}
