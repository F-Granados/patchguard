import { spawnSync } from "node:child_process";

export function resolveTestCommand(project, override) {
  const command = override?.trim() || project.testCommand;

  if (!command || command === "Unknown") {
    throw new Error("No test command detected. Use --test-command \"your test command\".");
  }

  return command;
}

export function runTestCommand(cwd, command, options = {}) {
  const result = spawnSync(command, {
    cwd,
    shell: true,
    stdio: options.stdio ?? "inherit",
    encoding: "utf8",
  });

  if (result.error) {
    throw result.error;
  }

  return result.status ?? 1;
}
