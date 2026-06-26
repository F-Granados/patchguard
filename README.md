<div align="center">

# PatchGuard

**Turn real Git changes into AI-ready regression tests.**

[![CI](https://github.com/F-Granados/patchguard/actions/workflows/ci.yml/badge.svg)](https://github.com/F-Granados/patchguard/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-2f855a.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D18-1f6feb.svg)](package.json)
[![Status](https://img.shields.io/badge/status-MVP-f59e0b.svg)](https://github.com/F-Granados/patchguard)

`git diff` -> project context -> AI prompt -> generated tests -> apply files -> verify

</div>

---

## Overview

PatchGuard is a CLI for developers who use AI to write tests. It reads your Git diff, detects project context, finds related tests, and creates a focused prompt for generating regression tests. It can also call an OpenAI-compatible API or a local Ollama model, apply generated test files, and run your test suite.

PatchGuard works even without an AI provider: it can still generate the prompt, inspect the project, and run existing tests.

## Why It Exists

AI can write useful tests, but raw diffs usually miss the context that matters. PatchGuard packages that context so the model has a better chance of producing tests that actually fit your repository.

| Problem | PatchGuard Helps By |
| --- | --- |
| Raw diffs lack context | Adding source files, related tests, stack hints, and dependencies |
| AI prompts get too large | Supporting `compact`, `balanced`, `full`, and `--max-chars` |
| Generated tests may be unsafe to apply | Previewing writes before `--apply` |
| Tests may not run | Running the detected test command with `verify` |
| Teams use different providers | Supporting prompt-only, OpenAI-compatible APIs, and Ollama |

## Core Features

- Builds AI-ready prompts from Git diffs
- Detects language, test framework, package manager, manifests, and test command
- Finds nearby existing tests for style and mocking patterns
- Controls prompt size with `--mode` and `--max-chars`
- Supports OpenAI-compatible APIs and Ollama
- Applies generated test files from Markdown responses
- Refuses to write files outside the project
- Runs tests after applying generated files

## Quick Demo

```bash
# 1. Inspect the project
patchguard scan

# 2. Generate a compact prompt from staged changes
patchguard generate --staged --mode compact --max-chars 12000 --output prompt.md

# 3. Save your AI response as ai-tests.md, then preview file writes
patchguard apply --file ai-tests.md

# 4. Apply generated tests and run the suite
patchguard apply --file ai-tests.md --apply --verify
```

## Installation

PatchGuard is currently installed from source.

```bash
git clone https://github.com/F-Granados/patchguard.git
cd patchguard
npm install
npm link
```

Verify the command:

```bash
patchguard help
```

NPM publishing is planned. Until then, use the GitHub repository installation flow above.

## How It Works

```txt
+----------+    +--------------+    +-----------+    +---------------+
| Git diff | -> | Repo context | -> | AI prompt | -> | Test response |
+----------+    +--------------+    +-----------+    +---------------+
                                                            |
                                                            v
                                                     +--------------+
                                                     | Apply + test |
                                                     +--------------+
```

PatchGuard collects:

- Changed files from Git
- Current source content
- Related test files
- Package and dependency hints
- Detected test command
- Prompt rules for mocks, edge cases, and regression coverage

## Prompt Modes

| Mode | Best For | Token Usage |
| --- | --- | --- |
| `compact` | Small changes, low-cost provider calls | Lowest |
| `balanced` | Everyday usage | Medium |
| `full` | Risky changes or complex modules | Highest |

Examples:

```bash
patchguard generate --staged --mode compact
patchguard generate --staged --mode balanced
patchguard generate --staged --mode full
patchguard generate --staged --mode compact --max-chars 12000
```

## Commands

### Generate Prompts

```bash
patchguard generate
patchguard generate --staged
patchguard generate --untracked
patchguard generate --all
patchguard generate --branch main
patchguard generate --file changes.diff
patchguard generate --staged --output prompt.md
```

### Inspect And Verify

```bash
patchguard scan
patchguard verify
patchguard verify --test-command "npm test"
```

### Ask An AI Provider

OpenAI-compatible provider:

```bash
PATCHGUARD_API_KEY=your_key PATCHGUARD_MODEL=your_model patchguard ask --staged --output ai-tests.md
```

OpenAI environment variable:

```bash
OPENAI_API_KEY=your_key patchguard ask --staged --model your_model
```

Ollama local model:

```bash
patchguard ask --staged --provider ollama --model llama3.1 --output ai-tests.md
```

Custom OpenAI-compatible endpoint:

```bash
patchguard ask --staged --model your_model --base-url https://api.example.com/v1
```

Low-token provider call:

```bash
patchguard ask --staged --mode compact --max-chars 12000 --model your_model
```

### Apply Generated Tests

PatchGuard expects AI responses to include generated files like this:

````md
FILE: test/example.test.js
```js
import test from "node:test";
```
````

Preview writes:

```bash
patchguard apply --file ai-tests.md
```

Apply writes:

```bash
patchguard apply --file ai-tests.md --apply
```

Apply and verify:

```bash
patchguard apply --file ai-tests.md --apply --verify
```

Call a provider, apply, and verify in one flow:

```bash
patchguard ask --staged --model your_model --apply --verify
```

## Example Workflows

### Prompt-Only Workflow

```bash
git add src/auth.js
patchguard generate --staged --mode compact --output prompt.md
```

Paste `prompt.md` into your AI assistant, save the answer as `ai-tests.md`, then run:

```bash
patchguard apply --file ai-tests.md
patchguard apply --file ai-tests.md --apply --verify
```

### Provider Workflow

```bash
patchguard ask --staged --mode compact --model your_model --output ai-tests.md
patchguard apply --file ai-tests.md --apply --verify
```

### Local Ollama Workflow

```bash
patchguard ask --staged --provider ollama --model llama3.1 --output ai-tests.md
patchguard apply --file ai-tests.md --apply --verify
```

## Safety Model

PatchGuard is designed to be conservative:

- Prompt generation does not require an AI provider.
- File writes are previewed unless `--apply` is explicitly used.
- Generated files cannot be written outside the current project.
- Test execution is explicit through `verify` or `--verify`.
- Prompt size can be capped with `--max-chars`.

## Supported Detection

| Ecosystem | Detection |
| --- | --- |
| JavaScript / TypeScript | `package.json` |
| Python | `pyproject.toml`, `requirements.txt` |
| Java | `pom.xml`, `build.gradle` |
| Go | `go.mod` |
| Rust | `Cargo.toml` |

More framework-specific detection is planned.

## CLI Reference

```bash
patchguard generate [--staged] [--untracked] [--all] [--mode compact|balanced|full] [--max-chars n] [--output prompt.md]
patchguard ask [--staged] [--untracked] [--all] [--mode compact|balanced|full] [--provider openai|ollama] --model model-name [--output ai-tests.md] [--dry-run|--apply] [--verify]
patchguard apply --file ai-response.md [--apply] [--verify]
patchguard verify [--test-command "npm test"]
patchguard scan
```

## Roadmap

- NPM package publishing
- Retry failed test generations
- GitHub Action mode
- VS Code extension
- Coverage risk scoring per changed file
- More framework-specific test discovery

## License

MIT
