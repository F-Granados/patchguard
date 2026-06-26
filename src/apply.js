import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

const fileHeaderPattern = /^FILE:\s*(.+?)\s*$/gim;
const codeFencePattern = /```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)```/g;

export function extractGeneratedFiles(markdown) {
  const files = [];
  const headers = [...markdown.matchAll(fileHeaderPattern)];

  for (let index = 0; index < headers.length; index += 1) {
    const header = headers[index];
    const nextHeader = headers[index + 1];
    const path = normalizeDeclaredPath(header[1]);
    const sectionStart = header.index + header[0].length;
    const sectionEnd = nextHeader?.index ?? markdown.length;
    const section = markdown.slice(sectionStart, sectionEnd);
    const code = extractFirstCodeFence(section);

    if (path && code !== null) {
      files.push({ path, content: code });
    }
  }

  return files;
}

export function planFileWrites(cwd, generatedFiles) {
  const root = resolve(cwd);

  return generatedFiles.map((file) => {
    const targetPath = resolve(root, file.path);

    if (!isPathInside(root, targetPath)) {
      throw new Error(`Refusing to write outside the project: ${file.path}`);
    }

    return {
      path: file.path,
      absolutePath: targetPath,
      action: existsSync(targetPath) ? "update" : "create",
      content: file.content,
    };
  });
}

export function applyFileWrites(cwd, generatedFiles) {
  const writes = planFileWrites(cwd, generatedFiles);

  for (const write of writes) {
    mkdirSync(dirname(write.absolutePath), { recursive: true });
    writeFileSync(write.absolutePath, write.content, "utf8");
  }

  return writes;
}

export function formatWritePlan(cwd, writes) {
  if (!writes.length) {
    return "No generated files found. Expected sections like:\nFILE: test/example.test.js\n```js\n...\n```";
  }

  return writes
    .map((write) => {
      const rel = relative(cwd, write.absolutePath).replaceAll("\\", "/");
      return `${write.action.toUpperCase()} ${rel}`;
    })
    .join("\n");
}

function extractFirstCodeFence(section) {
  codeFencePattern.lastIndex = 0;
  const match = codeFencePattern.exec(section);
  return match ? trimOneTrailingNewline(match[1]) : null;
}

function normalizeDeclaredPath(path) {
  return path.trim().replace(/^["'`]+|["'`]+$/g, "").replaceAll("\\", "/");
}

function trimOneTrailingNewline(value) {
  return value.replace(/\r?\n$/, "");
}

function isPathInside(root, targetPath) {
  const relativePath = relative(root, targetPath);
  return relativePath === "" || (!relativePath.startsWith("..") && !relativePath.startsWith("/"));
}
