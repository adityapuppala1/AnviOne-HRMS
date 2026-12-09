// Starts the portal, employee API, candidate portal, and candidate API together
// for local development, and tears down all child trees cleanly on exit.
import { spawn, spawnSync } from "node:child_process";

const services = [
  ["api", "pnpm --filter @anvi/api dev"],
  ["portal", "pnpm --filter @anvi/portal dev"],
  ["candidate-api", "pnpm candidate:api"],
  ["candidate", "pnpm candidate:dev"],
];

const children = services.map(([, commandLine]) =>
  spawn(commandLine, { stdio: "inherit", shell: true }),
);

let shuttingDown = false;
function stop(signalOrCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.pid) continue;
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
      });
    } else {
      child.kill("SIGTERM");
    }
  }
  if (typeof signalOrCode === "number") process.exit(signalOrCode);
  process.exit(0);
}

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

for (const [name, index] of services.map(([n], i) => [n, i])) {
  children[index].on("exit", (code) => {
    if (!shuttingDown && code && code !== 0) {
      console.error(
        `\n[${name}] exited with code ${code}. Stopping all dev servers.`,
      );
      stop(code);
    }
  });
}
