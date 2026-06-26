import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  applyFileWrites,
  extractGeneratedFiles,
  formatWritePlan,
  planFileWrites,
} from "../src/apply.js";
import {
  buildOllamaRequest,
  buildOpenAICompatibleRequest,
  extractOllamaText,
  extractOpenAICompatibleText,
} from "../src/ai.js";
import {
  buildPrompt,
  detectProject,
  findRelatedTests,
  parseChangedFiles,
  resolvePromptOptions,
} from "../src/core.js";
import { resolveTestCommand, runTestCommand } from "../src/verify.js";

test("parseChangedFiles reads files from standard git diff headers", () => {
  const diff = `diff --git a/src/user.js b/src/user.js
index 123..456 100644
--- a/src/user.js
+++ b/src/user.js
@@ -1 +1 @@
-old
+new`;

  assert.deepEqual(parseChangedFiles(diff), ["src/user.js"]);
});

test("detectProject identifies Node test framework and dependencies", () => {
  const root = mkdtempSync(join(tmpdir(), "patchguard-"));
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({
      scripts: { test: "vitest run" },
      dependencies: { react: "^18.0.0", pg: "^8.0.0" },
      devDependencies: { vitest: "^1.0.0", typescript: "^5.0.0" },
    }),
  );

  const project = detectProject(root);

  assert.equal(project.language, "TypeScript");
  assert.equal(project.testFramework, "vitest");
  assert.equal(project.testCommand, "npm test");
  assert.deepEqual(project.manifests, ["package.json"]);
  assert(project.dependencies.includes("react"));
  assert(project.dependencies.includes("pg"));
});

test("findRelatedTests matches sibling test files by source basename", () => {
  const root = mkdtempSync(join(tmpdir(), "patchguard-"));
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "ticketService.js"), "export function createTicket() {}");
  writeFileSync(join(root, "src", "ticketService.test.js"), "test('works', () => {})");

  assert.deepEqual(findRelatedTests(root, ["src/ticketService.js"]), ["src/ticketService.test.js"]);
});

test("buildPrompt includes strict output instruction when requested", () => {
  const prompt = buildPrompt({
    project: {
      root: "/repo",
      language: "JavaScript",
      testFramework: "Jest",
      testCommand: "npm test",
      packageManager: "npm",
      manifests: ["package.json"],
      dependencies: ["jsonwebtoken"],
    },
    changedFiles: ["src/auth.js"],
    sourceFiles: [{ path: "src/auth.js", content: "export const ok = true;" }],
    relatedTests: [],
    diff: "diff --git a/src/auth.js b/src/auth.js",
    strict: true,
  });

  assert.match(prompt, /STRICT OUTPUT/);
  assert.match(prompt, /jsonwebtoken/);
  assert.match(prompt, /src\/auth.js/);
});

test("resolvePromptOptions applies mode defaults and max char override", () => {
  assert.equal(resolvePromptOptions({ mode: "compact" }).mode, "compact");
  assert.equal(resolvePromptOptions({ mode: "balanced", maxChars: "12345" }).maxPromptChars, 12345);
  assert.throws(() => resolvePromptOptions({ mode: "tiny" }), /compact, balanced, or full/);
  assert.throws(() => resolvePromptOptions({ maxChars: "0" }), /positive integer/);
});

test("buildPrompt respects maxChars hard limit", () => {
  const prompt = buildPrompt({
    project: {
      root: "/repo",
      language: "JavaScript",
      testFramework: "Jest",
      testCommand: "npm test",
      packageManager: "npm",
      manifests: ["package.json"],
      dependencies: [],
    },
    changedFiles: ["src/large.js"],
    sourceFiles: [{ path: "src/large.js", content: "a".repeat(2000) }],
    relatedTests: [],
    diff: "b".repeat(2000),
    mode: "compact",
    maxChars: 1000,
  });

  assert(prompt.length <= 1100);
  assert.match(prompt, /TRUNCATED: prompt exceeded 1000 characters/);
});

test("buildOpenAICompatibleRequest creates chat completion payload", () => {
  const request = buildOpenAICompatibleRequest("prompt", {
    model: "test-model",
    temperature: "0.1",
  });

  assert.equal(request.model, "test-model");
  assert.equal(request.temperature, 0.1);
  assert.equal(request.messages.at(-1).content, "prompt");
});

test("buildOllamaRequest creates non-streaming generation payload", () => {
  const request = buildOllamaRequest("prompt", {
    model: "llama-test",
  });

  assert.equal(request.model, "llama-test");
  assert.equal(request.stream, false);
  assert.equal(request.options.temperature, 0.2);
});

test("AI response extractors return generated text", () => {
  assert.equal(
    extractOpenAICompatibleText({ choices: [{ message: { content: "openai text" } }] }),
    "openai text",
  );
  assert.equal(extractOllamaText({ response: "ollama text" }), "ollama text");
});

test("extractGeneratedFiles reads FILE sections with fenced code", () => {
  const markdown = `Here are tests.

FILE: test/user.test.js
\`\`\`js
import test from "node:test";
test("works", () => {});
\`\`\`

FILE: test/auth.test.ts
\`\`\`typescript
it("rejects invalid token", () => {});
\`\`\``;

  assert.deepEqual(extractGeneratedFiles(markdown), [
    {
      path: "test/user.test.js",
      content: 'import test from "node:test";\ntest("works", () => {});',
    },
    {
      path: "test/auth.test.ts",
      content: 'it("rejects invalid token", () => {});',
    },
  ]);
});

test("planFileWrites refuses paths outside the project", () => {
  const root = mkdtempSync(join(tmpdir(), "patchguard-"));

  assert.throws(
    () => planFileWrites(root, [{ path: "../outside.test.js", content: "test" }]),
    /outside the project/,
  );
});

test("applyFileWrites creates files and returns write plan", () => {
  const root = mkdtempSync(join(tmpdir(), "patchguard-"));
  const writes = applyFileWrites(root, [{ path: "test/new.test.js", content: "test content" }]);

  assert.equal(writes[0].action, "create");
  assert.match(formatWritePlan(root, writes), /CREATE test\/new.test.js/);
});

test("resolveTestCommand uses override or detected command", () => {
  assert.equal(resolveTestCommand({ testCommand: "npm test" }), "npm test");
  assert.equal(resolveTestCommand({ testCommand: "npm test" }, "node --test"), "node --test");
});

test("resolveTestCommand fails when no command is known", () => {
  assert.throws(() => resolveTestCommand({ testCommand: "Unknown" }), /No test command detected/);
});

test("runTestCommand returns command exit status", () => {
  const root = mkdtempSync(join(tmpdir(), "patchguard-"));

  assert.equal(runTestCommand(root, "node -e \"process.exit(0)\"", { stdio: "pipe" }), 0);
  assert.equal(runTestCommand(root, "node -e \"process.exit(7)\"", { stdio: "pipe" }), 7);
});
