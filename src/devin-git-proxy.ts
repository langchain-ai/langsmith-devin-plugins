import { getRepoUrl, parseRepoName } from "@langchain/plugins-base/git";
import {
  GIT_METADATA_KEYS,
  LEGACY_GIT_METADATA_KEYS,
  withBothGitMetadataNames,
} from "@langchain/plugins-base/metadata";
import { DEVIN_GIT_PROXY_URL } from "./constants.js";

export function withoutDevinGitProxy(
  metadata: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  const url = metadata?.[GIT_METADATA_KEYS.repositoryUrl];
  if (typeof url !== "string" || !url.startsWith(DEVIN_GIT_PROXY_URL)) return metadata;
  const realUrl = `https://${url.slice(DEVIN_GIT_PROXY_URL.length)}`;
  const repository = parseRepoName(realUrl);
  if (repository === undefined) return metadata;
  const unwrapped: Record<string, unknown> = { ...metadata };
  for (const role of ["repository", "provider", "repositoryUrl"] as const) {
    delete unwrapped[GIT_METADATA_KEYS[role]];
    delete unwrapped[LEGACY_GIT_METADATA_KEYS[role]];
  }
  return withBothGitMetadataNames({
    ...unwrapped,
    [GIT_METADATA_KEYS.repository]: repository.name,
    [GIT_METADATA_KEYS.provider]: repository.provider,
    [GIT_METADATA_KEYS.repositoryUrl]: getRepoUrl(repository.provider, repository.name) ?? realUrl,
  });
}
