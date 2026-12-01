import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = new URL("../", import.meta.url);
const settings = JSON.parse(readFileSync(new URL("binary.config.json", root), "utf-8"));
const plugin = JSON.parse(readFileSync(new URL(settings.build.versionFile, root), "utf-8"));
const binary = fileURLToPath(
  new URL(`${settings.build.outputDirectory}/${settings.executableName}`, root),
);
const built = existsSync(binary);

if (!built && process.env.CI) {
  throw new Error(`Expected 'pnpm build:binary' to have produced ${binary}`);
}

describe.skipIf(!built)("the built binary", () => {
  it("reports the version in the plugin manifest", () => {
    expect(execFileSync(binary, ["--version"], { encoding: "utf-8" }).trim()).toBe(plugin.version);
  });

  it("answers a hook and exits cleanly", () => {
    const result = spawnSync(binary, ["Stop"], { input: "{}", encoding: "utf-8" });
    expect(result.status).toBe(0);
  });
});
