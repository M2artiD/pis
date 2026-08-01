# pis Agent Instructions

Read `CURRENT_CONTEXT.md` and `memory/working.md` before non-trivial work.

## Engineering

- Runtime: Node.js 22 or newer, ESM modules.
- Main verification: `npm test`.
- Keep changes scoped to `src/`, `bin/`, and matching `test/` files.
- Preserve the existing dirty worktree; never reset or overwrite unrelated changes.
- Use atomic writes and create backups before changing Pi configuration files.
- Keep provider ownership boundaries: only modify providers managed by pis.
- Never print or commit API keys, tokens, `.env` contents, auth files, or private provider data.
- Follow the existing Angular commit convention if a commit is explicitly requested.

Before claiming completion, run fresh tests and inspect the final diff. Update `CURRENT_CONTEXT.md` or `memory/working.md` when project state materially changes.

## Phase Synchronization

At every phase boundary, update `memory/working.md`, `CHANGELOG.md`, and the controlling shared skill when its reusable contract changed. Then inspect and secret-scan the scoped Git diff before creating the phase commit. Never carry stale phase claims into the next phase.

After delegated review and verification, the primary agent must personally re-read the scoped diff, fresh test evidence, and live state before giving a phase recap.
