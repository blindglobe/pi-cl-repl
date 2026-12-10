/**
 * cl-repl — persistent session lifecycle and protocol.
 *
 * Spawns a Lisp process running the generated helper (helper.ts) and
 * speaks a line-based request/response protocol over stdio. The
 * session is lazy: the process starts on first use and is killed on
 * shutdown. One session per pi runtime, per implementation.
 *
 * This module is pure orchestration — no pi imports — so it can be
 * exercised under Node directly.
 */

import { randomBytes } from "node:crypto";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import { generateHelperScript } from "./helper.ts";

/** One implementation in the run list. */
export interface ImplSpec {
	name: string;
	candidates: string[];
	args: (script: string) => string[];
}

/** Implementations this session knows about, in preference order. */
export const DEFAULT_IMPLS: ImplSpec[] = [
	{
		name: "sbcl",
		candidates: ["sbcl"],
		args: (script) => ["--non-interactive", "--load", script],
	},
	{ name: "ecl", candidates: ["ecl"], args: (script) => ["--load", script] },
	{ name: "ccl", candidates: ["ccl64", "ccl"], args: (script) => ["--load", script] },
	{ name: "abcl", candidates: ["abcl"], args: (script) => ["--load", script] },
];

/** Directories checked (after PATH) for implementation binaries. */
export const EXTRA_BIN_DIRS = ["/opt/local/bin", "/usr/local/bin", "/usr/bin", "/bin"];

/** Locate an implementation binary: PATH first, then well-known dirs. */
export function resolveBinary(spec: ImplSpec): string | null {
	for (const cand of spec.candidates) {
		const found = spawnSync("/bin/sh", ["-c", `command -v ${cand}`], {
			encoding: "utf8",
		});
		const path = (found.stdout ?? "").trim();
		if (found.status === 0 && path !== "") return path;
	}
	for (const dir of EXTRA_BIN_DIRS) {
		for (const cand of spec.candidates) {
			const full = join(dir, cand);
			try {
				if (existsSync(full) && statSync(full).isFile()) return full;
			} catch {
				// unreadable dir; skip
			}
		}
	}
	return null;
}

/**
 * Validate a system name for safe interpolation into the generated
 * script. Allowed: letters, digits, and the punctuation CL system names
 * use (- _ + * / . = ? $). Rejects anything else (quotes, parens, …).
 */
export function sanitizeSystemName(name: string): string | null {
	const cleaned = name.startsWith(":") ? name.slice(1) : name;
	if (cleaned === "") return null;
	if (!/^[A-Za-z0-9_+*\-/.=?$]+$/.test(cleaned)) return null;
	return cleaned;
}

/** Quicklisp setup locations to probe, in order. */
export function quicklispSetups(env: Record<string, string | undefined>): string[] {
	const home = homedir();
	const candidates: string[] = [];
	const fromEnv = env.QUICKLISP_HOME;
	if (fromEnv !== undefined && fromEnv !== "") {
		candidates.push(join(fromEnv, "setup.lisp"));
	}
	candidates.push(join(home, "quicklisp", "setup.lisp"));
	candidates.push(join(home, "common-lisp", "quicklisp", "setup.lisp"));
	candidates.push("/opt/local/share/quicklisp/setup.lisp");
	const seen = new Set<string>();
	return candidates.filter((p) => (seen.has(p) ? false : (seen.add(p), true)));
}

/** Write the generated helper to the temp directory; return its path. */
export function writeHelper(src: string): string {
	const path = join(tmpdir(), `cl-repl-${process.pid}-${Date.now()}.lisp`);
	writeFileSync(path, src);
	return path;
}

/** Cap returned output: keep head and tail, drop the middle. */
export function capOutput(text: string, max = 64 * 1024): string {
	if (text.length <= max) return text;
	const half = Math.floor(max / 2);
	return `${text.slice(0, half)}\n... [truncated ${text.length - max} bytes] ...\n${text.slice(-half)}`;
}

interface PendingRequest {
	resolve: (output: string) => void;
	reject: (err: Error) => void;
	timer: NodeJS.Timeout;
	sentinel: string;
}

/** One persistent Lisp session. */
export class ReplSession {
	private proc: ChildProcess | null = null;
	private buffer = "";
	private pending: PendingRequest | null = null;
	private spawnError: Error | null = null;
	private startedAt: Date | null = null;

	private spec: ImplSpec;
	private binary: string;
	private helperPath: string;

	constructor(spec: ImplSpec, binary: string, helperPath: string) {
		this.spec = spec;
		this.binary = binary;
		this.helperPath = helperPath;
	}

	get implName(): string {
		return this.spec.name;
	}

	get scriptPath(): string {
		return this.helperPath;
	}

	get started(): Date | null {
		return this.startedAt;
	}

	/** Spawn the process. Idempotent. */
	start(): void {
		if (this.proc) return;
		const proc = spawn(this.binary, this.spec.args(this.helperPath), {
			stdio: ["pipe", "pipe", "pipe"],
		});
		this.proc = proc;
		this.startedAt = new Date();
		proc.stdout?.on("data", (chunk: Buffer) => this.onData(chunk));
		proc.stderr?.on("data", (chunk: Buffer) => this.onData(chunk));
		proc.on("error", (err) => {
			this.spawnError = err;
			this.failPending(err);
		});
		proc.on("exit", () => {
			this.failPending(new Error("session process exited unexpectedly"));
		});
	}

	isRunning(): boolean {
		return (
			this.proc !== null &&
			!this.proc.killed &&
			this.proc.exitCode === null &&
			this.spawnError === null
		);
	}

	private failPending(err: Error): void {
		const p = this.pending;
		this.pending = null;
		if (p) {
			clearTimeout(p.timer);
			p.reject(err);
		}
	}

	private onData(chunk: Buffer | string): void {
		this.buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
		const p = this.pending;
		if (!p) return;
		const idx = this.buffer.indexOf(p.sentinel);
		if (idx === -1) return;
		const raw = this.buffer.slice(0, idx);
		this.buffer = this.buffer.slice(idx + p.sentinel.length);
		this.pending = null;
		clearTimeout(p.timer);
		p.resolve(capOutput(raw));
	}

	/**
	 * Send one request and wait for the sentinel. On timeout the session
	 * is killed — a stuck session is useless — and the caller is told.
	 */
	async send(type: string, lines: string[], timeoutMs: number): Promise<string> {
		if (!this.isRunning()) {
			const err = this.spawnError
				? new Error(`session failed to start: ${this.spawnError.message}`)
				: new Error("session not running");
			throw err;
		}
		if (this.pending) throw new Error("session busy: another request is in flight");
		const sentinel = `=== CL-REPL DONE ${randomBytes(8).toString("hex")} ===`;
		const payload = `${sentinel}\nREQ\n${type}\n${lines.length}\n${lines.join("\n")}\n`;
		return new Promise<string>((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending = null;
				this.stop();
				reject(new Error(`timed out after ${timeoutMs}ms`));
			}, timeoutMs);
			this.pending = { resolve, reject, timer, sentinel };
			try {
				this.proc?.stdin?.write(payload, (err) => {
					if (err) {
						const p = this.pending;
						this.pending = null;
						if (p) {
							clearTimeout(p.timer);
							p.reject(err);
						}
					}
				});
			} catch (err) {
				const p = this.pending;
				this.pending = null;
				if (p) {
					clearTimeout(p.timer);
					p.reject(err instanceof Error ? err : new Error(String(err)));
				}
			}
		});
	}

	/** Kill the process. Idempotent. */
	stop(): void {
		const proc = this.proc;
		this.proc = null;
		this.failPending(new Error("session stopped"));
		if (proc) {
			try {
				proc.stdin?.end();
			} catch {
				// ignore
			}
			try {
				proc.kill("SIGKILL");
			} catch {
				// ignore
			}
		}
	}
}

/** Lazily spawns and owns the single session per implementation. */
export class ReplSessionManager {
	private session: ReplSession | null = null;
	private implName = "sbcl";
	private binary: string | null = null;
	private helperPath: string | null = null;

	private async ensure(implName: string): Promise<ReplSession> {
		if (this.session && this.session.isRunning() && this.implName === implName) {
			return this.session;
		}
		this.stop();
		const spec = DEFAULT_IMPLS.find((s) => s.name === implName);
		if (!spec) {
			throw new Error(
				`unknown implementation "${implName}" (known: ${DEFAULT_IMPLS.map((s) => s.name).join(", ")})`,
			);
		}
		const binary = resolveBinary(spec);
		if (binary === null) {
			throw new Error(`implementation binary not found: ${spec.candidates.join(" or ")}`);
		}
		const helperPath = writeHelper(generateHelperScript(quicklispSetups(process.env)));
		this.session = new ReplSession(spec, binary, helperPath);
		this.session.start();
		this.implName = implName;
		this.binary = binary;
		this.helperPath = helperPath;
		return this.session;
	}

	async eval(code: string, opts: { impl?: string; timeoutMs?: number } = {}): Promise<string> {
		const session = await this.ensure(opts.impl ?? "sbcl");
		return session.send("eval", code.split(/\r\n|\r|\n/), opts.timeoutMs ?? 120_000);
	}

	async load(
		system: string,
		opts: { force?: boolean; impl?: string; timeoutMs?: number } = {},
	): Promise<string> {
		const session = await this.ensure(opts.impl ?? "sbcl");
		return session.send("load", [system, opts.force ? "t" : "nil"], opts.timeoutMs ?? 120_000);
	}

	status(): string {
		if (!this.session || !this.session.isRunning()) return "cl_repl: not running";
		return [
			`cl_repl: running (${this.implName})`,
			`  binary: ${this.binary}`,
			`  helper: ${this.helperPath}`,
		].join("\n");
	}

	stop(): void {
		if (this.session) {
			this.session.stop();
			this.session = null;
		}
		this.implName = "sbcl";
		this.binary = null;
		this.helperPath = null;
	}

	/** Stop the session; the next call respawns it lazily. */
	restart(): void {
		this.stop();
	}
}
