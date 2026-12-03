import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRepositoryAttributor } from "@langchain/plugins-base/git";
import type { HookNote, RunPatch, RunPost } from "@langchain/plugins-base/tracer";
import { describe, expect, it } from "vitest";
import type { DevinEvent } from "../src/models.js";
import { createTranscriptBuilder } from "../src/tracer-builder.js";

const SESSION = "devin-0123456789abcdef0123456789abcdef";
const START = Date.parse("2026-12-01T21:40:00Z");

function repository(
  folder: string,
  name: string,
  branch: string,
  remote = `https://github.com/langchain-ai/${name}.git`,
): string {
  const root = join(folder, name);
  mkdirSync(join(root, "src"), { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
  git("init", "-q", "-b", branch);
  git("config", "user.name", "Devin");
  git("remote", "add", "origin", remote);
  git("-c", "user.email=devin@example.com", "commit", "-q", "--allow-empty", "-m", "start");
  return root;
}

function tracer(eventsFeed: boolean) {
  const folder = mkdtempSync(join(tmpdir(), "devin-repos-"));
  const posts: RunPost[] = [];
  const patches: RunPatch[] = [];
  const builder = createTranscriptBuilder(
    {
      sessionId: SESSION,
      savedState: undefined,
      sink: { post: (run) => posts.push(run), patch: (patch) => patches.push(patch) },
    },
    eventsFeed,
    () => createRepositoryAttributor({ githubLoginMarkerPath: join(folder, "github-login.json") }),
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
  return { folder, posts, patches, note, event };
}

const tags = (run: RunPost | RunPatch | undefined) =>
  run?.metadata && "base" in run.metadata
    ? {
        repo: run.metadata.base?.ls_git_repo,
        branch: run.metadata.base?.ls_git_branch,
      }
    : undefined;

describe("tagging Devin's runs with the repository they worked in", () => {
  it("tags each tool with its own repository and the turn with the first one it touched", () => {
    const { folder, posts, patches, note, event } = tracer(true);
    const api = repository(folder, "api", "fix-login");
    const web = repository(folder, "web", "main");
    event("initial_user_message", { message: "fix login" });
    event("shell_process_started", { command: "ls", process_id: "p1", starting_dir: folder });
    event("shell_process_started", { command: "make", process_id: "p2", starting_dir: api });
    event("multi_edit_result", { file_updates: [{ file_path: join(web, "src/app.ts") }] });
    event("status_update", { enum: "blocked" });
    note("Stop");
    note("DevinEventsSynced", { time: START + 10_000 });

    const [, outside, make, edit] = posts;
    expect(tags(outside)).toEqual({ repo: undefined, branch: undefined });
    expect(tags(make)).toEqual({ repo: "langchain-ai/api", branch: "fix-login" });
    expect(tags(edit)).toEqual({ repo: "langchain-ai/web", branch: "main" });
    expect(tags(patches.at(-1))).toEqual({ repo: "langchain-ai/api", branch: "fix-login" });
  });

  it("follows a cd inside the command, the way Devin chains its work", () => {
    const { folder, posts, event } = tracer(true);
    const api = repository(folder, "api", "fix-login");
    repository(folder, "web", "main");
    event("initial_user_message", { message: "fix login" });
    event("shell_process_started", {
      command: `ls; git clone https://github.com/langchain-ai/api ${api} && cd ${api} && git status`,
      process_id: "p1",
      starting_dir: folder,
    });
    event("shell_process_started", {
      command: `cd ${folder} && ls && cd api && make`,
      process_id: "p2",
      starting_dir: folder,
    });
    event("shell_process_started", {
      command: `cd ${api} && git log -1 && cd ../web && git log -1`,
      process_id: "p3",
      starting_dir: "/home/ubuntu",
    });
    expect(posts.slice(1).map(tags)).toEqual([
      { repo: "langchain-ai/api", branch: "fix-login" },
      { repo: "langchain-ai/api", branch: "fix-login" },
      { repo: "langchain-ai/web", branch: "main" },
    ]);
  });

  it("tags the branch Devin switched to after its first command in the repo", () => {
    const { folder, posts, patches, note, event } = tracer(true);
    const api = repository(folder, "api", "main");
    event("initial_user_message", { message: "fix login" });
    event("shell_process_started", { command: "git status", process_id: "p1", starting_dir: api });
    execFileSync("git", ["checkout", "-q", "-b", "devin/fix-login"], { cwd: api });
    event("shell_process_started", { command: "make", process_id: "p2", starting_dir: api });
    event("status_update", { enum: "blocked" });
    note("Stop");
    note("DevinEventsSynced", { time: START + 10_000 });
    expect(posts.slice(1).map(tags)).toEqual([
      { repo: "langchain-ai/api", branch: "main" },
      { repo: "langchain-ai/api", branch: "devin/fix-login" },
    ]);
    expect(tags(patches.at(-1))).toEqual({ repo: "langchain-ai/api", branch: "devin/fix-login" });
  });

  it("names the real repository behind the proxy Devin clones through", () => {
    const { folder, posts, event } = tracer(true);
    const proxied = "https://git-manager.devin.ai/proxy/github.com/langchain-ai/api.git";
    const api = repository(folder, "api", "main", proxied);
    event("initial_user_message", { message: "fix login" });
    event("shell_process_started", { command: "make", process_id: "p1", starting_dir: api });
    expect(posts[1]?.metadata).toMatchObject({
      base: {
        ls_git_repo: "langchain-ai/api",
        ls_repo_provider: "github",
        ls_git_repo_url: "https://github.com/langchain-ai/api",
        repository_name: "langchain-ai/api",
        repository_provider: "github",
        repository_url: "https://github.com/langchain-ai/api",
      },
    });
  });

  it("tags a hook-traced turn with the repository Devin was working in", () => {
    const { folder, patches, note } = tracer(false);
    const api = repository(folder, "api", "fix-login");
    note("UserPromptSubmit", { promptId: "p", prompt: "fix login", cwd: api });
    note("PreToolUse", { promptId: "p", toolName: "exec", toolUseId: "t", cwd: api });
    note("PostToolUse", { promptId: "p", toolName: "exec", toolUseId: "t", cwd: api });
    note("Stop", { promptId: "p" });
    expect(patches.map(tags)).toEqual([
      { repo: "langchain-ai/api", branch: "fix-login" },
      { repo: "langchain-ai/api", branch: "fix-login" },
    ]);
  });
});
