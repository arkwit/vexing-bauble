// Starts the measuring setup of PERFORMANCE.md next to the everyday app: a
// copy of the real database, the backend on port 8001 and a production build
// of the frontend on port 3001. Stop it with Ctrl+C.
//
// Usage: node scripts/perf/serve.mjs [--fresh] [--no-build] [--dev]
//   --fresh     copy the real database again (otherwise the last copy is kept,
//               so that measurements of different packages use the same data)
//   --no-build  start the last production build instead of building first
//               (the build is refused while the everyday app runs as a
//               production build: both use .next, see buildersAndServers)
//   --dev       the development server (next dev) instead of a build; only
//               while no other next dev runs, as both would use .next/dev
//
// Then measure with scripts/perf/backend.py and scripts/perf/frontend.mjs.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

const BACKEND_PORT = 8001;
const FRONTEND_PORT = 3001;

const root = path.resolve(import.meta.dirname, "..", "..");
const backend = path.join(root, "backend");
const windows = process.platform === "win32";
const python = path.join(backend, ".venv", windows ? "Scripts/python.exe" : "bin/python");
const fastapi = path.join(backend, ".venv", windows ? "Scripts/fastapi.exe" : "bin/fastapi");
const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");

const source = process.env.VEXING_BAUBLE_DATABASE || path.join(backend, "collection.db");
const copyFolder = path.join(tmpdir(), "vexing-bauble-perf");
const copy = path.join(copyFolder, "collection.db");

const args = new Set(process.argv.slice(2));

if (!existsSync(python) || !existsSync(fastapi)) {
  console.error("backend/.venv not found. Set it up as described in README.md.");
  process.exit(1);
}

if (args.has("--fresh") || !existsSync(copy)) {
  mkdirSync(copyFolder, { recursive: true });
  console.log(`Copying ${source} to ${copy} ...`);
  // SQLite's backup API, so that changes still in the -wal file of a running
  // backend are copied too. The source is opened read-only.
  const copied = spawnSync(
    python,
    [
      "-c",
      [
        "import sqlite3, sys",
        "source = sqlite3.connect(f'file:{sys.argv[1]}?mode=ro', uri=True)",
        "target = sqlite3.connect(sys.argv[2])",
        "source.backup(target)",
        "target.close()",
        "source.close()",
      ].join("\n"),
      source,
      copy,
    ],
    { stdio: "inherit" }
  );
  if (copied.status !== 0) {
    process.exit(copied.status ?? 1);
  }
} else {
  console.log(`Using the existing copy ${copy} (--fresh copies again).`);
}

/** The command lines of the next start and next build processes of this
 * folder. A build replaces what a running production server (run_server.ps1
 * without -Dev, or another serve.mjs) serves its pages and scripts from, in
 * .next: it would answer with errors until restarted. next dev uses
 * .next/dev and is not affected. */
function buildersAndServers() {
  const listing = windows
    ? spawnSync(
        "powershell",
        [
          "-NoProfile",
          "-Command",
          "Get-CimInstance Win32_Process -Filter \"Name = 'node.exe'\" | ForEach-Object { $_.CommandLine }",
        ],
        { encoding: "utf8" }
      )
    : spawnSync("ps", ["-eo", "args="], { encoding: "utf8" });
  const folder = root.toLowerCase();
  return (listing.stdout ?? "")
    .split(/\r?\n/)
    .filter(
      (line) =>
        line.toLowerCase().includes(folder) &&
        /[\\/]next[\\/]dist[\\/]bin[\\/]next"?\s+(start|build)\b/.test(line)
    );
}

const dev = args.has("--dev");
if (!dev && !args.has("--no-build")) {
  const running = buildersAndServers();
  if (running.length > 0) {
    console.error(
      "A production server or build of this folder is running, and a new build would break it:\n" +
        running.map((line) => `  ${line.trim()}`).join("\n") +
        "\nStop it first (run_server.ps1: Ctrl+C), or start the last build with --no-build."
    );
    process.exit(1);
  }
  // run_server.ps1 starts a build as it is if it was made from the files
  // there are now (build-inputs.txt); this one may fail halfway, so it has
  // run_server.ps1 build anew.
  rmSync(path.join(root, ".next", "build-inputs.txt"), { force: true });
  // Prerendering stops at the first backend fetch, but the URL has to be set
  // to get there (as in .github/workflows/build-pi.yml).
  const built = spawnSync(process.execPath, [nextBin, "build"], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, BACKEND_URL: `http://127.0.0.1:${BACKEND_PORT}` },
  });
  if (built.status !== 0) {
    process.exit(built.status ?? 1);
  }
}

const servers = [
  spawn(fastapi, ["run", "--host", "127.0.0.1", "--port", String(BACKEND_PORT)], {
    cwd: backend,
    stdio: "inherit",
    env: {
      ...process.env,
      VEXING_BAUBLE_DATABASE: copy,
      // No catalog sync while measuring: it would write to the database.
      VEXING_BAUBLE_CATALOG_SYNC: "off",
    },
  }),
  spawn(process.execPath, [nextBin, dev ? "dev" : "start", "-p", String(FRONTEND_PORT)], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, BACKEND_URL: `http://127.0.0.1:${BACKEND_PORT}` },
  }),
];

function stop() {
  for (const server of servers) {
    if (server.exitCode === null) {
      if (windows) {
        // fastapi.exe starts Python as a child process; end the whole tree.
        spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore" });
      } else {
        server.kill();
      }
    }
  }
}

process.on("SIGINT", () => {
  stop();
  process.exit(0);
});
for (const server of servers) {
  server.on("exit", () => {
    console.error("A server stopped on its own; stopping the other one.");
    stop();
    process.exit(1);
  });
}

// Waits for the port only: a request to the frontend would warm it up and
// spoil the first measured page load.
async function waitForPort(port) {
  for (;;) {
    const open = await new Promise((resolve) => {
      const socket = net.connect(port, "127.0.0.1");
      socket.once("connect", () => {
        socket.end();
        resolve(true);
      });
      socket.once("error", () => resolve(false));
    });
    if (open) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

await Promise.all([waitForPort(BACKEND_PORT), waitForPort(FRONTEND_PORT)]);
console.log(
  `\nReady. Frontend: http://localhost:${FRONTEND_PORT}   Backend: http://127.0.0.1:${BACKEND_PORT}` +
    `\nDatabase: ${copy}\nPress Ctrl+C to stop.`
);
