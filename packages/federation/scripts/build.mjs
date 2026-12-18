import { spawnSync } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const packageRoot = fileURLToPath(new URL("../", import.meta.url));
const tscJs = resolve(packageRoot, "node_modules", "typescript", "bin", "tsc");

await rm(resolve(packageRoot, "dist"), { recursive: true, force: true });
await mkdir(resolve(packageRoot, "dist"), { recursive: true });

const shared = {
  entryPoints: [resolve(packageRoot, "src/index.ts")],
  bundle: true,
  platform: "neutral",
  target: ["es2022"],
};

await build({
  ...shared,
  format: "esm",
  outfile: resolve(packageRoot, "dist/index.js"),
});

await build({
  ...shared,
  format: "cjs",
  outfile: resolve(packageRoot, "dist/index.cjs"),
});

const result = spawnSync(
  process.execPath,
  [tscJs, "--project", resolve(packageRoot, "tsconfig.json")],
  {
    cwd: packageRoot,
    stdio: "inherit",
  },
);
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
