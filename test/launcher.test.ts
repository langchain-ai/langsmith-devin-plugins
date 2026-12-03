import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const LAUNCHER = new URL("../binary/langsmith-tracing", import.meta.url).pathname;
const EXECUTABLE = "langsmith-devin-tracing";
const MAC_ARCHIVE = `${EXECUTABLE}.tar.xz`;
const LINUX_ARCHIVE = `${EXECUTABLE}-linux-x64.tar.xz`;
const SYSTEM_PATH = "/usr/bin:/bin";
const TEAM_REQUIREMENT = 'anchor apple generic and certificate leaf[subject.OU] = "H253X88X9F"';
const EVENT = '{"hook_event_name":"Stop"}';
const LINUX = '[ "$1" = "-s" ] && echo Linux || echo x86_64';
const MAC = '[ "$1" = "-s" ] && echo Darwin || echo arm64';

function stub(folder: string, name: string, body: string): void {
  writeFileSync(join(folder, name), `#!/bin/sh\n${body}\n`);
  chmodSync(join(folder, name), 0o755);
}

function plugin(machine: string, options: { checksum?: string; buildExit?: number } = {}) {
  const root = mkdtempSync(join(tmpdir(), "devin-launcher-"));
  const tools = join(root, "tools");
  for (const folder of ["plugin/binary", "build", "tools"]) {
    mkdirSync(join(root, folder), { recursive: true });
  }
  cpSync(LAUNCHER, join(root, "plugin/binary/langsmith-tracing"));
  stub(tools, "uname", machine);
  stub(tools, "tar", `echo unpacked >> "${join(root, "tar.log")}"; exec /usr/bin/tar "$@"`);
  stub(
    tools,
    "codesign",
    `echo "$*" >> "${join(root, "codesign.log")}"; exit \${CODESIGN_RESULT:-0}`,
  );
  for (const [system, name] of [
    ["mac", MAC_ARCHIVE],
    ["linux", LINUX_ARCHIVE],
  ]) {
    stub(
      join(root, "build"),
      EXECUTABLE,
      `echo "${system} binary ran $* with $(wc -c | tr -d ' ') bytes"; exit ${options.buildExit ?? 0}`,
    );
    const archive = join(root, "plugin/binary", name!);
    execFileSync("/usr/bin/tar", ["-cJf", archive, "-C", join(root, "build"), EXECUTABLE]);
    const actual = createHash("sha256").update(readFileSync(archive)).digest("hex");
    writeFileSync(`${archive}.sha256`, `${options.checksum ?? actual}  ${name}\n`);
  }
  return { root, tools };
}

function withNode(tools: string) {
  stub(tools, "node", "echo \"node ran $* with $(wc -c | tr -d ' ') bytes\"");
}

function environment(root: string, extra: Record<string, string> = {}) {
  return {
    PATH: `${join(root, "tools")}:${SYSTEM_PATH}`,
    HOME: root,
    PLUGIN_DATA: join(root, "data"),
    ...extra,
  };
}

function launch(root: string, extra: Record<string, string> = {}) {
  return spawnSync(join(root, "plugin/binary/langsmith-tracing"), ["Stop"], {
    encoding: "utf-8",
    input: EVENT,
    env: environment(root, extra),
  });
}

function launchInBackground(root: string): Promise<string> {
  return new Promise((resolve) => {
    let output = "";
    const child = spawn(join(root, "plugin/binary/langsmith-tracing"), ["Stop"], {
      env: environment(root),
    });
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stdin.end(EVENT);
    child.on("close", () => resolve(output));
  });
}

const unpacks = (root: string) =>
  existsSync(join(root, "tar.log"))
    ? readFileSync(join(root, "tar.log"), "utf-8").split("\n").length - 1
    : 0;
const ran = (system: string) => `${system} binary ran Stop with ${EVENT.length} bytes\n`;
const ranNode = /^node ran .*bundle\/hooks\.js Stop with 26 bytes\n$/u;

describe("starting a hook from the compressed build", () => {
  it("unpacks the Linux build once on x64 Linux and reuses it on later hooks", () => {
    const { root } = plugin(LINUX);
    expect(launch(root).stdout).toBe(ran("linux"));
    expect(launch(root).stdout).toBe(ran("linux"));
    expect(unpacks(root)).toBe(1);
    expect(existsSync(join(root, "codesign.log"))).toBe(false);
  });

  it("unpacks the Mac build on a Mac and only runs it once Apple says our team signed it", () => {
    const { root } = plugin(MAC);
    expect(launch(root).stdout).toBe(ran("mac"));
    expect(readFileSync(join(root, "codesign.log"), "utf-8")).toContain(`-R=${TEAM_REQUIREMENT}`);
  });

  it("runs node rather than a Mac build someone else signed, and stops unpacking it", () => {
    const { root, tools } = plugin(MAC);
    withNode(tools);
    expect(launch(root, { CODESIGN_RESULT: "3" }).stdout).toMatch(ranNode);
    const later = launch(root);
    expect(later.stdout).toMatch(ranNode);
    expect(later.stderr).toContain("refused");
    expect(unpacks(root)).toBe(1);
  });

  it("never runs a Linux build whose checksum does not match", () => {
    const { root, tools } = plugin(LINUX, { checksum: "0".repeat(64) });
    withNode(tools);
    expect(launch(root).stdout).toMatch(ranNode);
  });

  it("runs node on a machine with no build, like ARM Linux", () => {
    const { root, tools } = plugin('[ "$1" = "-s" ] && echo Linux || echo aarch64');
    withNode(tools);
    expect(launch(root).stdout).toMatch(ranNode);
    expect(unpacks(root)).toBe(0);
  });

  it("hands node the same event when the build cannot start", () => {
    const { root, tools } = plugin(LINUX, { buildExit: 126 });
    withNode(tools);
    const [binaryLine, nodeLine] = launch(root).stdout.split(/(?<=\n)/u);
    expect(binaryLine).toBe(ran("linux"));
    expect(nodeLine).toMatch(ranNode);
    expect(launch(root).stdout).toMatch(ranNode);
  });

  it("leaves one unpacked copy when several hooks start at once", async () => {
    const { root } = plugin(LINUX);
    const outputs = await Promise.all(Array.from({ length: 6 }, () => launchInBackground(root)));
    expect(outputs).toEqual(Array(6).fill(ran("linux")));
    expect(unpacks(root)).toBe(1);
    expect(readdirSync(join(root, "data/runtime"))).toEqual([`${EXECUTABLE}-0.1.0`]);
  });

  it("does not unpack again when another hook finished just before it claimed the unpack", () => {
    const { root, tools } = plugin(LINUX);
    const build = join(root, "data/runtime", `${EXECUTABLE}-0.1.0`);
    stub(
      tools,
      "ln",
      `mkdir -p "${join(root, "data/runtime")}"; cp "${join(root, "build", EXECUTABLE)}" "${build}"; exec /bin/ln "$@"`,
    );
    expect(launch(root).stdout).toBe(ran("linux"));
    expect(unpacks(root)).toBe(0);
  });

  it("exits cleanly when there is neither a build nor node", () => {
    const { root } = plugin(LINUX, { checksum: "0".repeat(64) });
    const result = launch(root);
    expect(result.status).toBe(0);
    expect(result.stderr).toContain("skipping");
  });
});
