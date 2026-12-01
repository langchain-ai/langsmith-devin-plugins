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
    event("shell_process_started", { command: "ls /missing", process_id: "p1" });
    event("shell_process_completed", { process_id: "p1", exit_code: "2", output_trunc: "no such" });
    event("devin_message", { message: "/ has 23 entries." });
    stop();

    const [turn, model, exec] = posts;
    expect(posts.map((run) => [run.name, run.run_type])).toEqual([
      ["Devin", "chain"],
      ["Devin model", "llm"],
      ["exec", "tool"],
    ]);
    expect(turn?.inputs).toEqual({ messages: [{ role: "user", content: "count the files in /" }] });
    expect(model).toMatchObject({ parent_run_id: turn?.id, metadata: { runType: "llm" } });
    expect(exec?.inputs).toEqual({ input: { command: "ls /missing" } });
    expect(patches).toEqual([
      expect.objectContaining({
        id: model?.id,
        outputs: { messages: [{ role: "assistant", content: "I'll list the root folder." }] },
      }),
      expect.objectContaining({
        id: exec?.id,
        outputs: { output: "no such" },
        error: "exit code 2",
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

  it("leaves a turn that started after the stop open until its own stop", () => {
    const { posts, patches, note, event, stop } = feed();
    event("initial_user_message", { message: "first" });
    note("Stop");
    event("user_message", { message: "second" });
    note("DevinEventsSynced", { time: START + 10_000 });
    event("devin_message", { message: "reply two" });
    stop();
    expect(posts.map((run) => run.inputs)).toEqual([
      { messages: [{ role: "user", content: "first" }] },
      { messages: [{ role: "user", content: "second" }] },
    ]);
    expect(patches.at(-1)).toMatchObject({
      id: posts[1]?.id,
      outputs: { messages: [{ role: "assistant", content: "reply two" }] },
    });
  });

  it("ignores hook tool calls, since the events already carry them", () => {
    const { posts, note } = feed();
    note("PreToolUse", { toolName: "exec", toolUseId: "t1", toolInput: { command: "ls" } });
    note("PostToolUse", { toolName: "exec", toolUseId: "t1", toolResponse: { output: "a" } });
    expect(posts).toEqual([]);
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
