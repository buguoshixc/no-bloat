---
name: audit-bloat
description: >-
  Audit the current branch or uncommitted git diff for code bloat: net added
  lines, unnecessary new files, unapproved third-party dependencies, single-use
  wrappers/abstractions, dead code, and drive-by formatting. Use when the user
  invokes /audit-bloat or asks to slim down, simplify, or review a diff for
  over-engineering.
---

# Audit Bloat (`/audit-bloat`)

Scan the active git diff quantitatively and semantically, identify every piece of avoidable bloat, and deliver a concrete Slim-Down Checklist (`《瘦身清单》`) with a before-and-after comparison.

## Core Rules

- **Read-Only by Default**: Do **not** modify repository files during a standard `/audit-bloat` run. Only apply edits after the user explicitly confirms checklist items or explicitly requests direct application (e.g., `/audit-bloat --apply`, `/audit-bloat --fix`, or asking to apply changes directly).
- **Match User Language**: Write the report in the same language as the user's request (Chinese → `《瘦身清单》`, English → `Slim-Down Checklist`).
- **Stay Language-Agnostic**: Focus on structural simplicity, diff hygiene, and dependency restraint—not compiler-level micro-optimizations.

## Step 1: Collect Quantitative Diff Metrics

Locate the bundled analyzer script at `../../scripts/diff-bloat-stats.mjs` relative to this `SKILL.md` file's directory, then run it against the user's target repository:

```bash
node "<plugin-root>/scripts/diff-bloat-stats.mjs" --cwd "<repo-root>" --json
```

Pass optional scope flags if the user narrowed the target:
- `--base <ref>`: Compare against a specific branch, tag, or commit (e.g. `--base main` or `--base HEAD~2`).
- `--staged`: Audit staged changes only.
- `--working`: Audit uncommitted changes (staged + unstaged + untracked) against `HEAD`.

If the script exits with a clean/empty diff, report that the diff has zero bloat and stop.

## Step 2: Inspect the Actual Diff & Flagged Files

Quantitative signals are starting leads, not verdicts. Inspect the actual git diff (`git diff` for the same scope) and read newly created or flagged files to verify each finding across five bloat categories:

1. **Redundant Abstractions & Wrappers**: Single-use classes, factories, adapters, wrappers, interfaces, managers, or helper functions/files with only one caller that should be inlined.
2. **Unnecessary New Files**: Small or fragmented new files that belong inside an existing module.
3. **Unapproved or Replaceable Dependencies**: Newly added packages in `package.json`, `requirements*.txt`, `pyproject.toml`, `go.mod`, `Cargo.toml`, etc. Verify whether the standard library or an already-installed package can replace each one.
4. **Dead Code & Speculative Logic**: Unused exports/imports, unreachable branches, speculative configuration flags, or "just-in-case" fallback paths.
5. **Diff Noise & Formatting Churn**: Drive-by reformatting of untouched functions, obvious comments restating code, or unnecessary type gymnastics.

Exclude false positives: keep abstractions that are genuinely reused at 2–3+ sites, required by existing project conventions, or explicitly requested by the user.

## Step 3: Output the Slim-Down Report

Present four compact sections:

### 1. Diff Metrics Summary
State the analyzed scope and key numbers from `diff-bloat-stats.mjs`:
- **Net Added Lines**: `+added / -deleted` (`net`)
- **Changed / New Files**: total changed, new source files, new test files (note excluded lockfiles if any)
- **New Dependencies**: count + exact package names and manifests (distinguishing new deps from version bumps)

### 2. Slim-Down Checklist (`《瘦身清单》`)
List actionable findings in priority order (`#1`, `#2`, ...):

| # | Location (`file:line`) | Category | Why It Is Bloat | Executable Action | Est. Lines Saved |
| :- | :--- | :--- | :--- | :--- | -: |

For each item, provide a concise, directly executable simplification instruction (e.g., exact inline replacement, file to delete/merge, stdlib replacement for a dependency, or untouched hunk to revert).

### 3. Before vs. After Projection

| Metric | Current Diff | After Slim-Down (Est.) | Delta |
| :--- | ---: | ---: | ---: |
| New Files | `X` | `Y` | `Y - X` |
| Net Added Lines | `+A` | `+B` | `B - A` |
| New Dependencies | `N` | `M` | `M - N` |

### 4. Confirmation Prompt
Clearly state that **no files have been modified yet**, and invite the user to reply with which items to apply (for example: `"apply all"` or `"apply #1, #3"`).

## Step 4: Opt-In Apply & Re-Verify

Only when the user confirms specific items (or explicitly invoked apply/fix mode):

1. Apply only the approved deletions, inlines, merges, or dependency removals while preserving required behavior.
2. Run the project's relevant test suite or verification command (if present) to confirm no regressions.
3. Re-run `diff-bloat-stats.mjs --json` with the same scope flags and present the **verified actual Before vs. After comparison table**.
