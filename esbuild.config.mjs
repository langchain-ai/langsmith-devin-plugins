import { build } from "esbuild";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf-8"));

await build({
  entryPoints: ["dist/src/hooks/dispatch.js"],
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: "bundle/hooks.js",
  external: ["node:*"],
  define: {
    __LS_INTEGRATION_VERSION__: JSON.stringify(pkg.version),
  },
});

console.log("Bundled the hooks into bundle/hooks.js");
