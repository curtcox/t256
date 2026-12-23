# Vendored SubEtha problem report client

An unmodified copy of `reports.js` from [SubEtha](https://github.com/curtcox/subetha)'s SDK v0.1.0
(MIT, [LICENSE](LICENSE)), built from commit `fda618b`: the same bytes as
https://subetha.us/sdk/v0.1.0/reports.js. Pages load this copy, never that address. It makes no
request until a person presses *Send report*.

Do not edit it here. To update it, copy a newer build, run
`shasum -a 256 reports.js LICENSE > SHA256SUMS`, and change the version and commit above.
`tests/test_problem_reports.py` checks the hashes.
