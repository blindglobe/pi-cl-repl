# Changelog

## [0.3.0] - 2026-12-11

CCL verification release.

- Verified the persistent session under CCL 1.14 (`/opt/local/bin/ccl64`,
  darwinarm64): eval (arithmetic, multi-form with package persistence,
  per-form error handling), load (cl-dataframe), eval in the loaded
  package, status, and stop — all pass with no code changes.

## [0.2.0] - 2026-12-11

ECL verification release.

- Verified the persistent session under ECL 26.3.27 (`/opt/local/bin/ecl`):
  eval (arithmetic, multi-form with package persistence, per-form error
  handling), load (cl-dataframe), eval in the loaded package, status,
  and stop — all pass with no code changes.

## [0.1.0] - 2025-12-10

Initial release.

- Registers the `cl_repl_eval` tool: evaluate Common Lisp code in a
  persistent Lisp session (SBCL default with `--non-interactive`;
  also `ecl`, `ccl`/`ccl64`, `abcl`). Packages and loaded systems
  persist across calls.
- Registers the `cl_repl_load` tool: load (or force-reload) an ASDF
  system in the persistent session (Quicklisp, with asdf fallback).
- Registers the `/cl-repl` command: status, `quit`, `restart`.
- Lazy session: spawned on first tool call, killed on
  `session_shutdown`. Unique per-request sentinel (eval output can
  never collide with it). On timeout the session is killed.
- Quicklisp auto-discovery: `QUICKLISP_HOME`, `~/quicklisp`,
  `~/common-lisp/quicklisp`, MacPorts location.
- System names validated against a conservative charset before
  interpolation into the generated (and reported) temp helper.
