import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const ANTIGRAVITY_ALLOWED_KEYS = new Set([
  '$schema',
  'name',
  'displayName',
  'display_name',
  'description',
  'version',
  'disabled',
  'logo',
  'suggestedPrompts',
  'suggested_prompts',
  'skills',
  'author',
  'homepage',
  'repository',
  'license',
  'keywords',
  'extensions',
]);

const CLAUDE_ALLOWED_KEYS = new Set([
  'name',
  'version',
  'description',
  'author',
  'homepage',
  'repository',
  'license',
  'keywords',
  'userConfig',
]);

function readUtf8(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function parseFrontmatter(markdown) {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  if (!match) return null;
  const raw = match[1];
  const result = {};
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const [, key, rest] = kv;
    if (rest === '>-' || rest === '|' || rest === '>') {
      const block = [];
      while (i + 1 < lines.length && /^\s+/.test(lines[i + 1])) {
        block.push(lines[++i].trim());
      }
      result[key] = block.join(' ');
    } else if (rest === '' && i + 1 < lines.length && /^\s*-\s+/.test(lines[i + 1])) {
      const arr = [];
      while (i + 1 < lines.length && /^\s*-\s+/.test(lines[i + 1])) {
        arr.push(lines[++i].replace(/^\s*-\s+/, '').trim());
      }
      result[key] = arr;
    } else {
      result[key] = rest.replace(/^["']|["']$/g, '').trim();
    }
  }
  return result;
}

describe('Strict Plugin Validation (Antigravity v1 + Claude Code dual-publish)', () => {
  it('validates .antigravity-plugin/plugin.json strictly with zero warnings/errors', () => {
    const raw = readUtf8('.antigravity-plugin/plugin.json');
    const manifest = JSON.parse(raw);

    for (const key of Object.keys(manifest)) {
      assert.ok(ANTIGRAVITY_ALLOWED_KEYS.has(key), `Unexpected key in Antigravity plugin.json: ${key}`);
    }

    assert.equal(manifest.$schema, 'https://antigravity.google/schemas/v1/plugin.json');
    assert.match(manifest.name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.equal(manifest.name, 'no-bloat');

    assert.equal(typeof manifest.displayName, 'string');
    assert.equal(manifest.displayName, 'No Bloat');
    assert.doesNotMatch(manifest.displayName, /^(Antigravity|Gemini|Claude|Cursor)\b/i);
    assert.doesNotMatch(manifest.displayName, /\b(Plugin|MCP)$/i);

    assert.equal(typeof manifest.version, 'string');
    assert.match(manifest.version, /^\d+\.\d+\.\d+/);

    assert.equal(typeof manifest.description, 'string');
    assert.ok(
      manifest.description.length >= 120 && manifest.description.length <= 160,
      `description length must be 120-160 chars, got ${manifest.description.length}`,
    );

    assert.ok(Array.isArray(manifest.suggestedPrompts));
    assert.ok(
      manifest.suggestedPrompts.length >= 1 && manifest.suggestedPrompts.length <= 3,
      'suggestedPrompts must have 1-3 items',
    );
    for (const prompt of manifest.suggestedPrompts) {
      assert.equal(typeof prompt, 'string');
      assert.ok(prompt.trim().length > 0);
    }

    assert.equal(manifest.logo, 'assets/logo.svg');
    assert.ok(fs.existsSync(path.join(ROOT, manifest.logo)), 'logo file must exist');

    assert.ok(manifest.author, 'author must be specified');
  });

  it('validates .claude-plugin/plugin.json strictly', () => {
    const agyManifest = JSON.parse(readUtf8('.antigravity-plugin/plugin.json'));
    const claudeManifest = JSON.parse(readUtf8('.claude-plugin/plugin.json'));

    for (const key of Object.keys(claudeManifest)) {
      assert.ok(CLAUDE_ALLOWED_KEYS.has(key), `Unexpected key in Claude plugin.json: ${key}`);
    }

    assert.equal(claudeManifest.name, agyManifest.name);
    assert.equal(claudeManifest.version, agyManifest.version);
    assert.equal(claudeManifest.description, agyManifest.description);
    assert.equal(claudeManifest.license, 'MIT');
  });

  it('has no shadowed or warning-producing multi-tool root files', () => {
    const forbiddenRootEntries = [
      'plugin.json',
      'AGENTS.md',
      'GEMINI.md',
      '.mcp.json',
      'mcp.json',
      'commands',
      'hooks/hooks.json',
    ];
    for (const rel of forbiddenRootEntries) {
      assert.ok(
        !fs.existsSync(path.join(ROOT, rel)),
        `Root entry "${rel}" would emit a warning under agy plugin validate --strict`,
      );
    }
  });

  it('validates rules/AGENTS.md has no frontmatter and stays compact (<= 800 words)', () => {
    const content = readUtf8('rules/AGENTS.md');
    assert.ok(!content.startsWith('---'), 'rules/AGENTS.md must not have YAML frontmatter');
    const words = content.trim().split(/\s+/).filter(Boolean).length;
    assert.ok(words > 40 && words <= 800, `rules/AGENTS.md word count out of range: ${words}`);

    // Any named rule under rules/*.md (excluding AGENTS.md/GEMINI.md) must have string globs if present
    for (const entry of fs.readdirSync(path.join(ROOT, 'rules'))) {
      if (entry === 'AGENTS.md' || entry === 'GEMINI.md' || !entry.endsWith('.md')) continue;
      const fm = parseFrontmatter(readUtf8(path.join('rules', entry)));
      if (fm && 'globs' in fm) {
        assert.equal(typeof fm.globs, 'string', `globs in rules/${entry} must be a comma-separated string`);
      }
    }
  });

  it('validates skills/audit-bloat/SKILL.md frontmatter and bundled script path', () => {
    const content = readUtf8('skills/audit-bloat/SKILL.md');
    const fm = parseFrontmatter(content);
    assert.ok(fm, 'SKILL.md must start with YAML frontmatter');
    assert.equal(fm.name, 'audit-bloat', 'SKILL.md name must match parent directory');
    assert.equal(typeof fm.description, 'string');
    assert.ok(fm.description.length >= 20 && fm.description.length <= 1024);
    assert.ok(fs.existsSync(path.join(ROOT, 'scripts/diff-bloat-stats.mjs')));
  });

  it('validates 128x128 SVG logo, bilingual README, LICENSE, and .gitignore', () => {
    const svg = readUtf8('assets/logo.svg');
    assert.match(svg, /<svg\b[^>]*width="128"[^>]*height="128"/);
    assert.match(svg, /viewBox="0 0 128 128"/);

    const readme = readUtf8('README.md');
    assert.ok(readme.includes('No Bloat'), 'README must mention No Bloat');
    assert.ok(/[\u4e00-\u9fff]/.test(readme), 'README must include Chinese documentation');
    assert.ok(/agy plugin install/i.test(readme), 'README must include Antigravity install command');
    assert.ok(/claude plugin/i.test(readme), 'README must include Claude Code install instructions');
    assert.ok(/\/audit-bloat/.test(readme), 'README must document /audit-bloat');

    assert.ok(fs.existsSync(path.join(ROOT, 'LICENSE')));

    const gitignore = readUtf8('.gitignore');
    assert.ok(gitignore.includes('no-bloat.md'));
    assert.ok(gitignore.includes('no-bloat_prompt.md'));
  });
});
