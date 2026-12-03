import { homedir } from "node:os";
import { resolve } from "node:path";
import { CD_PATTERN } from "../constants.js";

export function lastFolderCdInto(command: string, startingDir: string): string | undefined {
  const target = [...command.matchAll(CD_PATTERN)].at(-1)?.[1]?.replace(/^(["'])(.*)\1$/u, "$2");
  if (target === undefined || target === "-") return undefined;
  const expanded = target === "~" || target.startsWith("~/") ? homedir() + target.slice(1) : target;
  return resolve(startingDir, expanded);
}
