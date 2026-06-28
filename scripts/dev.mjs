import { spawn } from "node:child_process";

await run("pnpm", ["run", "build"]);

const children = [
  spawn("pnpm", ["run", "dev:build"], { stdio: "inherit" }),
  spawn("pnpm", ["run", "dev:firefox"], { stdio: "inherit" }),
];

let shuttingDown = false;

for (const child of children) {
  child.on("exit", (code, signal) => {
    if (shuttingDown) return;
    shuttingDown = true;

    for (const otherChild of children) {
      if (otherChild !== child && !otherChild.killed) {
        otherChild.kill(signal ?? "SIGTERM");
      }
    }

    if (signal) {
      process.kill(process.pid, signal);
      return;
    }

    process.exit(code ?? 0);
  });
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    shuttingDown = true;

    for (const child of children) {
      if (!child.killed) child.kill(signal);
    }

    process.exit(0);
  });
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit" });

    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(
        new Error(
          `${command} ${args.join(" ")} failed with ${signal ?? `exit ${code}`}`,
        ),
      );
    });
  });
}
