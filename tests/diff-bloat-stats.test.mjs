import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  analyzeRepo,
  classifyFile,
  diffManifestDependencies,
  hasSuspiciousAbstractionName,
} from '../scripts/diff-bloat-stats.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = path.resolve(__dirname, '../scripts/diff-bloat-stats.mjs');

function git(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function makeTempGitRepo(setupFn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'no-bloat-test-'));
  try {
    git(dir, ['init', '-b', 'main']);
    git(dir, ['config', 'user.name', 'Test User']);
    git(dir, ['config', 'user.email', 'test@example.com']);
    git(dir, ['config', 'core.autocrlf', 'false']);
    setupFn(dir);
    return dir;
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

function writeRel(root, relPath, content) {
  const full = path.join(root, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

describe('diffManifestDependencies', () => {
  it('detects newly added package.json deps while ignoring version bumps and section moves', () => {
    const before = JSON.stringify(
      {
        name: 'demo',
        dependencies: {
          express: '^4.18.0',
          chalk: '^5.0.0',
          obsolete: '^1.0.0',
        },
        devDependencies: {
          vitest: '^1.0.0',
        },
      },
      null,
      2,
    );

    const after = JSON.stringify(
      {
        name: 'demo',
        dependencies: {
          express: '^4.19.2',
          zod: '^3.23.0',
        },
        devDependencies: {
          chalk: '^5.3.0',
          vitest: '^2.0.0',
          eslint: '^9.0.0',
        },
      },
      null,
      2,
    );

    const diff = diffManifestDependencies('package.json', before, after);
    assert.deepEqual(
      diff.added.map((d) => ({ name: d.name, section: d.section })),
      [
        { name: 'zod', section: 'dependencies' },
        { name: 'eslint', section: 'devDependencies' },
      ],
    );
    assert.deepEqual(
      diff.removed.map((d) => d.name),
      ['obsolete'],
    );
  });

  it('parses requirements.txt with PEP 503 normalization, comments, options, and extras', () => {
    const before = [
      '# Base requirements',
      '-r base.txt',
      'PyYAML==6.0',
      'requests[security]>=2.28.0',
      'my_internal_pkg==1.0.0',
    ].join('\n');

    const after = [
      '# Base requirements',
      '-r base.txt',
      '--index-url https://pypi.org/simple',
      'pyyaml==6.0.2',
      'requests[security]>=2.32.0  # bumped only',
      'my-internal-pkg==1.1.0',
      'httpx[http2]>=0.27.0',
      'pydantic>=2.7.0 ; python_version >= "3.10"',
    ].join('\n');

    const diff = diffManifestDependencies('requirements.txt', before, after);
    assert.deepEqual(
      diff.added.map((d) => d.name),
      ['httpx', 'pydantic'],
    );
    assert.equal(diff.removed.length, 0);
  });

  it('parses pyproject.toml arrays containing extras brackets and poetry dependencies', () => {
    const before = `
[project]
name = "sample"
dependencies = [
  "pydantic[email]>=2.0",
  "httpx>=0.26",
]

[tool.poetry.dependencies]
python = "^3.11"
click = "^8.1"
`;

    const after = `
[project]
name = "sample"
dependencies = [
  "pydantic[email]>=2.8", # bumped, has brackets inside string
  "httpx>=0.27",
  "tenacity>=8.2",
]

[project.optional-dependencies]
dev = ["pytest>=8.0"]

[tool.poetry.dependencies]
python = "^3.12"
click = "^8.1.7"
rich = "^13.7"
`;

    const diff = diffManifestDependencies('pyproject.toml', before, after);
    assert.deepEqual(
      diff.added.map((d) => d.name),
      ['tenacity', 'pytest', 'rich'],
    );
  });

  it('separates direct vs indirect additions in go.mod and ignores version bumps', () => {
    const before = `
module example.com/app

go 1.22

require (
	github.com/go-chi/chi/v5 v5.0.10
	golang.org/x/sys v0.18.0 // indirect
)
`;

    const after = `
module example.com/app

go 1.22

require (
	github.com/go-chi/chi/v5 v5.0.12
	github.com/google/uuid v1.6.0
	golang.org/x/sys v0.20.0 // indirect
	golang.org/x/text v0.15.0 // indirect
)

require github.com/pkg/errors v0.9.1
`;

    const diff = diffManifestDependencies('go.mod', before, after);
    assert.deepEqual(
      diff.added.map((d) => d.name),
      ['github.com/google/uuid', 'github.com/pkg/errors'],
    );
    assert.deepEqual(
      diff.indirectAdded.map((d) => d.name),
      ['golang.org/x/text'],
    );
  });

  it('parses Cargo.toml tables and subtables accurately', () => {
    const before = `
[package]
name = "demo"
version = "0.1.0"

[dependencies]
serde = "1.0.190"
`;

    const after = `
[package]
name = "demo"
version = "0.1.0"

[dependencies]
serde = "1.0.200"
anyhow = "1.0"

[dependencies.tokio]
version = "1.37"
features = ["full"]

[dev-dependencies]
insta = "1.38"
`;

    const diff = diffManifestDependencies('Cargo.toml', before, after);
    assert.deepEqual(
      diff.added.map((d) => d.name),
      ['anyhow', 'tokio', 'insta'],
    );
  });
});

describe('classification and naming heuristics', () => {
  it('classifies lockfiles, manifests, tests, docs, assets, configs, and source files', () => {
    assert.equal(classifyFile('package-lock.json'), 'lockfile');
    assert.equal(classifyFile('pnpm-lock.yaml'), 'lockfile');
    assert.equal(classifyFile('go.sum'), 'lockfile');
    assert.equal(classifyFile('package.json'), 'manifest');
    assert.equal(classifyFile('requirements-dev.txt'), 'manifest');
    assert.equal(classifyFile('tests/user.test.mjs'), 'test');
    assert.equal(classifyFile('src/user_test.go'), 'test');
    assert.equal(classifyFile('README.md'), 'docs');
    assert.equal(classifyFile('assets/logo.svg'), 'asset');
    assert.equal(classifyFile('.gitignore'), 'config');
    assert.equal(classifyFile('.antigravity-plugin/plugin.json'), 'config');
    assert.equal(classifyFile('src/users.ts'), 'source');
  });

  it('flags abstraction-heavy filenames in camelCase, PascalCase, kebab-case, and snake_case', () => {
    assert.deepEqual(hasSuspiciousAbstractionName('src/UserFactory.ts'), ['factory']);
    assert.deepEqual(hasSuspiciousAbstractionName('src/api-wrapper.mjs'), ['wrapper']);
    assert.deepEqual(hasSuspiciousAbstractionName('src/date_helper.py'), ['helper']);
    assert.deepEqual(hasSuspiciousAbstractionName('src/users.ts'), []);
  });
});

describe('analyzeRepo git integration', () => {
  it('accurately counts net lines, new files, new deps, lockfile exclusions, and signals on a feature branch', () => {
    const repo = makeTempGitRepo((dir) => {
      writeRel(
        dir,
        'package.json',
        JSON.stringify({ name: 'crud-app', dependencies: { express: '^4.18.0' } }, null, 2) + '\n',
      );
      writeRel(
        dir,
        'src/app.js',
        ['line1', 'line2', 'line3', 'line4', 'line5', 'line6'].join('\n') + '\n',
      );
      git(dir, ['add', '.']);
      git(dir, ['commit', '-m', 'init']);

      // Branch off main
      git(dir, ['checkout', '-b', 'feat/user-crud']);

      // Bump express (0 new deps) and add lodash + zod (2 new deps)
      writeRel(
        dir,
        'package.json',
        JSON.stringify(
          {
            name: 'crud-app',
            dependencies: {
              express: '^4.19.2',
              lodash: '^4.17.21',
              zod: '^3.23.0',
            },
          },
          null,
          2,
        ) + '\n',
      );

      // Lockfile with 200 lines must be excluded from net line count
      writeRel(
        dir,
        'package-lock.json',
        Array.from({ length: 200 }, (_, i) => `// lock line ${i}`).join('\n') + '\n',
      );

      // Edit src/app.js: delete 2 lines, add 5 lines -> net +3
      writeRel(
        dir,
        'src/app.js',
        ['line1', 'line2', 'line3', 'line4', 'newA', 'newB', 'newC', 'newD', 'newE'].join('\n') + '\n',
      );

      // Add tiny single-use wrapper file (10 lines)
      writeRel(
        dir,
        'src/UserFactory.js',
        [
          'export class UserFactory {',
          '  create(name) {',
          '    return { name };',
          '  }',
          '}',
        ].join('\n') + '\n',
      );

      // Add test file (4 lines)
      writeRel(
        dir,
        'tests/user.test.js',
        ['test("ok", () => {', '  return true;', '});'].join('\n') + '\n',
      );

      git(dir, ['add', '.']);
      git(dir, ['commit', '-m', 'feat: add user crud']);

      // Advance main with an unrelated commit to ensure merge-base excludes main's commits
      git(dir, ['checkout', 'main']);
      writeRel(dir, 'main-only.txt', 'unrelated1\nunrelated2\nunrelated3\n');
      git(dir, ['add', '.']);
      git(dir, ['commit', '-m', 'chore: advance main']);

      // Return to feature branch and add an untracked tiny helper file (3 lines)
      git(dir, ['checkout', 'feat/user-crud']);
      writeRel(dir, 'src/dateHelper.js', 'export const now = () => Date.now();\n');
    });

    try {
      const report = analyzeRepo({ cwd: repo });

      // package.json: +3 / -1 (net +2), src/app.js: +5 / -2 (net +3),
      // UserFactory.js: +5 / -0, tests/user.test.js: +3 / -0, dateHelper.js: +1 / -0
      // Total added = 17, deleted = 3, net = +14 (lockfile excluded, main-only.txt excluded)
      assert.equal(report.summary.addedLines, 17);
      assert.equal(report.summary.deletedLines, 3);
      assert.equal(report.summary.netAddedLines, 14);
      assert.equal(report.summary.excludedLockfiles, 1);
      assert.equal(report.summary.newFiles, 3);
      assert.equal(report.summary.newSourceFiles, 2);
      assert.equal(report.summary.newTestFiles, 1);
      assert.equal(report.summary.newDependencies, 2);
      assert.deepEqual(
        report.dependencies.added.map((d) => d.name),
        ['lodash', 'zod'],
      );

      const signalCodes = report.signals.map((s) => s.code);
      assert.ok(signalCodes.includes('unapproved-dependency'));
      assert.ok(signalCodes.includes('suspicious-abstraction-name'));
      assert.ok(signalCodes.includes('tiny-new-file'));
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it('reports negative netAddedLines when deleting bloat', () => {
    const repo = makeTempGitRepo((dir) => {
      writeRel(
        dir,
        'src/legacy.js',
        Array.from({ length: 20 }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n',
      );
      git(dir, ['add', '.']);
      git(dir, ['commit', '-m', 'init']);

      writeRel(dir, 'src/legacy.js', 'export const v0 = 0;\nexport const v1 = 1;\n');
    });

    try {
      const report = analyzeRepo({ cwd: repo });
      assert.equal(report.summary.addedLines, 0);
      assert.equal(report.summary.deletedLines, 18);
      assert.equal(report.summary.netAddedLines, -18);
      assert.equal(report.signals.length, 0);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it('isolates --staged from unstaged and untracked working tree changes', () => {
    const repo = makeTempGitRepo((dir) => {
      writeRel(dir, 'requirements.txt', 'requests==2.31.0\n');
      writeRel(dir, 'app.py', 'print("hi")\n');
      git(dir, ['add', '.']);
      git(dir, ['commit', '-m', 'init']);

      // Stage adding httpx to requirements.txt
      writeRel(dir, 'requirements.txt', 'requests==2.31.0\nhttpx==0.27.0\n');
      git(dir, ['add', 'requirements.txt']);

      // Unstaged modification adding boto3 + unstaged untracked file
      writeRel(dir, 'requirements.txt', 'requests==2.31.0\nhttpx==0.27.0\nboto3==1.34.0\n');
      writeRel(dir, 'extra_wrapper.py', 'def wrap(x):\n    return x\n');
    });

    try {
      const stagedReport = analyzeRepo({ cwd: repo, staged: true });
      assert.equal(stagedReport.summary.newDependencies, 1);
      assert.deepEqual(
        stagedReport.dependencies.added.map((d) => d.name),
        ['httpx'],
      );
      assert.equal(stagedReport.summary.newFiles, 0);

      const workingReport = analyzeRepo({ cwd: repo, working: true });
      assert.equal(workingReport.summary.newDependencies, 2);
      assert.deepEqual(
        workingReport.dependencies.added.map((d) => d.name),
        ['httpx', 'boto3'],
      );
      assert.equal(workingReport.summary.newFiles, 1);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it('handles unborn git repositories (zero commits) and CLI --json output cleanly', () => {
    const repo = makeTempGitRepo((dir) => {
      writeRel(dir, 'go.mod', 'module example.com/fresh\n\ngo 1.22\n\nrequire github.com/pkg/errors v0.9.1\n');
      writeRel(dir, 'main.go', 'package main\nfunc main() {}\n');
    });

    try {
      const stdout = execFileSync(process.execPath, [SCRIPT_PATH, '--cwd', repo, '--json'], {
        encoding: 'utf8',
      });
      const parsed = JSON.parse(stdout);
      assert.equal(parsed.summary.newFiles, 2);
      assert.equal(parsed.summary.netAddedLines, 7);
      assert.equal(parsed.summary.newDependencies, 1);
      assert.equal(parsed.dependencies.added[0].name, 'github.com/pkg/errors');
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });
});
