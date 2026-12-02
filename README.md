<p align="center">
  <img src="assets/logo.svg" width="96" height="96" alt="No Bloat logo" />
</p>

<h1 align="center">No Bloat (<code>no-bloat</code>)</h1>

<p align="center">
  <strong>Minimalist engineering discipline for AI coding agents — dual-published for Antigravity &amp; Claude Code.</strong><br />
  强约束 AI 编程代理优先删代码与复用现有实现，拒绝单次调用抽象层与多余依赖（Antigravity + Claude Code 双端插件）。
</p>

<p align="center">
  <a href="#english">English</a> · <a href="#中文说明">中文说明</a>
</p>

---

## English

### Why No Bloat?

AI coding agents naturally over-engineer: a simple CRUD feature turns into five new files, single-use `Factory` / `Wrapper` / `Helper` layers, two unasked-for npm packages, and drive-by formatting diffs across untouched code.

**No Bloat** enforces lightweight, zero-overhead minimalist discipline without runtime hooks or external dependencies:

1. **Always-On Engineering Restraint (`rules/AGENTS.md`)** — Ultra-compact (~265 words) permanent rule:
   - Delete and reuse existing code before adding anything new; prefer editing existing files.
   - **Rule of Three**: inline single-use logic; never extract a class, factory, interface, wrapper, adapter, or helper file for a single call site.
   - **Ask Before Adding Dependencies**: check stdlib and existing dependencies first; pause and ask for explicit approval before adding packages to `package.json`, `requirements.txt`, `pyproject.toml`, `go.mod`, or `Cargo.toml`.
   - **Minimal Diff Hygiene**: no drive-by reformatting, obvious comments, or gratuitous type gymnastics on untouched code.
2. **Diff Bloat Auditor (`/audit-bloat` + `scripts/diff-bloat-stats.mjs`)**:
   - Scans your branch or uncommitted git diff for **net added lines**, **new files**, **brand-new direct dependencies** (distinguishing new packages from version bumps across JS/TS, Python, Go, and Rust, while excluding lockfile noise), and **heuristic bloat signals** (tiny new files, abstraction-heavy names like `*Factory*`, `*Wrapper*`, `*Helper*`).
   - Guides the agent to inspect the actual diff and produce a read-only **Slim-Down Checklist** with a Before vs. After projection table and directly executable simplification actions.
   - Never modifies files unless you confirm items (or explicitly invoke `/audit-bloat --apply` / `--fix`), then re-runs the analyzer to verify actual before/after savings.

### Scope Boundaries

| Included | Explicitly Out of Scope |
| :--- | :--- |
| Always-on minimalist coding rules (`rules/AGENTS.md`) | Language-specific compiler-level micro-optimizations (e.g., Rust/Go low-level tuning) |
| `/audit-bloat` diff review skill (`skills/audit-bloat/SKILL.md`) | Runtime `hooks.json` interception (kept zero-hook & zero-overhead by design) |
| Zero-dep multi-ecosystem diff stats CLI (`scripts/diff-bloat-stats.mjs`) | Opinionated code formatters or linter rule sets |

### Installation

#### Antigravity

```bash
# Install directly from GitHub (Antigravity CLI)
agy plugin install https://github.com/buguoshixc/no-bloat

# Or clone and install locally
git clone https://github.com/buguoshixc/no-bloat.git
agy plugin install ./no-bloat

# Or copy directly into your Antigravity global plugins directory
# macOS / Linux: ~/.gemini/config/plugins/no-bloat
# Windows:       %USERPROFILE%\.gemini\config\plugins\no-bloat
```

You can also install per-workspace by placing the folder under `.agents/plugins/no-bloat`.

#### Claude Code

```bash
# Clone, validate, or load locally with Claude Code
git clone https://github.com/buguoshixc/no-bloat.git
claude plugin validate ./no-bloat
claude --plugin-dir ./no-bloat

# Or add/install via Claude Code's plugin manager
claude plugin install no-bloat
```

> **Tip for Claude Code users:** `/audit-bloat` loads automatically from `skills/audit-bloat/SKILL.md`. If you also want `rules/AGENTS.md` active on every turn inside a Claude Code project, import it in your project's `CLAUDE.md` (e.g., `@path/to/no-bloat/rules/AGENTS.md`).

### Usage & Acceptance Example

#### 1. Run `/audit-bloat` in Chat

```text
/audit-bloat
/audit-bloat --staged
/audit-bloat --base main
```

#### 2. Example Acceptance Comparison (Typical CRUD Feature)

Given a standard task (*"Add a `/users/:id` archive endpoint"*):

| Metric | Without `no-bloat` | With `no-bloat` + `/audit-bloat` | Delta |
| :--- | ---: | ---: | ---: |
| New Files | `4` (`UserArchiveFactory.ts`, `ArchiveAdapter.ts`, `dateHelper.ts`, `archive.test.ts`) | `1` (`archive.test.ts`, logic added to existing `routes/users.ts`) | `-3 files` |
| Net Added Lines | `+168` (`+170 / -2`) | `+44` (`+46 / -2`) | `-124 lines` |
| New Dependencies | `2` (`lodash`, `dayjs`) | `0` (native `Date.prototype.toISOString`) | `-2 deps` |

Sample `/audit-bloat` checklist output:

```markdown
### Slim-Down Checklist

| # | Location | Category | Why It Is Bloat | Executable Action | Est. Lines Saved |
| :- | :--- | :--- | :--- | :--- | -: |
| #1 | `src/UserArchiveFactory.ts:1-38` | Redundant Abstraction | Single caller in `routes/users.ts:42` | Inline 6-line object literal into `routes/users.ts` and delete file | `-32` |
| #2 | `src/dateHelper.ts:1-14` | Unnecessary New File | 1-line wrapper over `dayjs()` | Replace with `new Date().toISOString()` and delete file | `-14` |
| #3 | `package.json:14-15` | Unapproved Dependency | `lodash` & `dayjs` replaceable with stdlib | Remove both dependencies and update imports | `-2 deps` |
```

#### 3. Standalone Diff Analyzer CLI

```bash
# Default: current feature branch vs main/master + uncommitted changes (Markdown)
node scripts/diff-bloat-stats.mjs

# Machine-readable JSON output
node scripts/diff-bloat-stats.mjs --json

# Specific scopes
node scripts/diff-bloat-stats.mjs --base main --json
node scripts/diff-bloat-stats.mjs --staged --json
node scripts/diff-bloat-stats.mjs --working --json
```

### Testing & Validation

Zero external packages required — runs directly on Node.js 18+:

```bash
# Run diff analyzer tests + strict dual-manifest validation tests
node --test tests/*.test.mjs

# Validate with Antigravity CLI (when agy CLI is installed)
agy plugin validate --strict .

# Validate with Claude Code CLI (when claude CLI is installed)
claude plugin validate .
```

---

## 中文说明

### 为什么需要 No Bloat？

AI 编程代理在写常见业务需求时，极易出现“过度工程化”：一个简单的 CRUD 需求动辄新增四五个文件、凭空造出只调用一次的 `Factory` / `Wrapper` / `Helper` 抽象层、顺手引入多余第三方依赖，甚至改写未改动代码的格式。

**No Bloat** 是一款零外部依赖、零运行时 Hook 开销的极简工程纪律插件，同时原生适配 **Antigravity** 与 **Claude Code**：

1. **常驻工程克制规则（`rules/AGENTS.md`）**——高密度精简英文规则（约 265 词，常驻上下文占用极低）：
   - **优先删改与复用**：先查现有实现，能复用/删除就不新增；优先修改已有文件而非新建文件。
   - **三次法则（Rule of Three）**：禁止为单次调用抽离独立类、工厂、接口、包装器或辅助文件；单次逻辑直接内联，至少 2–3 处真实复用或明确要求时再抽象。
   - **新增依赖先确认**：禁止未经明确同意修改 `package.json`、`requirements.txt`、`pyproject.toml`、`go.mod`、`Cargo.toml` 新增第三方依赖；必须先评估标准库或已有依赖，确有必要时暂停说明替代方案并等待确认。
   - **最小 Diff 洁癖**：禁止顺手格式化未改动函数，禁止写复述代码逻辑的无意义注释与多余类型体操。
2. **分支膨胀审计技能（`/audit-bloat` + `scripts/diff-bloat-stats.mjs`）**：
   - 自动统计当前分支（及未提交变更）的**净增行数**、**新增文件数**、**新增直接依赖数**（精准区分“新增依赖”与“仅升级版本”，覆盖 JS/TS、Python、Go、Rust，并自动排除 lockfile 干扰行数），同时标记超小新文件与疑似包装器命名（`*Factory*`、`*Wrapper*`、`*Helper*` 等）。
   - 指导 agent 逐项核查真实 diff，默认**只读**输出结构化**《瘦身清单》**、可直接执行的精简步骤以及**瘦身前后对比表**；仅在你回复确认（或显式传入 `--apply` / `--fix`）后才动手删除/内联，并复跑脚本验证实际瘦身收益。

### 功能边界

| 做什么 | 明确不做 |
| :--- | :--- |
| 提供高密度常驻克制规则（`rules/AGENTS.md`） | 不绑定单一语言，不做 Rust/Go 等编译器级底层微优化 |
| 提供 `/audit-bloat` 审计技能与《瘦身清单》 | 不加复杂运行时 Hook 拦截，保持零开销与双端行为一致 |
| 提供零依赖多生态 diff 统计脚本（`scripts/diff-bloat-stats.mjs`） | 不替代项目自带的代码格式化或静态 Lint 工具 |

### 安装方式

#### Antigravity

```bash
# 通过 Antigravity CLI 直接从 GitHub 安装
agy plugin install https://github.com/buguoshixc/no-bloat

# 或克隆后从本地目录安装
git clone https://github.com/buguoshixc/no-bloat.git
agy plugin install ./no-bloat

# 或直接复制到 Antigravity 全局插件目录
# macOS / Linux: ~/.gemini/config/plugins/no-bloat
# Windows:       %USERPROFILE%\.gemini\config\plugins\no-bloat
```

也可以放在单个项目根目录的 `.agents/plugins/no-bloat` 仅对当前工作区生效。

#### Claude Code

```bash
# 克隆后本地校验或直接以插件目录加载
git clone https://github.com/buguoshixc/no-bloat.git
claude plugin validate ./no-bloat
claude --plugin-dir ./no-bloat

# 或通过插件管理器安装
claude plugin install no-bloat
```

> **Claude Code 使用提示**：`/audit-bloat` 会直接从 `skills/audit-bloat/SKILL.md` 加载。如果你希望在 Claude Code 项目中也让 `rules/AGENTS.md` 每轮常驻生效，可在项目 `CLAUDE.md` 中引用它（如 `@path/to/no-bloat/rules/AGENTS.md`）。

### 验收示例（常见 CRUD 需求对比）

以常见需求「新增 `/users/:id` 归档接口」为例：

| 指标 | 未启用 `no-bloat` | 启用 `no-bloat` + `/audit-bloat` | 变化 |
| :--- | ---: | ---: | ---: |
| 新增文件数 | `4`（`UserArchiveFactory.ts`、`ArchiveAdapter.ts`、`dateHelper.ts`、`archive.test.ts`） | `1`（仅新增 `archive.test.ts`，逻辑直接写入已有 `routes/users.ts`） | `-3 文件` |
| 净增代码行数 | `+168`（`+170 / -2`） | `+44`（`+46 / -2`） | `-124 行` |
| 新增第三方依赖 | `2`（`lodash`、`dayjs`） | `0`（直接使用原生 `Date.prototype.toISOString`） | `-2 依赖` |

`/audit-bloat` 输出示例（《瘦身清单》）：

```markdown
### 《瘦身清单》

| # | 位置 | 膨胀类别 | 冗余原因 | 可执行精简动作 | 预计可删行数 |
| :- | :--- | :--- | :--- | :--- | -: |
| #1 | `src/UserArchiveFactory.ts:1-38` | 冗余抽象 | 仅在 `routes/users.ts:42` 调用一次 | 内联为 6 行对象构造并删除该文件 | `-32` |
| #2 | `src/dateHelper.ts:1-14` | 多余新文件 | 仅一行包装 `dayjs()` | 改用 `new Date().toISOString()` 并删除文件 | `-14` |
| #3 | `package.json:14-15` | 未经确认依赖 | `lodash` 与 `dayjs` 可用标准库替代 | 移除两项依赖并清理 import | `-2 依赖` |
```

### 自动化测试与严格校验

无需 `npm install`，直接使用 Node.js（18+）运行全量测试与规范校验：

```bash
# 运行 diff-bloat-stats 准确性测试 + Antigravity/Claude 双端规范严格校验
node --test tests/*.test.mjs

# 在安装有 agy CLI 的环境中执行官方严格校验（要求零 error 零 warning）
agy plugin validate --strict .

# 在安装有 Claude Code CLI 的环境中执行官方校验
claude plugin validate .
```

## License

[MIT](LICENSE)
