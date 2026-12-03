import type { HookNote, RunPatch, RunPost } from "@langchain/plugins-base/tracer";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DevinEvent } from "../src/models.js";
import { createTranscriptBuilder } from "../src/tracer-builder.js";

const SESSION = "devin-0123456789abcdef0123456789abcdef";
const START = Date.parse("2026-12-01T21:40:00Z");

function feed() {
  const posts: RunPost[] = [];
  const patches: RunPatch[] = [];
  const builder = createTranscriptBuilder(
    {
      sessionId: SESSION,
      savedState: undefined,
      sink: { post: (run) => posts.push(run), patch: (patch) => patches.push(patch) },
    },
    true,
  );
  let second = 0;
  const note = (event: string, details: Record<string, unknown> = {}) =>
    builder.receiveNote({
      integration: "devin",
      event,
      sessionId: SESSION,
      details: { time: START + 1000 * second++, ...details },
      writer: { destinations: [], redact: true },
    } satisfies HookNote);
  const event = (type: string, fields: Partial<DevinEvent> = {}) =>
    note("DevinEvent", { event: { eventId: `event-${second}`, createdAt: 0, type, ...fields } });
  const stop = () => {
    event("status_update", { enum: "blocked" });
    note("Stop");
    note("DevinEventsSynced", { time: START + 1000 * second + 5000 });
  };
  return { builder, posts, patches, note, event, stop };
}

afterEach(() => vi.useRealTimers());

describe("turning Devin's event log into runs", () => {
  it("traces a turn's prompt, model steps, commands and reply from the events alone", () => {
    const { posts, patches, event, stop } = feed();
    event("initial_user_message", { message: "count the files in /" });
    event("simple_activity_update", { enum: "deciding_action" });
    event("devin_thoughts", { message: "I'll list the root folder." });
    event("simple_activity_update", { enum: "finish_deciding_action" });
    event("simple_activity_update", { enum: "executing_actions" });
    event("shell_process_started", { command: "ls /missing", process_id: "p1" });
    event("shell_process_completed", { process_id: "p1", exit_code: "2", output_trunc: "no such" });
    event("simple_activity_update", { enum: "finish_executing_actions" });
    event("simple_activity_update", { enum: "deciding_action" });
    event("devin_message", { message: "/ has 23 entries." });
    event("simple_activity_update", { enum: "finish_deciding_action" });
    stop();

    const [turn, model, exec, reply] = posts;
    expect(posts.map((run) => [run.name, run.run_type])).toEqual([
      ["Devin", "chain"],
      ["Devin model", "llm"],
      ["exec", "tool"],
      ["Devin model", "llm"],
    ]);
    expect(turn?.inputs).toEqual({ messages: [{ role: "user", content: "count the files in /" }] });
    expect(model).toMatchObject({ parent_run_id: turn?.id, metadata: { runType: "llm" } });
    expect(exec?.inputs).toEqual({ input: { command: "ls /missing" } });
    expect(patches).toEqual([
      expect.objectContaining({
        id: exec?.id,
        outputs: { output: "no such" },
        error: "exit code 2",
      }),
      expect.objectContaining({
        id: model?.id,
        end_time: new Date(START + 3000).toISOString(),
        outputs: {
          messages: [
            {
              role: "assistant",
              content: [
                { type: "thinking", thinking: "I'll list the root folder." },
                { type: "tool_call", name: "exec", args: { command: "ls /missing" }, id: exec?.id },
              ],
            },
          ],
        },
      }),
      expect.objectContaining({
        id: reply?.id,
        outputs: {
          messages: [{ role: "assistant", content: [{ type: "text", text: "/ has 23 entries." }] }],
        },
      }),
      expect.objectContaining({
        id: turn?.id,
        outputs: { messages: [{ role: "assistant", content: "/ has 23 entries." }] },
      }),
    ]);
  });

  it("starts a new turn at each user message", () => {
    const { posts, patches, event } = feed();
    event("initial_user_message", { message: "first" });
    event("devin_message", { message: "one" });
    event("user_message", { message: "second" });
    expect(posts.map((run) => run.inputs)).toEqual([
      { messages: [{ role: "user", content: "first" }] },
      { messages: [{ role: "user", content: "second" }] },
    ]);
    expect(patches).toEqual([
      expect.objectContaining({
        id: posts[0]?.id,
        outputs: { messages: [{ role: "assistant", content: "one" }] },
      }),
    ]);
  });

  it("keeps a turn open across the stop Devin fires before its last message", () => {
    vi.useFakeTimers({ now: START + 10_000 });
    const { builder, posts, patches, note, event, stop } = feed();
    event("initial_user_message", { message: "fix the tests" });
    event("devin_message", { message: "On it." });
    note("Stop");
    note("DevinEventsSynced", { time: START + 10_000 });
    expect(patches).toEqual([]);
    expect(builder.turnOpen()).toBe(true);
    event("devin_message", { message: "All tests pass." });
    stop();
    expect(posts).toHaveLength(1);
    expect(patches).toEqual([
      expect.objectContaining({
        id: posts[0]?.id,
        outputs: { messages: [{ role: "assistant", content: "On it.\n\nAll tests pass." }] },
      }),
    ]);
  });

  it("ignores hook tool calls, since the events already carry them", () => {
    const { posts, note } = feed();
    note("PreToolUse", { toolName: "exec", toolUseId: "t1", toolInput: { command: "ls" } });
    note("PostToolUse", { toolName: "exec", toolUseId: "t1", toolResponse: { output: "a" } });
    expect(posts).toEqual([]);
  });

  it("traces a turn that finished before the plugin started", () => {
    vi.useFakeTimers({ now: START });
    const { builder, posts, patches, note, event } = feed();
    note("SessionStart");
    expect(builder.turnOpen()).toBe(true);
    event("initial_user_message", { message: "what is 17 times 23" });
    event("devin_message", { message: "391" });
    event("status_update", { enum: "blocked" });
    note("DevinEventsSynced", { time: START + 10_000 });
    expect(patches).toEqual([
      expect.objectContaining({
        id: posts[0]?.id,
        outputs: { messages: [{ role: "assistant", content: "391" }] },
      }),
    ]);
    expect(builder.turnOpen()).toBe(false);
  });

  it("leaves a turn still running when the plugin started open for its stop", () => {
    const { patches, note, event } = feed();
    event("initial_user_message", { message: "run the tests" });
    event("devin_message", { message: "Running them now." });
    note("SessionStart");
    note("DevinEventsSynced", { time: START + 10_000 });
    expect(patches).toEqual([]);
  });

  it("traces Devin listing its MCP servers and tools", () => {
    const { posts, patches, event } = feed();
    event("initial_user_message", { message: "list your mcp tools" });
    event("mcp_server_list_started", { shell_id: "s1" });
    event("mcp_server_list", { shell_id: "s1", exit_code: 0, output_trunc: "figma" });
    event("mcp_tool_list_started", { shell_id: "s2", server: "figma" });
    event("mcp_tool_list", { shell_id: "s2", exit_code: 1, output_trunc: "needs OAuth" });
    expect(posts.slice(1).map((run) => [run.name, run.inputs])).toEqual([
      ["mcp_list_servers", { input: { server: undefined, tool: undefined, input: undefined } }],
      ["mcp_list_tools", { input: { server: "figma", tool: undefined, input: undefined } }],
    ]);
    expect(patches.map((patch) => [patch.outputs, patch.error])).toEqual([
      [{ output: "figma" }, undefined],
      [{ output: "needs OAuth" }, "exit code 1"],
    ]);
  });

  it("traces a background command once, though Devin reports it done twice", () => {
    const { posts, patches, event } = feed();
    event("initial_user_message", { message: "run the hooks" });
    event("shell_process_started", { command: "pre-commit run", process_id: "p1" });
    event("shell_process_completed_background", { process_id: "p1", output_trunc: "Passed" });
    event("shell_process_completed", { process_id: "p1", output_trunc: "" });
    expect(posts.map((run) => run.name)).toEqual(["Devin", "exec"]);
    expect(patches.map((patch) => patch.outputs)).toEqual([{ output: "Passed" }]);
  });

  it("shows how many lines each edit added and removed", () => {
    const { posts, event } = feed();
    event("initial_user_message", { message: "add a helper" });
    event("multi_edit_result", {
      file_updates: [
        { file_path: "/repo/timed.py", action_type: "edit", lines_added: 14, lines_removed: 2 },
      ],
    });
    expect(posts[1]?.inputs).toEqual({
      input: [{ file: "/repo/timed.py", action: "edit", linesAdded: 14, linesRemoved: 2 }],
    });
  });

  it("adds Devin's cost to each step and its turn", () => {
    const { posts, patches, note, event } = feed();
    event("initial_user_message", { message: "run the tests" });
    event("shell_process_started", { command: "pytest", process_id: "p1", acu_consumption: 0.25 });
    event("shell_process_completed", { process_id: "p1", output_trunc: "ok" });
    event("active_app_update", { app: "browser", url: "https://docs", acu_consumption: 0.5 });
    note("DevinSession", { session: { acus_consumed: 2, devin_mode: "fast" } });
    event("status_update", { enum: "blocked" });
    expect(posts.slice(1).map((run) => run.metadata)).toEqual([
      expect.objectContaining({ runSpecific: { devin_acu: 0.25 } }),
      expect.objectContaining({ runSpecific: { devin_acu: 0.5 } }),
    ]);
    expect(patches.at(-1)?.metadata).toMatchObject({
      runSpecific: { devin_turn_acu: 0.75, devin_session_acu: 2, devin_mode: "fast" },
    });
  });

  it("starts no new turn for a late end event that arrives after the turn closed", () => {
    const { posts, event } = feed();
    event("user_message", { message: "say done" });
    event("devin_message", { message: "done" });
    event("status_update", { enum: "blocked" });
    event("simple_activity_update", { enum: "finish_executing_actions" });
    event("shell_process_completed_background", { process_id: "p1", output_trunc: "" });
    expect(posts.map((run) => run.name)).toEqual(["Devin"]);
  });

  it("lists the file reads and browser actions a model step chose as its tool calls", () => {
    const { posts, patches, event } = feed();
    event("initial_user_message", { message: "check the docs" });
    event("simple_activity_update", { enum: "deciding_action" });
    event("simple_activity_update", { enum: "finish_deciding_action" });
    event("multi_read_result", {
      file_updates: [{ file_path: "/repo/a.py", action_type: "open" }],
    });
    event("active_app_update", { app: "browser", url: "https://docs", actions: [] });
    event("simple_activity_update", { enum: "finish_executing_actions" });
    const [, model, read, browser] = posts;
    expect(patches.find((patch) => patch.id === model?.id)?.outputs).toEqual({
      messages: [
        {
          role: "assistant",
          content: [
            { type: "tool_call", name: "read_files", args: read?.inputs?.input, id: read?.id },
            { type: "tool_call", name: "browser", args: { actions: [] }, id: browser?.id },
          ],
        },
      ],
    });
  });

  it("traces each browser action", () => {
    const { posts, patches, event } = feed();
    event("initial_user_message", { message: "open example.com" });
    const actions = [{ action_type: "navigate", url: "https://example.com" }];
    event("active_app_update", { app: "browser", url: "https://example.com/", actions });
    expect(posts[1]).toMatchObject({
      name: "browser",
      run_type: "tool",
      inputs: { input: { actions } },
    });
    expect(patches[0]).toMatchObject({
      id: posts[1]?.id,
      outputs: { output: { url: "https://example.com/" } },
    });
  });

  it("closes a stopped turn after the wait when Devin never says it is waiting", () => {
    const { posts, patches, note, event } = feed();
    event("initial_user_message", { message: "fix the tests" });
    event("devin_message", { message: "Stopped early." });
    note("Stop");
    note("DevinEventsSynced", { time: START + 10_000 });
    expect(patches).toEqual([]);
    note("DevinEventsSynced", { time: START + 70_000 });
    expect(patches).toEqual([
      expect.objectContaining({
        id: posts[0]?.id,
        outputs: { messages: [{ role: "assistant", content: "Stopped early." }] },
      }),
    ]);
  });

  it.each(["UserPromptSubmit", "PreToolUse", "PostToolUse"])(
    "reads the event log after %s, since a turn put to sleep fires no stop",
    (hook) => {
      vi.useFakeTimers({ now: START + 1000 });
      const { builder, note } = feed();
      note(hook);
      expect(builder.turnOpen()).toBe(true);
    },
  );

  it("closes a turn Devin reports finished after being put to sleep", () => {
    const { posts, patches, note, event } = feed();
    note("UserPromptSubmit", { prompt: "run the suite 20 times" });
    event("user_message", { message: "run the suite 20 times" });
    note("PreToolUse", { toolName: "exec" });
    event("devin_message", { message: "Run 1/20: 299 passed." });
    event("status_update", { enum: "finished" });
    expect(patches).toEqual([
      expect.objectContaining({
        id: posts[0]?.id,
        outputs: { messages: [{ role: "assistant", content: "Run 1/20: 299 passed." }] },
      }),
    ]);
  });

  it("leaves a turn running when the plugin started open after the wait", () => {
    const { patches, note, event } = feed();
    event("initial_user_message", { message: "run the long suite" });
    note("SessionStart");
    note("DevinEventsSynced", { time: START + 70_000 });
    expect(patches).toEqual([]);
  });

  it("keeps the worker alive until events past the stop arrive, then gives up", () => {
    vi.useFakeTimers({ now: START });
    const { builder, patches, note, event } = feed();
    event("initial_user_message", { message: "hi" });
    note("Stop");
    note("DevinEventsSynced", { time: START + 2000 });
    expect(builder.turnOpen()).toBe(true);
    expect(patches).toEqual([]);
    vi.setSystemTime(START + 61_000);
    expect(builder.turnOpen()).toBe(false);
  });
});
