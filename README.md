# t256

Desktop and browser support for `t256:<CID>[.suffix]` content-addressed URIs.

This repository is the standalone home for the t256 browser support implementation and roadmap,
migrated from [curtcox/256t.org/browser-support](https://github.com/curtcox/256t.org/tree/main/browser-support).

## What is here

- [`browser-support/`](browser-support/) — Desktop helper (`t256_helper`), browser extensions (`extensions/shared` for Chromium, Firefox and Safari Web Extension conversion), cooperating page loader and web protocol handler (`web/`), packaging scripts (`build_*.py`) and test suite (`tests/`).
- [`browser-support/README.md`](browser-support/README.md) — Setup guide, provider configuration, architecture, protocol constraints and acceptance criteria.
- [`browser-support/VALIDATION.md`](browser-support/VALIDATION.md) — Manual installed-browser and OS release-gate validation runbook and evidence ledger.
- [`resolve.html`](resolve.html) — Public/local HTTPS resolver and `web+tcontent:` protocol handler entry point.
- [`implementations/ecmascript/`](implementations/ecmascript/) — Shared `cid.js` and `uri.mjs` RFC parser/verifier used by the web loader, resolver and extensions.
- [`cids/`](cids/) — Representative content-addressed test fixtures verified by the Python and Node test suites.
- [`TASKS.md`](TASKS.md) — Live implementation plan and release-gate tracker in [Tasklines](https://github.com/curtcox/todo/blob/v0.1.0/docs/formats/tasklines.md) format.
- [`AGENTS.md`](AGENTS.md) — Agent workflow, Tasklines tracking protocol and 256t ecosystem principles.

## Quick start

Python 3.9+ is required; the helper has no third-party runtime dependencies.

```sh
python3 browser-support/run.py serve --open
```

See [browser-support/README.md](browser-support/README.md) for provider setup, OS scheme registration,
browser extension installation and public HTTPS fallback details.

## Validation

```sh
PYTHONPATH=browser-support python3 -m unittest discover -s browser-support/tests -v
npm --prefix browser-support test
python3 browser-support/build_loader.py
python3 browser-support/build_extensions.py
python3 browser-support/build_distribution.py
npx --yes github:curtcox/todo#v0.1.0 check --strict TASKS.md
```

For Playwright browser engine tests (Node 22+):

```sh
npm --prefix browser-support ci
browser-support/node_modules/.bin/playwright install chromium firefox webkit
npm --prefix browser-support run test:browsers
```
