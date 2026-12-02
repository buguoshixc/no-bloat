#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const EMPTY_TREE_SHA = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

const LOCKFILE_BASENAMES = new Set([
  'package-lock.json',
  'npm-shrinkwrap.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'go.sum',
  'cargo.lock',
  'poetry.lock',
  'uv.lock',
  'pipfile.lock',
  'gemfile.lock',
  'composer.lock',
  'podfile.lock',
  'flake.lock',
  'packages.lock.json',
]);

const SUSPICIOUS_ABSTRACTION_TOKENS = new Set([
  'abstract',
  'adapter',
  'base',
  'bridge',
  'builder',
  'delegate',
  'facade',
  'factory',
  'helper',
  'helpers',
  'manager',
  'orchestrator',
  'provider',
  'proxy',
  'service',
  'strategy',
  'util',
  'utilities',
  'utility',
  'utils',
  'wrapper',
]);

function runGit(cwd, args, { allowFailure = false } = {}) {
  try {
    return execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
      cwd,
      encoding: 'utf8',
      maxBuffer: 50 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    if (allowFailure) return null;
    const stderr = err.stderr ? String(err.stderr).trim() : err.message;
    throw new Error(`git ${args.join(' ')} failed: ${stderr}`);
  }
}

function refExists(cwd, ref) {
  return runGit(cwd, ['rev-parse', '--verify', '--quiet', ref], { allowFailure: true }) !== null;
}

export function isLockfile(filePath) {
  const base = path.posix.basename(filePath).toLowerCase();
  return (
    LOCKFILE_BASENAMES.has(base) ||
    base.endsWith('.min.js') ||
    base.endsWith('.min.css') ||
    base.endsWith('.bundle.js')
  );
}

export function isDependencyManifest(filePath) {
  const norm = filePath.replace(/\\/g, '/');
  const base = path.posix.basename(norm).toLowerCase();
  if (
    base === 'package.json' ||
    base === 'pyproject.toml' ||
    base === 'go.mod' ||
    base === 'cargo.toml'
  ) {
    return true;
  }
  if (/^requirements(?:[._-].+)?\.txt$/i.test(base)) {
    return true;
  }
  if (/(?:^|\/)requirements\/[^/]+\.txt$/i.test(norm)) {
    return true;
  }
  return false;
}

export function classifyFile(filePath) {
  const norm = filePath.replace(/\\/g, '/');
  const lower = norm.toLowerCase();
  const base = path.posix.basename(lower);

  if (isLockfile(norm)) return 'lockfile';
  if (isDependencyManifest(norm)) return 'manifest';
  if (
    /(?:^|\/)(?:test|tests|__tests__|spec|specs)\//.test(lower) ||
    /(?:\.|_)(?:test|spec)\.[^.]+$/.test(base) ||
    /^test_[^/]+\.[^.]+$/.test(base)
  ) {
    return 'test';
  }
  if (/\.(?:md|mdx|rst|adoc)$/.test(base) || base === 'license' || base.startsWith('license.')) {
    return 'docs';
  }
  if (/\.(?:svg|png|jpe?g|webp|gif|ico|bmp|avif|woff2?|ttf|eot|otf|pdf|mp3|mp4)$/.test(base)) {
    return 'asset';
  }
  if (
    base.startsWith('.') ||
    /\.(?:json|jsonc|ya?ml|toml|ini|cfg|conf|xml|properties)$/.test(base)
  ) {
    return 'config';
  }
  return 'source';
}

function normalizePep503(name) {
  return name.trim().toLowerCase().replace(/[-_.]+/g, '-');
}

function extractPythonReqName(rawLine) {
  let line = rawLine.trim();
  if (!line || line.startsWith('#')) return null;
  const inlineComment = line.indexOf(' #');
  if (inlineComment !== -1) line = line.slice(0, inlineComment).trim();
  if (!line) return null;

  // Handle editable/VCS installs with #egg=<name>
  const eggMatch = line.match(/[#&]egg=([A-Za-z0-9_.-]+)/);
  if (eggMatch) return eggMatch[1];

  // Skip pip option directives (-r, -c, --index-url, -e ., etc.)
  if (line.startsWith('-')) return null;

  // Strip environment markers, direct URLs, extras, and version specifiers
  const match = line.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)/);
  if (!match) return null;
  // Exclude local paths like ./pkg or ../pkg
  if (line.startsWith('.') || line.startsWith('/')) return null;
  return match[1];
}

function parsePackageJsonDeps(content) {
  const deps = new Map();
  if (!content || !content.trim()) return deps;
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    return deps;
  }
  const sections = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
  for (const section of sections) {
    const obj = parsed?.[section];
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) continue;
    for (const [name, version] of Object.entries(obj)) {
      if (!deps.has(name)) {
        deps.set(name, { name, section, version: String(version ?? ''), indirect: false });
      }
    }
  }
  return deps;
}

function parseRequirementsTxtDeps(content) {
  const deps = new Map();
  if (!content) return deps;

  // Join backslash line continuations
  const joined = content.replace(/\r\n/g, '\n').replace(/\\\n/g, ' ');
  for (const rawLine of joined.split('\n')) {
    const name = extractPythonReqName(rawLine);
    if (!name) continue;
    const key = normalizePep503(name);
    if (!deps.has(key)) {
      deps.set(key, { name, section: 'requirements', version: '', indirect: false });
    }
  }
  return deps;
}

function stripTomlComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '\\' && inDouble) {
      i++;
      continue;
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble) return line.slice(0, i);
  }
  return line;
}

function extractTomlStrings(text) {
  const items = [];
  const regex = /"((?:\\.|[^"\\])*)"|'([^']*)'/g;
  let match;
  while ((match = regex.exec(text)) !== null) {
    items.push(match[1] ?? match[2] ?? '');
  }
  return items;
}

function countUnquotedBracketDelta(text) {
  let inSingle = false;
  let inDouble = false;
  let delta = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\' && inDouble) {
      i++;
      continue;
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === '[') delta++;
      else if (ch === ']') delta--;
    }
  }
  return delta;
}

function parsePyprojectTomlDeps(content) {
  const deps = new Map();
  if (!content) return deps;

  const lines = content.replace(/\r\n/g, '\n').split('\n');
  let section = '';
  let collectingArrayFor = null;
  let arrayBuffer = '';
  let bracketDepth = 0;

  const flushArray = (sectionName) => {
    for (const item of extractTomlStrings(arrayBuffer)) {
      const name = extractPythonReqName(item);
      if (!name) continue;
      const key = normalizePep503(name);
      if (!deps.has(key)) {
        deps.set(key, { name, section: sectionName, version: '', indirect: false });
      }
    }
    collectingArrayFor = null;
    arrayBuffer = '';
    bracketDepth = 0;
  };

  for (const rawLine of lines) {
    const line = stripTomlComment(rawLine).trim();
    if (!line) continue;

    if (collectingArrayFor) {
      arrayBuffer += ' ' + line;
      bracketDepth += countUnquotedBracketDelta(line);
      if (bracketDepth <= 0) {
        flushArray(collectingArrayFor);
      }
      continue;
    }

    const headerMatch = line.match(/^\[([^\]]+)\]$/);
    if (headerMatch) {
      section = headerMatch[1].trim();
      continue;
    }

    const isProjectArray =
      (section === 'project' && /^dependencies\s*=\s*\[/.test(line)) ||
      ((section === 'project.optional-dependencies' || section === 'dependency-groups') &&
        /^[A-Za-z0-9_.-]+\s*=\s*\[/.test(line));

    if (isProjectArray) {
      const bracketIdx = line.indexOf('[');
      arrayBuffer = line.slice(bracketIdx);
      collectingArrayFor = section;
      bracketDepth = countUnquotedBracketDelta(arrayBuffer);
      if (bracketDepth <= 0) {
        flushArray(collectingArrayFor);
      }
      continue;
    }

    const isPoetrySection =
      section === 'tool.poetry.dependencies' ||
      section === 'tool.poetry.dev-dependencies' ||
      /^tool\.poetry\.group\.[^.]+\.dependencies$/.test(section);

    if (isPoetrySection) {
      const kvMatch = line.match(/^["']?([A-Za-z0-9_.-]+)["']?\s*=/);
      if (kvMatch) {
        const name = kvMatch[1];
        if (name.toLowerCase() === 'python') continue;
        const key = normalizePep503(name);
        if (!deps.has(key)) {
          deps.set(key, { name, section, version: '', indirect: false });
        }
      }
    }
  }

  return deps;
}

function parseGoModDeps(content) {
  const deps = new Map();
  if (!content) return deps;

  let inRequireBlock = false;
  for (const rawLine of content.replace(/\r\n/g, '\n').split('\n')) {
    const indirect = /\/\/\s*indirect\b/.test(rawLine);
    const stripped = rawLine.replace(/\/\/.*$/, '').trim();
    if (!stripped) continue;

    if (inRequireBlock) {
      if (stripped === ')') {
        inRequireBlock = false;
        continue;
      }
      const parts = stripped.split(/\s+/);
      if (parts.length >= 2) {
        const name = parts[0].replace(/^"|"$/g, '');
        const version = parts[1];
        deps.set(name, { name, section: 'require', version, indirect });
      }
      continue;
    }

    if (/^require\s*\($/.test(stripped)) {
      inRequireBlock = true;
      continue;
    }

    const singleMatch = stripped.match(/^require\s+(\S+)\s+(\S+)/);
    if (singleMatch) {
      const name = singleMatch[1].replace(/^"|"$/g, '');
      const version = singleMatch[2];
      deps.set(name, { name, section: 'require', version, indirect });
    }
  }
  return deps;
}

function parseCargoTomlDeps(content) {
  const deps = new Map();
  if (!content) return deps;

  const depTableRe = /^(?:(?:dev-|build-)?dependencies|workspace\.dependencies|target\.[^.]+\.(?:dev-|build-)?dependencies)$/;
  const depSubtableRe = /^((?:dev-|build-)?dependencies|workspace\.dependencies|target\.[^.]+\.(?:dev-|build-)?dependencies)\.([^.\s]+)$/;

  let currentDepSection = null;
  for (const rawLine of content.replace(/\r\n/g, '\n').split('\n')) {
    const line = stripTomlComment(rawLine).trim();
    if (!line) continue;

    const headerMatch = line.match(/^\[([^\]]+)\]$/);
    if (headerMatch) {
      const header = headerMatch[1].trim();
      const subMatch = header.match(depSubtableRe);
      if (subMatch) {
        const section = subMatch[1];
        const name = subMatch[2].replace(/^["']|["']$/g, '');
        if (!deps.has(name)) {
          deps.set(name, { name, section, version: '', indirect: false });
        }
        currentDepSection = null;
      } else if (depTableRe.test(header)) {
        currentDepSection = header;
      } else {
        currentDepSection = null;
      }
      continue;
    }

    if (currentDepSection) {
      const kvMatch = line.match(/^["']?([A-Za-z0-9_-]+)["']?\s*=/);
      if (kvMatch) {
        const name = kvMatch[1];
        if (!deps.has(name)) {
          deps.set(name, { name, section: currentDepSection, version: '', indirect: false });
        }
      }
    }
  }
  return deps;
}

export function parseManifestDependencies(filePath, content) {
  const norm = filePath.replace(/\\/g, '/');
  const base = path.posix.basename(norm).toLowerCase();

  if (base === 'package.json') return parsePackageJsonDeps(content);
  if (base === 'pyproject.toml') return parsePyprojectTomlDeps(content);
  if (base === 'go.mod') return parseGoModDeps(content);
  if (base === 'cargo.toml') return parseCargoTomlDeps(content);
  if (/^requirements(?:[._-].+)?\.txt$/i.test(base) || /(?:^|\/)requirements\/[^/]+\.txt$/i.test(norm)) {
    return parseRequirementsTxtDeps(content);
  }
  return new Map();
}

export function diffManifestDependencies(filePath, beforeContent, afterContent) {
  const before = parseManifestDependencies(filePath, beforeContent);
  const after = parseManifestDependencies(filePath, afterContent);

  const added = [];
  const indirectAdded = [];
  const removed = [];

  for (const [key, entry] of after.entries()) {
    if (!before.has(key)) {
      const item = { name: entry.name, manifest: filePath, section: entry.section };
      if (entry.indirect) indirectAdded.push(item);
      else added.push(item);
    }
  }

  for (const [key, entry] of before.entries()) {
    if (!after.has(key)) {
      removed.push({ name: entry.name, manifest: filePath, section: entry.section });
    }
  }

  return { added, indirectAdded, removed };
}

function parseNumstatZ(output) {
  const records = [];
  if (!output) return records;
  const parts = output.split('\0');
  let i = 0;
  while (i < parts.length) {
    const entry = parts[i];
    if (!entry) {
      i++;
      continue;
    }
    const tab1 = entry.indexOf('\t');
    const tab2 = entry.indexOf('\t', tab1 + 1);
    if (tab1 === -1 || tab2 === -1) {
      i++;
      continue;
    }
    const addedRaw = entry.slice(0, tab1);
    const deletedRaw = entry.slice(tab1 + 1, tab2);
    const pathPart = entry.slice(tab2 + 1);
    const binary = addedRaw === '-' || deletedRaw === '-';
    const added = binary ? 0 : Number.parseInt(addedRaw, 10) || 0;
    const deleted = binary ? 0 : Number.parseInt(deletedRaw, 10) || 0;

    if (pathPart === '') {
      // Rename/copy format: <added>\t<deleted>\t\0<oldPath>\0<newPath>\0
      const oldPath = parts[i + 1] ?? '';
      const newPath = parts[i + 2] ?? '';
      records.push({ path: newPath, oldPath, added, deleted, binary });
      i += 3;
    } else {
      records.push({ path: pathPart, oldPath: null, added, deleted, binary });
      i += 1;
    }
  }
  return records;
}

function parseNameStatusZ(output) {
  const statuses = new Map();
  if (!output) return statuses;
  const parts = output.split('\0');
  let i = 0;
  while (i < parts.length) {
    const statusToken = parts[i];
    if (!statusToken) {
      i++;
      continue;
    }
    const code = statusToken[0];
    if (code === 'R' || code === 'C') {
      const oldPath = parts[i + 1] ?? '';
      const newPath = parts[i + 2] ?? '';
      statuses.set(newPath, { status: code, oldPath });
      i += 3;
    } else {
      const filePath = parts[i + 1] ?? '';
      statuses.set(filePath, { status: code, oldPath: null });
      i += 2;
    }
  }
  return statuses;
}

function isBinaryBuffer(buf) {
  const limit = Math.min(buf.length, 8192);
  for (let i = 0; i < limit; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

function countLines(text) {
  if (!text) return { total: 0, nonEmpty: 0 };
  const normalized = text.replace(/\r\n/g, '\n');
  const trimmedTrailing = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
  if (trimmedTrailing === '') return { total: 0, nonEmpty: 0 };
  const lines = trimmedTrailing.split('\n');
  const nonEmpty = lines.filter((l) => l.trim().length > 0).length;
  return { total: lines.length, nonEmpty };
}

function readGitBlob(cwd, ref, filePath) {
  if (!ref || ref === EMPTY_TREE_SHA) return '';
  return runGit(cwd, ['show', `${ref}:${filePath}`], { allowFailure: true }) ?? '';
}

function readStagedBlob(cwd, filePath) {
  return runGit(cwd, ['show', `:${filePath}`], { allowFailure: true }) ?? '';
}

function readWorktreeFile(cwd, filePath) {
  const abs = path.join(cwd, filePath);
  if (!fs.existsSync(abs)) return { content: '', binary: false, exists: false };
  const stat = fs.statSync(abs);
  if (!stat.isFile()) return { content: '', binary: false, exists: false };
  const buf = fs.readFileSync(abs);
  if (isBinaryBuffer(buf)) return { content: '', binary: true, exists: true };
  return { content: buf.toString('utf8'), binary: false, exists: true };
}

function splitIdentifierTokens(filename) {
  const stem = filename.replace(/\.[^.]+$/, '');
  return stem
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function hasSuspiciousAbstractionName(filePath) {
  const base = path.posix.basename(filePath.replace(/\\/g, '/'));
  const tokens = splitIdentifierTokens(base);
  const matched = tokens.filter((t) => SUSPICIOUS_ABSTRACTION_TOKENS.has(t));
  return matched;
}

function resolveScope(cwd, options) {
  const hasHead = refExists(cwd, 'HEAD');

  if (options.staged) {
    return {
      mode: 'staged',
      baseRef: hasHead ? 'HEAD' : EMPTY_TREE_SHA,
      targetRef: null,
      includeUntracked: false,
      label: hasHead ? 'staged (HEAD..INDEX)' : 'staged (EMPTY..INDEX)',
    };
  }

  if (options.working) {
    return {
      mode: 'working',
      baseRef: hasHead ? 'HEAD' : EMPTY_TREE_SHA,
      targetRef: null,
      includeUntracked: true,
      label: hasHead ? 'working (HEAD..WORKTREE)' : 'working (EMPTY..WORKTREE)',
    };
  }

  if (options.base) {
    if (!refExists(cwd, options.base)) {
      throw new Error(`Base ref "${options.base}" does not exist in repository.`);
    }
    let compareRef = options.base;
    if (hasHead) {
      const mergeBase = runGit(cwd, ['merge-base', options.base, 'HEAD'], { allowFailure: true });
      if (mergeBase && mergeBase.trim()) compareRef = mergeBase.trim();
    }
    return {
      mode: 'base',
      baseRef: compareRef,
      targetRef: null,
      includeUntracked: true,
      label: `branch+working (${compareRef.slice(0, 8)}..WORKTREE vs ${options.base})`,
    };
  }

  // Auto scope resolution
  if (!hasHead) {
    return {
      mode: 'working',
      baseRef: EMPTY_TREE_SHA,
      targetRef: null,
      includeUntracked: true,
      label: 'unborn-working (EMPTY..WORKTREE)',
    };
  }

  const currentBranch = (
    runGit(cwd, ['symbolic-ref', '--short', 'HEAD'], { allowFailure: true }) ?? ''
  ).trim();

  const defaultCandidates = ['origin/main', 'main', 'origin/master', 'master'];
  const isDefaultBranch = currentBranch === 'main' || currentBranch === 'master';

  if (currentBranch && !isDefaultBranch) {
    for (const candidate of defaultCandidates) {
      if (!refExists(cwd, candidate)) continue;
      const mergeBase = runGit(cwd, ['merge-base', candidate, 'HEAD'], { allowFailure: true });
      if (mergeBase && mergeBase.trim()) {
        const baseSha = mergeBase.trim();
        return {
          mode: 'branch',
          baseRef: baseSha,
          targetRef: null,
          includeUntracked: true,
          label: `branch+working (${baseSha.slice(0, 8)}..WORKTREE vs ${candidate})`,
        };
      }
    }
  }

  // On default branch (or detached HEAD / no main/master): prefer uncommitted changes if present
  const porcelain = runGit(cwd, ['status', '--porcelain'], { allowFailure: true }) ?? '';
  if (porcelain.trim().length > 0) {
    return {
      mode: 'working',
      baseRef: 'HEAD',
      targetRef: null,
      includeUntracked: true,
      label: 'working (HEAD..WORKTREE)',
    };
  }

  if (refExists(cwd, 'HEAD~1')) {
    return {
      mode: 'commit',
      baseRef: 'HEAD~1',
      targetRef: 'HEAD',
      includeUntracked: false,
      label: 'last-commit (HEAD~1..HEAD)',
    };
  }

  return {
    mode: 'commit',
    baseRef: EMPTY_TREE_SHA,
    targetRef: 'HEAD',
    includeUntracked: false,
    label: 'initial-commit (EMPTY..HEAD)',
  };
}

export function detectBloatSignals({ summary, files, dependencies }) {
  const signals = [];

  if (dependencies.added.length > 0) {
    const names = dependencies.added.map((d) => `${d.name} (${d.manifest})`).join(', ');
    signals.push({
      code: 'unapproved-dependency',
      severity: 'high',
      message: `${dependencies.added.length} new direct dependency(s) added: ${names}`,
      items: dependencies.added,
    });
  }

  for (const file of files) {
    if (file.status !== 'A' || file.category !== 'source' || file.binary) continue;

    const suspiciousTokens = hasSuspiciousAbstractionName(file.path);
    if (suspiciousTokens.length > 0) {
      signals.push({
        code: 'suspicious-abstraction-name',
        severity: 'medium',
        file: file.path,
        message: `New file "${file.path}" uses abstraction-heavy naming (${suspiciousTokens.join(', ')}); verify it has >= 2-3 real callers.`,
      });
    }

    if (file.nonEmptyLines !== null && file.nonEmptyLines > 0 && file.nonEmptyLines <= 40) {
      signals.push({
        code: 'tiny-new-file',
        severity: 'medium',
        file: file.path,
        message: `New source file "${file.path}" has only ${file.nonEmptyLines} non-empty lines; check if it can be inlined into an existing file.`,
      });
    }
  }

  if (summary.newSourceFiles >= 4) {
    signals.push({
      code: 'many-new-files',
      severity: 'medium',
      message: `${summary.newSourceFiles} new source files created; inspect for unnecessary file fragmentation.`,
    });
  }

  if (
    (summary.netAddedLines >= 200 && summary.deletedLines === 0) ||
    (summary.netAddedLines >= 150 && summary.addedLines / Math.max(1, summary.deletedLines) >= 10)
  ) {
    signals.push({
      code: 'high-net-growth',
      severity: 'low',
      message: `High net line growth (+${summary.addedLines} / -${summary.deletedLines}, net +${summary.netAddedLines}); review for reusable existing code or dead branches.`,
    });
  }

  return signals;
}

export function analyzeRepo(options = {}) {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const topLevel = runGit(cwd, ['rev-parse', '--show-toplevel'], { allowFailure: true });
  if (!topLevel) {
    throw new Error(`Not inside a git repository: ${cwd}`);
  }
  const repoRoot = path.resolve(topLevel.trim());
  const scope = resolveScope(repoRoot, options);

  const diffArgsBase =
    scope.mode === 'staged'
      ? ['diff', '--cached', '--find-renames', scope.baseRef]
      : scope.mode === 'commit'
        ? ['diff', '--find-renames', scope.baseRef, scope.targetRef]
        : ['diff', '--find-renames', scope.baseRef];

  const numstatOut = runGit(repoRoot, [...diffArgsBase, '--numstat', '-z']) ?? '';
  const nameStatusOut = runGit(repoRoot, [...diffArgsBase, '--name-status', '-z']) ?? '';

  const numstatRows = parseNumstatZ(numstatOut);
  const statusMap = parseNameStatusZ(nameStatusOut);

  const files = [];
  const excludedLockfiles = [];
  const seenPaths = new Set();

  const readAfterContent = (filePath) => {
    if (scope.mode === 'staged') return readStagedBlob(repoRoot, filePath);
    if (scope.mode === 'commit') return readGitBlob(repoRoot, scope.targetRef, filePath);
    return readWorktreeFile(repoRoot, filePath).content;
  };

  for (const row of numstatRows) {
    seenPaths.add(row.path);
    const st = statusMap.get(row.path) ?? { status: 'M', oldPath: row.oldPath };
    const category = classifyFile(row.path);

    if (category === 'lockfile') {
      excludedLockfiles.push({
        path: row.path,
        status: st.status,
        added: row.added,
        deleted: row.deleted,
      });
      continue;
    }

    let nonEmptyLines = null;
    if (st.status === 'A' && !row.binary && category === 'source') {
      const content = readAfterContent(row.path);
      nonEmptyLines = countLines(content).nonEmpty;
    }

    files.push({
      path: row.path,
      oldPath: st.oldPath,
      status: st.status,
      category,
      added: row.added,
      deleted: row.deleted,
      net: row.added - row.deleted,
      binary: row.binary,
      untracked: false,
      nonEmptyLines,
    });
  }

  if (scope.includeUntracked) {
    const untrackedOut =
      runGit(repoRoot, ['ls-files', '--others', '--exclude-standard', '-z'], {
        allowFailure: true,
      }) ?? '';
    const untrackedPaths = untrackedOut.split('\0').filter(Boolean);

    for (const filePath of untrackedPaths) {
      if (seenPaths.has(filePath)) continue;
      seenPaths.add(filePath);
      const { content, binary, exists } = readWorktreeFile(repoRoot, filePath);
      if (!exists) continue;
      const lineStats = binary ? { total: 0, nonEmpty: 0 } : countLines(content);
      const category = classifyFile(filePath);

      if (category === 'lockfile') {
        excludedLockfiles.push({
          path: filePath,
          status: 'A',
          added: lineStats.total,
          deleted: 0,
        });
        continue;
      }

      files.push({
        path: filePath,
        oldPath: null,
        status: 'A',
        category,
        added: lineStats.total,
        deleted: 0,
        net: lineStats.total,
        binary,
        untracked: true,
        nonEmptyLines: category === 'source' && !binary ? lineStats.nonEmpty : null,
      });
    }
  }

  // Dependency diff across all touched dependency manifests
  const dependencies = { added: [], indirectAdded: [], removed: [] };
  for (const file of files) {
    if (!isDependencyManifest(file.path)) continue;
    const beforePath = file.oldPath ?? file.path;
    const beforeContent = file.status === 'A' ? '' : readGitBlob(repoRoot, scope.baseRef, beforePath);
    const afterContent = file.status === 'D' ? '' : readAfterContent(file.path);
    const diff = diffManifestDependencies(file.path, beforeContent, afterContent);
    dependencies.added.push(...diff.added);
    dependencies.indirectAdded.push(...diff.indirectAdded);
    dependencies.removed.push(...diff.removed);
  }

  let addedLines = 0;
  let deletedLines = 0;
  let newFiles = 0;
  let newSourceFiles = 0;
  let newTestFiles = 0;

  for (const file of files) {
    addedLines += file.added;
    deletedLines += file.deleted;
    if (file.status === 'A') {
      newFiles++;
      if (file.category === 'source') newSourceFiles++;
      else if (file.category === 'test') newTestFiles++;
    }
  }

  const summary = {
    addedLines,
    deletedLines,
    netAddedLines: addedLines - deletedLines,
    changedFiles: files.length,
    newFiles,
    newSourceFiles,
    newTestFiles,
    newDependencies: dependencies.added.length,
    indirectNewDependencies: dependencies.indirectAdded.length,
    removedDependencies: dependencies.removed.length,
    excludedLockfiles: excludedLockfiles.length,
  };

  const signals = detectBloatSignals({ summary, files, dependencies });

  return {
    repoRoot,
    scope: scope.label,
    summary,
    files,
    excludedLockfiles,
    dependencies,
    signals,
  };
}

export function formatMarkdownReport(report) {
  const { summary, dependencies, signals, excludedLockfiles } = report;
  const netSign = summary.netAddedLines >= 0 ? `+${summary.netAddedLines}` : `${summary.netAddedLines}`;
  const lines = [
    `# Diff Bloat Stats`,
    ``,
    `- **Scope**: \`${report.scope}\``,
    `- **Net Lines**: \`${netSign}\` (\`+${summary.addedLines}\` / \`-${summary.deletedLines}\`)`,
    `- **Files**: \`${summary.changedFiles}\` changed, \`${summary.newFiles}\` new (\`${summary.newSourceFiles}\` source, \`${summary.newTestFiles}\` test)`,
    `- **New Dependencies**: \`${summary.newDependencies}\` direct${summary.indirectNewDependencies > 0 ? ` (+${summary.indirectNewDependencies} indirect)` : ''}${summary.removedDependencies > 0 ? `, \`${summary.removedDependencies}\` removed` : ''}`,
  ];

  if (excludedLockfiles.length > 0) {
    lines.push(
      `- **Excluded Lockfiles**: ${excludedLockfiles.map((l) => `\`${l.path}\``).join(', ')}`,
    );
  }

  if (dependencies.added.length > 0) {
    lines.push('', '## New Direct Dependencies');
    for (const dep of dependencies.added) {
      lines.push(`- \`${dep.name}\` in \`${dep.manifest}\` (${dep.section})`);
    }
  }

  if (signals.length > 0) {
    lines.push('', '## Heuristic Bloat Signals');
    for (const sig of signals) {
      lines.push(`- **[${sig.severity.toUpperCase()} / ${sig.code}]** ${sig.message}`);
    }
  } else {
    lines.push('', 'No heuristic bloat signals triggered.');
  }

  return lines.join('\n') + '\n';
}

function parseCliArgs(argv) {
  const opts = { cwd: process.cwd(), base: null, staged: false, working: false, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--staged') opts.staged = true;
    else if (arg === '--working') opts.working = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--base') {
      opts.base = argv[++i] ?? '';
      if (!opts.base) throw new Error('--base requires a ref argument');
    } else if (arg === '--cwd') {
      opts.cwd = argv[++i] ?? '';
      if (!opts.cwd) throw new Error('--cwd requires a directory argument');
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    if (opts.help) {
      process.stdout.write(
        [
          'Usage: node diff-bloat-stats.mjs [options]',
          '',
          'Options:',
          '  --cwd <dir>     Target git repository directory (default: cwd)',
          '  --base <ref>    Compare branch + working tree against <ref>',
          '  --staged        Analyze staged changes only',
          '  --working       Analyze uncommitted changes (staged + unstaged + untracked)',
          '  --json          Output machine-readable JSON',
          '  -h, --help      Show this help message',
          '',
        ].join('\n'),
      );
      process.exit(0);
    }

    const report = analyzeRepo(opts);
    if (opts.json) {
      process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    } else {
      process.stdout.write(formatMarkdownReport(report));
    }
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exit(1);
  }
}
