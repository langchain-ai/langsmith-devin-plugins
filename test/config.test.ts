import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSettings } from "../src/config.js";

describe("reading the plugin's settings from Devin", () => {
  it("traces nothing without a LangSmith API key", () => {
    expect(readSettings({ LANGSMITH_PROJECT: "devin" })).toBeUndefined();
    expect(readSettings({ LANGSMITH_API_KEY: "  " })).toBeUndefined();
  });

  it("falls back to LangSmith's endpoint, a devin project and a folder in home", () => {
    expect(readSettings({ LANGSMITH_API_KEY: "key" })).toEqual({
      apiKey: "key",
      apiUrl: "https://api.smith.langchain.com",
      project: "devin",
      stateFolder: join(homedir(), ".langsmith-devin"),
    });
  });

  it("reads Devin's events only when both the Devin key and org are set", () => {
    const base = { LANGSMITH_API_KEY: "key", DEVIN_API_KEY: "cog_key" };
    expect(readSettings(base)?.devin).toBeUndefined();
    expect(readSettings({ ...base, DEVIN_ORG_ID: "org-1" })?.devin).toEqual({
      apiKey: "cog_key",
      orgId: "org-1",
    });
  });

  it("keeps its state in the folder Devin gives the plugin", () => {
    const settings = readSettings({
      LANGSMITH_API_KEY: "key",
      LANGSMITH_ENDPOINT: "https://eu.api.smith.langchain.com",
      LANGSMITH_PROJECT: "reviews",
      PLUGIN_DATA: "/opt/.devin/plugins_cache/data/langsmith",
    });
    expect(settings).toMatchObject({
      apiUrl: "https://eu.api.smith.langchain.com",
      project: "reviews",
      stateFolder: "/opt/.devin/plugins_cache/data/langsmith",
    });
  });
});
