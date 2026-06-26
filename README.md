# PatchGuard

AI-ready regression test generation from your real Git changes.

PatchGuard is a small CLI that inspects a repository, reads your Git diff, collects nearby test context, and builds a focused prompt for generating regression tests with an AI coding assistant. It can also call an OpenAI-compatible provider or Ollama, apply generated test files, and run your test suite.

## Why PatchGuard?

AI can write useful tests, but raw diffs usually are not enough context. PatchGuard gives the model the details it needs while helping you control token usage.

It can detect:

- Project language and test framework
- Package manager and manifests
- Relevant dependencies
- Changed files
- Current source content
- Related existing tests
- Test command to verify the result

## What It Does

```txt
Git diff -> project context -> AI-ready prompt -> generated tests -> apply files -> run tests
```

You can use PatchGuard in two ways:

- Without AI: generate a structured prompt and run existing tests.
- With AI: send the prompt to OpenAI-compatible APIs or Ollama, then apply and verify generated tests.

## Installation

From source:

```bash
git clone https://github.com/F-Granados/patchguard.git
cd patchguard
npm install
npm link
```

After `npm link`, use:

```bash
patchguard help
```

NPM package publishing is planned. Until then, install from the repository.

## Quick Start

Inspect the current project:

```bash
patchguard scan
```

Generate a prompt from staged changes:

```bash
patchguard generate --staged --output prompt.md
```

Generate a smaller prompt to save tokens:

```bash
patchguard generate --staged --mode compact --max-chars 12000 --output prompt.md
```

Run the detected test command:

```bash
patchguard verify
```

## Prompt Modes

PatchGuard supports three prompt sizes:

| Mode | Use Case |
| --- | --- |
| `compact` | Lowest token usage, best for small changes |
| `balanced` | Default mode, good for most work |
| `full` | More context for risky or complex changes |

Examples:

```bash
patchguard generate --staged --mode compact
patchguard generate --staged --mode balanced
patchguard generate --staged --mode full
patchguard generate --staged --max-chars 12000
```

## Common Commands

Generate from unstaged changes:

```bash
patchguard generate
```

Generate from staged changes:

```bash
patchguard generate --staged
```

Include new untracked files:

```bash
patchguard generate --untracked
```

Include unstaged, staged, and untracked changes:

```bash
patchguard generate --all
```

Generate from a branch comparison:

```bash
patchguard generate --branch main
```

Use a saved diff:

```bash
patchguard generate --file changes.diff
```

## Using AI Providers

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

## Applying Generated Tests

PatchGuard expects AI responses to include generated files in this format:

````md
FILE: test/example.test.js
```js
import test from "node:test";
```
````

Preview generated file writes:

```bash
patchguard apply --file ai-tests.md
```

Apply generated files:

```bash
patchguard apply --file ai-tests.md --apply
```

Apply and run tests:

```bash
patchguard apply --file ai-tests.md --apply --verify
```

Call a provider, apply, and verify in one flow:

```bash
patchguard ask --staged --model your_model --apply --verify
```

## Safety

PatchGuard is intentionally conservative:

- It does not require an AI provider to generate prompts.
- It refuses to write files outside the current project.
- It previews writes unless `--apply` is provided.
- It can run the detected test command after applying generated tests.
- It supports hard prompt limits with `--max-chars`.

## Supported Project Detection

Current detection includes:

- JavaScript / TypeScript via `package.json`
- Python via `pyproject.toml` or `requirements.txt`
- Java via Maven or Gradle
- Go via `go.mod`
- Rust via `Cargo.toml`

More framework-specific detection is planned.

## Example Workflow

```bash
git add src/auth.js
patchguard generate --staged --mode compact --output prompt.md
```

Paste `prompt.md` into your AI assistant, save the response as `ai-tests.md`, then run:

```bash
patchguard apply --file ai-tests.md
patchguard apply --file ai-tests.md --apply --verify
```

Or call your configured provider directly:

```bash
patchguard ask --staged --mode compact --model your_model --output ai-tests.md
patchguard apply --file ai-tests.md --apply --verify
```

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
