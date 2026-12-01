import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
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
const ARCHIVE = `${EXECUTABLE}-linux-x64.tar.xz`;
const SYSTEM_PATH = "/usr/bin:/bin";

function stub(folder: string, name: string, body: string): void {
  writeFileSync(join(folder, name), `#!/bin/sh\n${body}\n`);
  chmodSync(join(folder, name), 0o755);
}

function pluginWithArchive(checksum?: string) {
  const root = mkdtempSync(join(tmpdir(), "devin-launcher-"));
  mkdirSync(join(root, "plugin/binary"), { recursive: true });
  cpSync(LAUNCHER, join(root, "plugin/binary/langsmith-tracing"));
  mkdirSync(join(root, "build"));
  stub(join(root, "build"), EXECUTABLE, 'echo "binary ran $*"');
  const archive = join(root, "plugin/binary", ARCHIVE);
  execFileSync("tar", ["-cJf", archive, "-C", join(root, "build"), EXECUTABLE]);
  const actual = createHash("sha256").update(readFileSync(archive)).digest("hex");
  writeFileSync(`${archive}.sha256`, `${checksum ?? actual}  ${ARCHIVE}\n`);
  mkdirSync(join(root, "tools"));
  stub(join(root, "tools"), "uname", '[ "$1" = "-s" ] && echo Linux || echo x86_64');
  return { root, archive };
}

function launchEnvironment(root: string) {
  return {
    PATH: `${join(root, "tools")}:${SYSTEM_PATH}`,
    HOME: root,
    PLUGIN_DATA: join(root, "data"),
  };
}

function launch(root: string) {
  return spawnSync("/bin/sh", [join(root, "plugin/binary/langsmith-tracing"), "Stop"], {
    encoding: "utf-8",
    env: launchEnvironment(root),
  });
}

function launchInBackground(root: string): Promise<string> {
  return new Promise((resolve) => {
    let output = "";
    const child = spawn("/bin/sh", [join(root, "plugin/binary/langsmith-tracing"), "Stop"], {
      env: launchEnvironment(root),
    });
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("close", () => resolve(output));
  });
}

describe("starting the hook on Devin Cloud", () => {
  it("unpacks the binary once and reuses it on later hooks", () => {
    const { root, archive } = pluginWithArchive();
    expect(launch(root).stdout).toBe("binary ran Stop\n");
    writeFileSync(archive, "no longer the archive the checksum names");
    expect(launch(root).stdout).toBe("binary ran Stop\n");
  });

  it("leaves one unpacked copy when several hooks start at once", async () => {
    const { root } = pluginWithArchive();
    const outputs = await Promise.all(Array.from({ length: 6 }, () => launchInBackground(root)));
    expect(outputs).toEqual(Array(6).fill("binary ran Stop\n"));
    const [runtime] = readdirSync(join(root, "data/runtime"));
    expect(readdirSync(join(root, "data/runtime", runtime!))).toEqual([EXECUTABLE]);
  });

  it("uses node on a Mac even when the plugin carries the Linux archive", () => {
    const { root } = pluginWithArchive();
    stub(join(root, "tools"), "uname", '[ "$1" = "-s" ] && echo Darwin || echo arm64');
    stub(join(root, "tools"), "node", 'echo "node ran $*"');
    expect(launch(root).stdout).toMatch(/^node ran .*bundle\/hooks\.js Stop\n$/u);
  });

  it("never runs an archive whose checksum does not match", () => {
    const { root } = pluginWithArchive("0".repeat(64));
    stub(join(root, "tools"), "node", 'echo "node ran $*"');
    expect(launch(root).stdout).toMatch(/^node ran .*bundle\/hooks\.js Stop\n$/u);
  });

  it("exits cleanly when there is neither a binary nor node", () => {
    const { root } = pluginWithArchive("0".repeat(64));
    const result = launch(root);
    expect(result.status).toBe(0);
    expect(result.stderr).toContain("skipping");
  });
});
