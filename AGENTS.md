# t256

Standalone home for t256 browser and desktop support: the Python desktop helper (`browser-support/t256_helper`),
browser extensions (`browser-support/extensions`), web loader and protocol handler (`browser-support/web`,
`resolve.html`), and platform distribution packages.

Architecture, protocol constraints, browser coverage targets and acceptance criteria live in
[browser-support/README.md](browser-support/README.md).

## Commands

| Command | Purpose |
| --- | --- |
| `PYTHONPATH=browser-support python3 -m unittest discover -s browser-support/tests -v` | Python resolver, gateway, i18n and desktop unit tests |
| `npm --prefix browser-support test` | Node loader, browser-integration and i18n unit tests |
| `python3 browser-support/build_loader.py` | Regenerate `browser-support/web/spec.mjs` from `t256_helper/spec.json`, and `web/loader.js` from ESM sources |
| `python3 browser-support/build_extensions.py` | Build Chromium, Firefox and Safari Web Extension bundles under `browser-support/dist/extensions/` |
| `python3 browser-support/build_distribution.py` | Build source distribution `browser-support/dist/t256-desktop.zip` |
| `python3 browser-support/build_packages.py` | Build per-platform standalone helper bundles under `browser-support/dist/packages/` |
| `python3 browser-support/check_structure.py` | Compare copied code, spec literals, complexity and imports with their baseline (after `npm --prefix browser-support ci` and `pip install -r browser-support/requirements-checks.txt`) |
| `npm --prefix browser-support run test:browsers` | Playwright engine tests (after `npm --prefix browser-support ci` and Playwright browser install) |
| `npx --yes github:curtcox/todo#v0.2.0 check --strict TASKS.md` | Validate `TASKS.md` (run by CI and Claude Code hooks) |

Pushing to `main` runs the CI workflows in `.github/workflows/tasks.yml` and `.github/workflows/browser-support.yml`.
This repository uses SHA-256 git objects (`git rev-parse --show-object-format` is `sha256`), so workflows check out
with plain `git` instead of `actions/checkout`.

## Constants and dispatch

- A value in `t256_helper/spec.json` is written only there.
- Choose between provider types, commands, routes, settings or failure codes through their table
  (`providers.py` `IMPLEMENTATIONS`, `__main__.py` `command()`, `api.py` `OPERATIONS`, `assets.py`
  `ASSETS`, `config.py` rules, `spec.json` `failures`), not with a new branch.
- `check_structure.py` enforces the values and limits complexity. Raise its baseline only by hand,
  with the reason in the commit.

## Problem reports

- Never commit a topic to `browser-support/web/problem-reports-config.mjs`: builds write it from
  `T256_PROBLEM_REPORTS` ([README](browser-support/README.md#problem-reports)).
- Record fixed names and codes only. Content, identifiers, provider names or addresses, connection
  URLs, origins and page addresses never enter a report. Add a new error wording to `KNOWN` in
  `web/problem-reports.mjs` only when it is fixed text.
- `browser-support/web/vendor/` is never edited; a test checks its hashes.

## Work tracking

Work is tracked in [TASKS.md](TASKS.md), a
[Tasklines](https://github.com/curtcox/todo/blob/v0.2.0/docs/formats/tasklines.md) list:
the only record of what is done, in progress and left.
[browser-support/README.md](browser-support/README.md) holds the design and acceptance criteria;
live task status lives only in `TASKS.md`.
Run the command line as `npx --yes github:curtcox/todo#v0.2.0` (below as `tl`).
Use it instead of editing the list by hand when it can make the change: its edits are read back and refused if anything else would change.

1. At the start, `tl next --who claude` lists what you can do (a hook prints it).
   `tl show REF` explains a task.
2. Before working on a listed task, claim it: `tl start REF --who claude`. Commit
   the claim on its own.
3. Add a note for the next session only when there is something it needs:
   `tl note REF "…"`, one line.
4. Finish with evidence, in the commit with the work: `tl done REF --note "…"`.
   Or give it back with a reason: `tl release REF --who claude --note "…"`. Name
   the task's `^id` in the commit message.
5. New work found along the way: `tl add "Title" [fields]`, with `after:` or
   `needs:` if it waits on something. Don't start it unless asked.

- When the owner answers a decision task in a session, tick it and quote the answer. "Not now"
  is an answer too: `tl defer REF --until DATE`, or `--after NAME` for what it waits for.
- `[/]` means someone is working on it now. When work stops, release it and say what is left.
- Put notes in single quotes, or the shell replaces `$` and backquotes.
- Never tick a task assigned to someone else, or tagged `#external`; add a note
  instead. Tasks needing secrets, dashboards, payment, manual browser/OS checks
  or owner decisions are `who:curt`: prepare what can be prepared in code, then
  say what is left.
- Never use `--force` to get past a refusal without saying why in a note.
- Steps within one session stay in the session's own todo list, not here.
- Never put secrets in the list. Name what is needed: `needs:"npm token"`.
- CI runs `tl check --strict`, so the list must stay free of warnings.

## Ecosystem principles

This repository is part of the 256t ecosystem and follows
[PRINCIPLES.md](https://github.com/curtcox/Tools-for-pages-with-state-in-URL-fragments/blob/main/PRINCIPLES.md).
Where these instructions and the principles disagree, the principles win unless a deviation below
says otherwise. Do not add an undeclared deviation: if a task needs one, ask the owner, and record
it here once approved (PRINCIPLES.md §13).

### Deviations

None. (The `§8.3.3, §10.5` `^remember-connection` deviation was resolved on 2026-12-16 by moving
remembered connections to tab-scoped `sessionStorage` and scrubbing legacy `localStorage` entries.)
