import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const HOOKS = new URL("../bundle/hooks.js", import.meta.url).pathname;
const SESSION = "devin-fedcba9876543210fedcba9876543210";
const UPLOAD_WAIT_MS = 15_000;

interface Uploaded {
  name?: string;
  outputs?: unknown;
}

const uploads: { post: Uploaded[]; patch: Uploaded[] }[] = [];
const server = createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    if (request.url === "/runs/batch") uploads.push(JSON.parse(Buffer.concat(chunks).toString()));
    response.setHeader("content-type", "application/json");
    response.end("{}");
  });
});

beforeAll(() => new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve)));
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

function hook(event: string, payload: Record<string, unknown>, data: string) {
  const { port } = server.address() as AddressInfo;
  return spawnSync(process.execPath, [HOOKS, event], {
    input: JSON.stringify({ session_id: SESSION, prompt_id: "prompt-1", ...payload }),
    encoding: "utf-8",
    env: {
      PATH: process.env.PATH,
      HOME: data,
      PLUGIN_DATA: data,
      LANGSMITH_API_KEY: "test-key",
      LANGSMITH_ENDPOINT: `http://127.0.0.1:${port}`,
    },
  });
}

describe("tracing a Devin Cloud turn end to end", () => {
  it("uploads the turn and its reply after the hooks return", async () => {
    const data = mkdtempSync(join(tmpdir(), "devin-hooks-"));
    const results = [
      hook("UserPromptSubmit", { prompt: "say hi" }, data),
      hook("Stop", { last_assistant_message: "hi" }, data),
    ];
    expect(results.map((result) => result.status)).toEqual([0, 0]);
    const deadline = Date.now() + UPLOAD_WAIT_MS;
    const reply = () =>
      uploads
        .flatMap((upload) => [...(upload.post ?? []), ...(upload.patch ?? [])])
        .find((run) => run.outputs !== undefined);
    while (reply() === undefined && Date.now() < deadline) await sleep(100);
    expect(uploads.flatMap((upload) => upload.post ?? []).map((run) => run.name)).toEqual([
      "Devin",
    ]);
    expect(reply()?.outputs).toEqual({ messages: [{ role: "assistant", content: "hi" }] });
  }, 20_000);
});
