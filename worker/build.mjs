import { build } from "esbuild";

// Bundle the worker's own TypeScript. Node modules stay external and are loaded
// from node_modules at runtime. keepNames is off on purpose: esbuild's __name
// helper is not available inside page.evaluate callbacks in the browser.
await build({
  entryPoints: ["worker/apply.ts"],
  outfile: ".worker-build/apply.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  packages: "external",
  keepNames: false,
  sourcemap: false,
  logLevel: "info",
});
