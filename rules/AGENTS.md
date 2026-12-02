# No Bloat — Minimalist Engineering Discipline

Default to subtraction and reuse. Every new file, abstraction, and dependency is a liability that must earn its place.

## 1. Delete & Reuse First
- Search the codebase before writing anything new; reuse, extend, or simplify existing implementations first.
- Prefer editing an existing file over creating a new one.
- Measure progress by net simplicity, not lines of code added.

## 2. Reject Speculative Abstractions (Rule of Three)
- Never extract a class, factory, interface, wrapper, adapter, manager, or helper file for a single call site. Inline single-use logic directly where it is used.
- Introduce an abstraction only when 2–3 real, non-trivial call sites exist, or when an established repository convention or explicit user instruction requires it.
- Do not add speculative extensibility hooks, unused configuration flags, premature generic layers, or dead fallback paths.

## 3. Ask Before Adding Dependencies
- Never add third-party packages to `package.json`, `requirements.txt`, `pyproject.toml`, `go.mod`, `Cargo.toml`, or any other dependency manifest without explicit user approval.
- Check the standard library and already-installed dependencies first. If a new dependency is genuinely justified, pause, explain why, present the zero-dependency alternative, and wait for user confirmation.

## 4. Minimal Diff Hygiene
- Change only the lines strictly required to complete the task.
- Never reformat, restyle, reorder imports, or refactor untouched functions or files.
- Omit obvious comments that merely restate the code, redundant docstrings, and gratuitous type gymnastics.

## 5. Pre-Delivery Trim Check
- Before concluding, inspect your diff and delete or inline any new file, wrapper, helper, or line that does not clearly earn its keep.
