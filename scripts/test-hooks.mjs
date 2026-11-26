// Loaded with `node --import` before the frontend tests. Node runs the app's
// TypeScript modules directly (type stripping), but resolves imports the way
// Next.js does only with this hook: "@/..." points to the project root, and
// relative imports may omit the ".ts" extension.
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

const projectRoot = new URL("../", import.meta.url);

registerHooks({
  resolve(specifier, context, nextResolve) {
    let target = specifier;
    if (target.startsWith("@/")) {
      target = new URL(target.slice(2), projectRoot).href;
    }

    const isFileImport = target.startsWith(".") || target.startsWith("file:");
    if (isFileImport && !/\.[cm]?[jt]sx?$/.test(target)) {
      const candidate = new URL(`${target}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(candidate))) {
        target = candidate.href;
      }
    }

    return nextResolve(target, context);
  },
});
