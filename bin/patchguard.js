#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import {
  buildPrompt,
  detectProject,
  findRelatedTests,
  parseChangedFiles,
  readTextFile,
} from "../src/core.js";
import { askProvider } from "../src/ai.js";
import { applyFileWrites, extractGeneratedFiles, formatWritePlan, planFileWrites } from "../src/apply.js";
import { resolveTestCommand, runTestCommand } from "../src/verify.js";

const args = parseArgs(process.argv.slice(2));

if (args.help || args._[0] === "help") {
  printHelp();
  process.exit(0);
}

const command = args._[0] ?? "generate";

try {
  if (command === "scan") {
    const project = detectProject(process.cwd());
    console.log(JSON.stringify(project, null, 2));
    process.exit(0);
  }

  if (command === "verify") {
    const cwd = process.cwd();
    const commandToRun = resolveTestCommand(detectProject(cwd), args["test-command"]);
    console.log(`Running tests: ${commandToRun}`);
    process.exit(runTestCommand(cwd, commandToRun));
  }

  if (command === "apply") {
    const cwd = process.cwd();
    if (!args.file) {
      fail("apply requires --file path/to/ai-response.md.");
    }

    const answer = readFileSync(resolve(cwd, args.file), "utf8");
    const generatedFiles = extractGeneratedFiles(answer);
    const writes = args.apply
      ? applyFileWrites(cwd, generatedFiles)
      : planFileWrites(cwd, generatedFiles);

    console.log(formatWritePlan(cwd, writes));
    if (args.apply && args.verify) {
      const commandToRun = resolveTestCommand(detectProject(cwd), args["test-command"]);
      console.log(`Running tests: ${commandToRun}`);
      process.exit(runTestCommand(cwd, commandToRun));
    }
    process.exit(0);
  }

  if (!["generate", "ask"].includes(command)) {
    fail(`Unknown command: ${command}`);
  }

  const cwd = process.cwd();
  const prompt = buildPromptFromRepository(cwd, args);

  if (command === "ask") {
    const answer = await askProvider(prompt, {
      provider: args.provider ?? process.env.PATCHGUARD_PROVIDER ?? "openai",
      model: args.model ?? process.env.PATCHGUARD_MODEL,
      baseUrl: args["base-url"] ?? process.env.PATCHGUARD_BASE_URL,
      apiKeyEnv: args["api-key-env"],
      temperature: args.temperature,
    });

    if (args.apply || args["dry-run"]) {
      const generatedFiles = extractGeneratedFiles(answer);
      const writes = args.apply
        ? applyFileWrites(cwd, generatedFiles)
        : planFileWrites(cwd, generatedFiles);

      console.log(formatWritePlan(cwd, writes));

      if (args.output) {
        writeOrPrint(cwd, args.output, answer, "AI response");
      }

      if (args.apply && args.verify) {
        const commandToRun = resolveTestCommand(detectProject(cwd), args["test-command"]);
        console.log(`Running tests: ${commandToRun}`);
        process.exit(runTestCommand(cwd, commandToRun));
      }

      process.exit(0);
    }

    writeOrPrint(cwd, args.output, answer, "AI response");
    process.exit(0);
  }

  writeOrPrint(cwd, args.output, prompt, "Prompt");
} catch (error) {
  fail(error.message);
}

function buildPromptFromRepository(cwd, options) {
  const diff = getDiff(cwd, options);

  if (!diff.trim()) {
    fail("No Git diff found. Try --staged, --branch main, or --file path/to/diff.patch.");
  }

  const project = detectProject(cwd);
  const changedFiles = parseChangedFiles(diff);
  const mode = options.mode ?? "balanced";
  const readLimits = {
    compact: { source: 5000, test: 3000 },
    balanced: { source: 14000, test: 9000 },
    full: { source: 26000, test: 21000 },
  }[mode];

  if (!readLimits) {
    fail("--mode must be compact, balanced, or full.");
  }

  const sourceFiles = changedFiles
    .filter((file) => existsSync(resolve(cwd, file)))
    .map((file) => ({
      path: file,
      content: readTextFile(resolve(cwd, file), readLimits.source),
    }));

  const relatedTests = findRelatedTests(cwd, changedFiles).map((file) => ({
    path: file,
    content: readTextFile(resolve(cwd, file), readLimits.test),
  }));

  return buildPrompt({
    project,
    changedFiles,
    sourceFiles,
    relatedTests,
    diff,
    strict: Boolean(options.strict),
    mode,
    maxChars: options["max-chars"],
  });
}

function getDiff(cwd, options) {
  if (options.file) {
    return readFileSync(resolve(cwd, options.file), "utf8");
  }

  if (options.all) {
    return [
      runGit(cwd, ["diff"]),
      runGit(cwd, ["diff", "--staged"]),
      getUntrackedDiff(cwd),
    ]
      .filter(Boolean)
      .join("\n");
  }

  const gitArgs = ["diff"];

  if (options.staged) {
    gitArgs.push("--staged");
  } else if (options.branch) {
    gitArgs.push(`${options.branch}...HEAD`);
  }

  const diff = runGit(cwd, gitArgs);

  if (options.untracked) {
    return [diff, getUntrackedDiff(cwd)].filter(Boolean).join("\n");
  }

  return diff;
}

function runGit(cwd, gitArgs) {
  const result = spawnSync("git", gitArgs, {
    cwd,
    encoding: "utf8",
    shell: false,
  });

  if (result.status !== 0) {
    fail(result.stderr.trim() || "Unable to read Git diff.");
  }

  return result.stdout;
}

function getUntrackedDiff(cwd) {
  const output = runGit(cwd, ["ls-files", "--others", "--exclude-standard"]);
  const files = output
    .split(/\r?\n/)
    .map((file) => file.trim())
    .filter(Boolean);

  return files
    .map((file) => buildNewFileDiff(cwd, file))
    .filter(Boolean)
    .join("\n");
}

function buildNewFileDiff(cwd, file) {
  const absolutePath = resolve(cwd, file);

  try {
    const content = readFileSync(absolutePath, "utf8");
    if (content.includes("\u0000")) {
      return "";
    }

    const lines = content.split(/\r?\n/);
    const body = lines.map((line) => `+${line}`).join("\n");

    return `diff --git a/${file} b/${file}
new file mode 100644
--- /dev/null
+++ b/${file}
@@ -0,0 +1,${lines.length} @@
${body}`;
  } catch {
    return "";
  }
}

function parseArgs(argv) {
  const parsed = { _: [] };

  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];

    if (!value.startsWith("--")) {
      parsed._.push(value);
      continue;
    }

    const key = value.slice(2);
    const next = argv[index + 1];

    if (
      [
        "branch",
        "file",
        "output",
        "provider",
        "model",
        "base-url",
        "api-key-env",
        "temperature",
        "test-command",
        "mode",
        "max-chars",
      ].includes(key)
    ) {
      if (!next || next.startsWith("--")) {
        fail(`--${key} requires a value.`);
      }
      parsed[key] = next;
      index += 1;
    } else {
      parsed[key] = true;
    }
  }

  return parsed;
}

function printHelp() {
  console.log(`PatchGuard

Usage:
  patchguard generate [--staged] [--untracked] [--all] [--mode compact|balanced|full] [--max-chars n] [--output prompt.md]
  patchguard ask [--staged] [--untracked] [--all] [--mode compact|balanced|full] [--provider openai|ollama] --model model-name [--output ai-tests.md] [--dry-run|--apply] [--verify]
  patchguard apply --file ai-response.md [--apply] [--verify]
  patchguard verify [--test-command "npm test"]
  patchguard scan

Commands:
  generate   Build an AI-ready testing prompt from a Git diff.
  ask        Send the generated prompt to an AI provider and print or save the response.
  apply      Preview or write files from a saved AI Markdown response.
  verify     Run the detected or supplied project test command.
  scan       Print detected language, framework, manifests, and test command.

Options:
  --staged        Use staged changes: git diff --staged.
  --untracked     Include new untracked text files.
  --all           Include unstaged, staged, and untracked text files.
  --branch main   Use a branch comparison: git diff main...HEAD.
  --file path     Read a saved patch/diff file.
  --output path   Save the generated prompt to a file.
  --strict        Ask the AI to output only the final test code block.
  --mode name     Prompt size mode: compact, balanced, or full. Defaults to balanced.
  --max-chars n   Hard maximum prompt size in characters.
  --provider name openai or ollama. Defaults to PATCHGUARD_PROVIDER or openai.
  --model name    Model to use. Can also be PATCHGUARD_MODEL.
  --base-url url  OpenAI-compatible or Ollama base URL.
  --api-key-env   Environment variable containing the OpenAI-compatible API key.
  --temperature n Sampling temperature. Defaults to 0.2.
  --dry-run       Preview generated file writes from the AI response.
  --apply         Write generated files from the AI response to disk.
  --verify        Run tests after applying generated files.
  --test-command  Override the detected test command.

Environment:
  PATCHGUARD_API_KEY   API key for OpenAI-compatible providers.
  OPENAI_API_KEY       Fallback API key for provider=openai.
  PATCHGUARD_BASE_URL  Provider base URL.
  PATCHGUARD_MODEL     Default model name.
`);
}

function writeOrPrint(cwd, output, content, label) {
  if (output) {
    const outputPath = resolve(cwd, output);
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, content, "utf8");
    console.log(`${label} written to ${relative(cwd, outputPath)}`);
  } else {
    console.log(content);
  }
}

function fail(message) {
  console.error(`patchguard: ${message}`);
  process.exit(1);
}
