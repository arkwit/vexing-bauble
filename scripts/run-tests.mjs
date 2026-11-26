// Runs all test suites: `npm test`, or `npm test -- frontend` / `-- backend`.
//
// The backend tests get a throwaway database path, so even a test that forgets
// the fixture cannot touch the real collection.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const backend = path.join(root, "backend");
const python =
  process.platform === "win32"
    ? path.join(backend, ".venv", "Scripts", "python.exe")
    : path.join(backend, ".venv", "bin", "python");

const suites = [
  {
    name: "frontend",
    command: process.execPath,
    args: [
      "--import",
      "./scripts/test-hooks.mjs",
      // The project has no "type": "module"; Node detects ESM on its own.
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      "--test",
      "app/**/*.test.ts",
    ],
    cwd: root,
  },
  {
    name: "backend",
    command: python,
    args: ["-m", "unittest", "discover", "-s", "tests"],
    cwd: backend,
    missing: existsSync(python)
      ? null
      : "backend/.venv not found. Set it up as described in README.md.",
  },
];

const requested = process.argv.slice(2);
const selected = suites.filter(
  (suite) => requested.length === 0 || requested.includes(suite.name)
);
if (selected.length === 0) {
  console.error(`Unknown suite. Choose from: ${suites.map((s) => s.name).join(", ")}`);
  process.exit(2);
}

const scratch = mkdtempSync(path.join(tmpdir(), "vexing-bauble-tests-"));
const results = [];
try {
  for (const suite of selected) {
    console.log(`\n=== ${suite.name} tests ===`);
    if (suite.missing) {
      console.error(suite.missing);
      results.push([suite.name, false]);
      continue;
    }
    const run = spawnSync(suite.command, suite.args, {
      cwd: suite.cwd,
      stdio: "inherit",
      env: {
        ...process.env,
        VEXING_BAUBLE_DATABASE: path.join(scratch, "collection.db"),
      },
    });
    results.push([suite.name, run.status === 0]);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

console.log("");
for (const [name, passed] of results) {
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}`);
}
process.exit(results.every(([, passed]) => passed) ? 0 : 1);
