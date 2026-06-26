import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";

const manifestReaders = [
  {
    file: "package.json",
    language: "JavaScript/TypeScript",
    detect: detectNodeProject,
  },
  {
    file: "pyproject.toml",
    language: "Python",
    testFramework: "pytest",
    testCommand: "pytest",
  },
  {
    file: "requirements.txt",
    language: "Python",
    testFramework: "pytest",
    testCommand: "pytest",
  },
  {
    file: "pom.xml",
    language: "Java",
    testFramework: "JUnit",
    testCommand: "mvn test",
  },
  {
    file: "build.gradle",
    language: "Java/Kotlin",
    testFramework: "JUnit",
    testCommand: "gradle test",
  },
  {
    file: "go.mod",
    language: "Go",
    testFramework: "go test",
    testCommand: "go test ./...",
  },
  {
    file: "Cargo.toml",
    language: "Rust",
    testFramework: "cargo test",
    testCommand: "cargo test",
  },
];

const testIndicators = [
  "__tests__",
  ".test.",
  ".spec.",
  "_test.",
  "tests",
  "test",
  "spec",
];

export function detectProject(cwd) {
  const root = resolve(cwd);
  const manifests = [];
  const detected = {
    root,
    language: "Unknown",
    testFramework: "Unknown",
    testCommand: "Unknown",
    packageManager: "Unknown",
    manifests,
    dependencies: [],
  };

  for (const reader of manifestReaders) {
    const path = join(root, reader.file);
    if (!existsSync(path)) {
      continue;
    }

    manifests.push(reader.file);

    if (typeof reader.detect === "function") {
      Object.assign(detected, reader.detect(path));
    } else {
      detected.language = firstKnown(detected.language, reader.language);
      detected.testFramework = firstKnown(detected.testFramework, reader.testFramework);
      detected.testCommand = firstKnown(detected.testCommand, reader.testCommand);
    }
  }

  detected.packageManager = detectPackageManager(root, detected.packageManager);
  return detected;
}

export function parseChangedFiles(diff) {
  const files = new Set();
  const lines = diff.split(/\r?\n/);

  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      const match = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      if (match) {
        files.add(match[2]);
      }
      continue;
    }

    if (line.startsWith("+++ b/")) {
      files.add(line.slice(6));
    }
  }

  return [...files].filter((file) => file && file !== "/dev/null");
}

export function findRelatedTests(cwd, changedFiles) {
  const allFiles = listFiles(cwd, {
    ignoreDirs: new Set([".git", "node_modules", "dist", "build", "coverage", ".next", "target"]),
    limit: 5000,
  });

  const testFiles = allFiles.filter(isTestFile);
  const related = new Set();

  for (const changedFile of changedFiles) {
    const changedBase = stripTestSuffix(basename(changedFile, extname(changedFile)));
    const changedDir = dirname(changedFile);

    for (const testFile of testFiles) {
      const testBase = stripTestSuffix(basename(testFile, extname(testFile)));
      const sameName = testBase === changedBase;
      const sameFolderFamily =
        dirname(testFile).includes(changedDir) || changedDir.includes(dirname(testFile));

      if (sameName || sameFolderFamily) {
        related.add(testFile);
      }
    }
  }

  return [...related].slice(0, 12);
}

export function readTextFile(path, maxChars = 20000) {
  const content = readFileSync(path, "utf8");
  if (content.length <= maxChars) {
    return content;
  }

  return `${content.slice(0, maxChars)}\n\n[TRUNCATED: file exceeded ${maxChars} characters]`;
}

export function resolvePromptOptions(options = {}) {
  const mode = options.mode ?? "balanced";

  if (!["compact", "balanced", "full"].includes(mode)) {
    throw new Error("--mode must be compact, balanced, or full.");
  }

  const defaults = {
    compact: {
      sourceChars: 4000,
      testChars: 2500,
      diffChars: 7000,
      maxSourceFiles: 4,
      maxTestFiles: 3,
      maxPromptChars: 12000,
    },
    balanced: {
      sourceChars: 12000,
      testChars: 8000,
      diffChars: 18000,
      maxSourceFiles: 8,
      maxTestFiles: 6,
      maxPromptChars: 30000,
    },
    full: {
      sourceChars: 25000,
      testChars: 20000,
      diffChars: 50000,
      maxSourceFiles: 20,
      maxTestFiles: 12,
      maxPromptChars: 90000,
    },
  }[mode];

  return {
    mode,
    ...defaults,
    maxPromptChars: parsePositiveInteger(options.maxChars, defaults.maxPromptChars, "--max-chars"),
  };
}

export function buildPrompt({
  project,
  changedFiles,
  sourceFiles,
  relatedTests,
  diff,
  strict = false,
  mode = "balanced",
  maxChars,
}) {
  const promptOptions = resolvePromptOptions({ mode, maxChars });
  const selectedSourceFiles = sourceFiles.slice(0, promptOptions.maxSourceFiles);
  const selectedRelatedTests = relatedTests.slice(0, promptOptions.maxTestFiles);
  const sourceBlock = selectedSourceFiles.length
    ? selectedSourceFiles
        .map((file) => formatFileBlock(file, promptOptions.sourceChars))
        .join("\n\n")
    : "No readable changed source files were found in the working tree.";

  const testBlock = selectedRelatedTests.length
    ? selectedRelatedTests.map((file) => formatFileBlock(file, promptOptions.testChars)).join("\n\n")
    : "No related existing tests were found.";
  const rules = mode === "compact" ? compactRules(strict) : detailedRules(strict);
  const prompt = `You are a Senior Software Engineer and QA Automation Engineer.

Generate or update regression tests for the provided Git diff using only the real project context below.

MODE: ${mode}

${rules}

PROJECT CONTEXT:
- Root: ${project.root}
- Language: ${project.language}
- Test framework: ${project.testFramework}
- Test command: ${project.testCommand}
- Package manager: ${project.packageManager}
- Manifests: ${project.manifests.length ? project.manifests.join(", ") : "none detected"}
- Relevant dependencies: ${project.dependencies.length ? project.dependencies.join(", ") : "none detected"}

CHANGED FILES:
${changedFiles.length ? changedFiles.map((file) => `- ${file}`).join("\n") : "- Unknown"}

CURRENT CHANGED SOURCE FILE CONTENT:
${sourceBlock}

RELATED EXISTING TESTS:
${testBlock}

GIT DIFF:
\`\`\`diff
${truncateText(diff.trim(), promptOptions.diffChars, "diff")}
\`\`\`

Generate the robust regression test suite now.`;

  return truncateText(prompt, promptOptions.maxPromptChars, "prompt");
}

function detectNodeProject(packageJsonPath) {
  const pkg = JSON.parse(readFileSync(packageJsonPath, "utf8"));
  const deps = {
    ...pkg.dependencies,
    ...pkg.devDependencies,
  };
  const names = Object.keys(deps);
  const scripts = pkg.scripts ?? {};
  const framework =
    pickFirst(names, ["vitest", "jest", "mocha", "ava", "tap", "node:test"]) ??
    inferFrameworkFromScript(scripts.test) ??
    "Unknown";

  return {
    language: names.includes("typescript") ? "TypeScript" : "JavaScript/TypeScript",
    testFramework: normalizeFramework(framework),
    testCommand: scripts.test ? "npm test" : inferNodeTestCommand(framework),
    dependencies: names
      .filter((name) =>
        [
          "angular",
          "@angular/core",
          "react",
          "next",
          "express",
          "nestjs",
          "@nestjs/core",
          "jsonwebtoken",
          "jose",
          "passport",
          "okta",
          "mysql",
          "mysql2",
          "pg",
          "prisma",
          "@prisma/client",
          "mongoose",
          "sequelize",
          "typeorm",
          "axios",
          "fetch",
          "supertest",
          "msw",
          "nock",
        ].some((needle) => name.includes(needle)),
      )
      .slice(0, 40),
  };
}

function detectPackageManager(root, fallback) {
  if (existsSync(join(root, "pnpm-lock.yaml"))) return "pnpm";
  if (existsSync(join(root, "yarn.lock"))) return "yarn";
  if (existsSync(join(root, "package-lock.json"))) return "npm";
  if (existsSync(join(root, "package.json"))) return "npm";
  return fallback;
}

function firstKnown(current, next) {
  return current === "Unknown" ? next : current;
}

function pickFirst(values, candidates) {
  return candidates.find((candidate) => values.includes(candidate));
}

function inferFrameworkFromScript(script = "") {
  if (script.includes("vitest")) return "vitest";
  if (script.includes("jest")) return "jest";
  if (script.includes("mocha")) return "mocha";
  if (script.includes("node --test")) return "node:test";
  return undefined;
}

function normalizeFramework(framework) {
  if (framework === "node:test") return "Node test runner";
  return framework;
}

function inferNodeTestCommand(framework) {
  if (framework === "vitest") return "npx vitest run";
  if (framework === "jest") return "npx jest";
  if (framework === "mocha") return "npx mocha";
  if (framework === "node:test") return "node --test";
  return "Unknown";
}

function listFiles(root, options, current = root, result = []) {
  if (result.length >= options.limit) {
    return result;
  }

  for (const entry of readdirSync(current, { withFileTypes: true })) {
    const absolute = join(current, entry.name);
    const rel = relative(root, absolute).replaceAll("\\", "/");

    if (entry.isDirectory()) {
      if (!options.ignoreDirs.has(entry.name)) {
        listFiles(root, options, absolute, result);
      }
      continue;
    }

    if (entry.isFile()) {
      result.push(rel);
    }
  }

  return result;
}

function isTestFile(file) {
  const normalized = file.replaceAll("\\", "/").toLowerCase();
  return testIndicators.some((indicator) => normalized.includes(indicator));
}

function stripTestSuffix(name) {
  return name.replace(/\.(test|spec)$/i, "").replace(/_test$/i, "");
}

function detailedRules(strict) {
  return `RULES:
- Detect and follow the existing test framework, style, helper APIs, mocks, fixtures, and file naming patterns.
- Cover the happy path, but prioritize regressions, errors, null/undefined values, malformed data, authorization/security boundaries, external-service failures, database failures, and numeric/string limits.
- Mock external APIs, identity providers, tokens, network calls, file systems, time, queues, and databases when they are touched by the modified code.
- Do not invent dependencies, helpers, imports, libraries, environment variables, services, or project structure.
- If existing tests are obsolete, update them instead of creating duplicate coverage.
- Prefer small, deterministic tests that can run locally without live services.
- For every generated or updated test file, use this exact format unless strict mode says otherwise:
FILE: path/to/test-file.ext
\`\`\`language
test code here
\`\`\`
${strict ? "- STRICT OUTPUT: return only the final test file code inside one Markdown code block. No prose." : ""}`;
}

function compactRules(strict) {
  return `RULES:
- Generate focused regression tests only for behavior touched by the diff.
- Prioritize edge cases, invalid input, errors, auth/security checks, and external dependency failures.
- Follow existing test style and do not invent dependencies.
- Mock external services and databases.
- Output files as:
FILE: path/to/test-file.ext
\`\`\`language
test code here
\`\`\`
${strict ? "- STRICT OUTPUT: return only one Markdown code block with code. No prose." : ""}`;
}

function formatFileBlock(file, maxChars) {
  const language = languageForFile(file.path);
  const content = truncateText(file.content.trim(), maxChars, file.path);
  return `FILE: ${file.path}
\`\`\`${language}
${content}
\`\`\``;
}

function truncateText(value, maxChars, label) {
  if (!maxChars || value.length <= maxChars) {
    return value;
  }

  return `${value.slice(0, maxChars)}\n\n[TRUNCATED: ${label} exceeded ${maxChars} characters]`;
}

function parsePositiveInteger(value, fallback, label) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }

  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${label} must be a positive integer.`);
  }

  return parsed;
}

function languageForFile(path) {
  const ext = extname(path).toLowerCase();
  const map = {
    ".js": "javascript",
    ".jsx": "jsx",
    ".ts": "typescript",
    ".tsx": "tsx",
    ".mjs": "javascript",
    ".cjs": "javascript",
    ".py": "python",
    ".java": "java",
    ".cs": "csharp",
    ".go": "go",
    ".rs": "rust",
    ".rb": "ruby",
    ".php": "php",
  };
  return map[ext] ?? "";
}
