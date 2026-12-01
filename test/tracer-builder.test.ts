import type { HookNote, RunPatch, RunPost } from "@langchain/plugins-base/tracer";
import { describe, expect, it } from "vitest";
import { createTranscriptBuilder } from "../src/tracer-builder.js";

const SESSION = "devin-0123456789abcdef0123456789abcdef";
const PROMPT = "prompt-1";
const START = Date.parse("2026-11-30T12:00:00Z");

function recorder(savedState?: unknown) {
  const posts: RunPost[] = [];
  const patches: RunPatch[] = [];
  const builder = createTranscriptBuilder({
    sessionId: SESSION,
    savedState,
    sink: { post: (run) => posts.push(run), patch: (patch) => patches.push(patch) },
  });
  let second = 0;
  const send = (event: string, details: Record<string, unknown> = {}) =>
    builder.receiveNote({
      integration: "devin",
      event,
      sessionId: SESSION,
      details: { time: START + 1000 * second++, promptId: PROMPT, ...details },
      writer: { destinations: [], redact: true },
    } satisfies HookNote);
  return { builder, posts, patches, send };
}

function toolCall(name: string, input: unknown, response: unknown) {
  return [
    ["PreToolUse", { toolName: name, toolUseId: `${name}-call`, toolInput: input }],
    [
      "PostToolUse",
      { toolName: name, toolUseId: `${name}-call`, toolInput: input, toolResponse: response },
    ],
  ] as const;
}

describe("turning Devin hook notes into runs", () => {
  it("nests tools under the turn and uses Devin's chat reply as the turn's answer", () => {
    const { posts, patches, send } = recorder();
    send("UserPromptSubmit", {
      prompt:
        '<received_chat_message from="Erick" source="cli">list the files</received_chat_message>',
    });
    for (const [event, details] of [
      ...toolCall("exec", { command: "ls" }, { success: true, output: "a.txt\n\nExit code: 0" }),
      ...toolCall("message_user", { message: "There is one file." }, { success: true }),
    ])
      send(event, details);
    send("Stop", { lastAssistantMessage: "" });

    const [turn, exec] = posts;
    expect(posts.map((run) => run.name)).toEqual(["Devin", "exec"]);
    expect(turn).toMatchObject({ name: "Devin", run_type: "chain" });
    expect(turn?.inputs).toEqual({ messages: [{ role: "user", content: "list the files" }] });
    expect(exec).toMatchObject({ name: "exec", run_type: "tool", parent_run_id: turn?.id });
    expect(exec?.inputs).toEqual({ input: { command: "ls" } });
    expect(patches[0]).toMatchObject({
      id: exec?.id,
      outputs: { output: "a.txt\n\nExit code: 0" },
    });
    expect(patches.at(-1)).toMatchObject({
      id: turn?.id,
      outputs: { messages: [{ role: "assistant", content: "There is one file." }] },
    });
    expect(patches.every((patch) => patch.error === undefined)).toBe(true);
  });

  it.each([
    [
      { success: true, output: "ls: /missing: No such file\n\nExit code: 2", error: null },
      "exit code 2",
    ],
    [{ success: true, output: "Exit code: 1" }, "exit code 1"],
    [{ success: false }, "tool call failed"],
    [{ success: true, error: "timed out" }, "timed out"],
  ])("marks a failed tool call as an error (%j)", (response, error) => {
    const { patches, send } = recorder();
    for (const [event, details] of toolCall("exec", { command: "ls /missing" }, response))
      send(event, details);
    expect(patches[0]?.error).toBe(error);
  });

  it("keeps each prompt's turn apart within one session", () => {
    const { posts, patches, send } = recorder();
    send("UserPromptSubmit", { prompt: "first" });
    send("UserPromptSubmit", { prompt: "second", promptId: "prompt-2" });
    send("Stop", { lastAssistantMessage: "first done" });
    expect(posts).toHaveLength(2);
    expect(patches).toEqual([expect.objectContaining({ id: posts[0]?.id })]);
  });

  it("opens a turn for tools that arrive before any prompt", () => {
    const { posts, patches, send } = recorder();
    for (const [event, details] of toolCall("exec", { command: "pwd" }, { success: true }))
      send(event, details);
    send("Stop", { lastAssistantMessage: "Done." });
    expect(posts[0]).toMatchObject({ name: "Devin", inputs: { messages: [] } });
    expect(patches.at(-1)).toMatchObject({
      id: posts[0]?.id,
      outputs: { messages: [{ role: "assistant", content: "Done." }] },
    });
  });

  it("finishes a turn after the worker restarts from its saved state", () => {
    const first = recorder();
    first.send("UserPromptSubmit", { prompt: "hi" });
    const turnId = first.posts[0]?.id;
    const second = recorder(JSON.parse(JSON.stringify(first.builder.state())));
    second.send("Stop", { lastAssistantMessage: "hello" });
    expect(second.posts).toEqual([]);
    expect(second.patches).toEqual([
      expect.objectContaining({
        id: turnId,
        outputs: { messages: [{ role: "assistant", content: "hello" }] },
      }),
    ]);
  });

  it("closes tools still running when the turn stops", () => {
    const { posts, patches, send } = recorder();
    send("PreToolUse", {
      toolName: "exec",
      toolUseId: "slow",
      toolInput: { command: "sleep 600" },
    });
    send("Stop", { lastAssistantMessage: "Stopped." });
    expect(patches.map((patch) => patch.id)).toEqual([posts[1]?.id, posts[0]?.id]);
  });
});
