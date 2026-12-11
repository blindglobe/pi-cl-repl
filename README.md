# pi-cl-repl

Persistent Common Lisp session bridge for pi.

## What it does

Registers two tools and one command:

- **`cl_repl_eval`** — evaluate Common Lisp code in a persistent Lisp
  session. Packages and loaded systems stay loaded across calls, so
  `(in-package :cl-dataframe)` in one call persists to the next.
- **`cl_repl_load`** — load (or force-reload) an ASDF system in the
  persistent session (Quicklisp, with `asdf` fallback).
- **`/cl-repl`** — show session status; `/cl-repl quit` stops the
  session, `/cl-repl restart` stops it (it respawns lazily on next
  use).

The session is lazy: the Lisp process spawns on first tool call and
is killed on `session_shutdown`. One session per pi runtime, per
implementation.

Mechanism:

1. On first use, the extension writes a small generated helper script
   to the temp directory and spawns the implementation (default SBCL
   with `--non-interactive`; also `ecl`, `ccl`/`ccl64`, `abcl`).
2. The helper bootstraps Quicklisp (`QUICKLISP_HOME`, `~/quicklisp`,
   `~/common-lisp/quicklisp`, MacPorts location) and then reads a
   line-based request/response protocol on stdin/stdout.
3. Each request carries a unique sentinel; the helper echoes it back
   as the end-of-response marker, which the extension matches to
   resolve the pending request. Eval output can never collide with
   the sentinel.
4. On timeout the session is killed — a stuck session is useless —
   and the caller is told.

## Parameters

`cl_repl_eval`: `code` (required, multi-line), `impl` (default `sbcl`;
known: `sbcl`, `ecl`, `ccl`, `abcl`), `timeoutMs` (default 120000).

`cl_repl_load`: `system` (required, with or without a leading colon),
`force` (default false), `impl`, `timeoutMs`. The system name is
validated against a conservative charset so nothing but a system
name can ride into the generated script.

## Security note

The session evaluates arbitrary Common Lisp with the full privileges
of the user running pi. Review the generated helper (reported in the
status output) before trusting the session with sensitive code.

## Install

```bash
pi install git:github.com/blindglobe/pi-cl-repl@v0.3.0
```

Or try it for one invocation without adding it to settings:

```bash
pi -e git:github.com/blindglobe/pi-cl-repl
```

Or from a local checkout while developing:

```bash
pi install ./pi-cl-repl
```

## Layout

```text
pi-cl-repl/
├── package.json
├── README.md
├── CHANGELOG.md
├── LICENSE
├── .gitignore
└── extensions/
    └── cl-repl/
        ├── index.ts      # pi wiring (tools + command + lifecycle)
        ├── session.ts    # process lifecycle, protocol, binary resolution
        └── helper.ts     # generated Lisp helper script
```

Companion packages: [pi-cl-reload](https://github.com/blindglobe/pi-cl-reload) (one-shot
compile check), [pi-cl-parens](https://github.com/blindglobe/pi-cl-parens) (paren balance),
[pi-cl-package-lint](https://github.com/blindglobe/pi-cl-package-lint) (portability rules),
[pi-cl-test-matrix](https://github.com/blindglobe/pi-cl-test-matrix) (multi-implementation tests).

## License

MIT
