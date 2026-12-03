import { homedir } from "node:os";
import { resolve } from "node:path";
import { CD_PATTERN } from "../constants.js";

export function lastFolderCdInto(command: string, startingDir: string): string | undefined {
  let folder: string | undefined;
  for (const match of command.matchAll(CD_PATTERN)) {
    const target = match[1]?.replace(/^(["'])(.*)\1$/u, "$2");
    if (target === undefined || target === "-") return undefined;
    const expanded =
      target === "~" || target.startsWith("~/") ? homedir() + target.slice(1) : target;
    folder = resolve(folder ?? startingDir, expanded);
  }
  return folder;
}
