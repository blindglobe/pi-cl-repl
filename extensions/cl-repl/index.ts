/**
 * cl-repl — persistent Common Lisp session bridge for pi.
 *
 * Registers two tools and one command:
 *   cl_repl_eval   — evaluate Common Lisp code in the persistent session
 *   cl_repl_load   — load (or force-reload) an ASDF system in the session
 *   /cl-repl       — show session status (/cl-repl quit | restart)
 *
 * The session is lazy: the Lisp process is spawned on first use and
 * killed on session_shutdown. The session persists across tool calls
 * within a pi session — packages and loaded systems stay loaded.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { ReplSessionManager, sanitizeSystemName } from "./session.ts";

function errMsg(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}

export default function (pi: ExtensionAPI) {
	const manager = new ReplSessionManager();

	pi.registerTool({
		name: "cl_repl_eval",
		label: "CL Eval",
		description:
			"Evaluate Common Lisp code in a persistent Lisp session (SBCL/ECL/CCL/ABCL). " +
			"Packages and loaded systems persist between calls. Returns the printed result.",
		promptSnippet: "Evaluate Common Lisp code in a persistent Lisp session",
		promptGuidelines: [
			"Use cl_repl_eval when you need to evaluate or explore Common Lisp in a persistent session — packages loaded via cl_repl_load stay loaded across calls.",
		],
		parameters: Type.Object({
			code: Type.String({
				description:
					"Common Lisp code to evaluate (multi-line). Example: '(in-package :cl-dataframe)(select df :name)'",
			}),
			impl: Type.Optional(
				Type.String({
					description: "Implementation to use (default: sbcl; known: sbcl, ecl, ccl, abcl)",
				}),
			),
			timeoutMs: Type.Optional(
				Type.Number({ description: "Timeout in milliseconds (default: 120000)" }),
			),
		}),
		async execute(_toolCallId, params) {
			try {
				const output = await manager.eval(params.code, {
					impl: params.impl,
					timeoutMs: params.timeoutMs,
				});
				return {
					content: [{ type: "text" as const, text: output || "(no output)" }],
					details: { ok: true, impl: params.impl ?? "sbcl" },
				};
			} catch (err) {
				return {
					content: [{ type: "text" as const, text: `cl_repl_eval: ${errMsg(err)}` }],
					details: { error: true },
				};
			}
		},
	});

	pi.registerTool({
		name: "cl_repl_load",
		label: "CL Load",
		description:
			"Load (or force-reload) an ASDF system in the persistent Lisp session " +
			"(Quicklisp, with asdf fallback). Reports the output.",
		promptSnippet: "Load an ASDF system into the persistent Lisp session",
		promptGuidelines: [
			"Use cl_repl_load to load an ASDF system into the persistent session, then use cl_repl_eval to evaluate code in it.",
		],
		parameters: Type.Object({
			system: Type.String({
				description: "ASDF system name, with or without a leading colon (e.g. \"cl-dataframe\")",
			}),
			force: Type.Optional(
				Type.Boolean({ description: "Force recompilation (default: false)" }),
			),
			impl: Type.Optional(
				Type.String({
					description: "Implementation to use (default: sbcl; known: sbcl, ecl, ccl, abcl)",
				}),
			),
			timeoutMs: Type.Optional(
				Type.Number({ description: "Timeout in milliseconds (default: 120000)" }),
			),
		}),
		async execute(_toolCallId, params) {
			const system = sanitizeSystemName(params.system);
			if (system === null) {
				return {
					content: [
						{
							type: "text" as const,
							text: `cl_repl_load: invalid system name "${params.system}" — use letters, digits, and - _ + * / . = ? $ only`,
						},
					],
					details: { error: true },
				};
			}
			try {
				const output = await manager.load(system, {
					force: params.force ?? false,
					impl: params.impl,
					timeoutMs: params.timeoutMs,
				});
				return {
					content: [{ type: "text" as const, text: output || "(no output)" }],
					details: { ok: true, system, impl: params.impl ?? "sbcl" },
				};
			} catch (err) {
				return {
					content: [{ type: "text" as const, text: `cl_repl_load: ${errMsg(err)}` }],
					details: { error: true },
				};
			}
		},
	});

	pi.registerCommand("cl-repl", {
		description: "Show the persistent CL session status (/cl-repl quit | restart)",
		handler: async (args, ctx) => {
			const arg = (args ?? "").trim().toLowerCase();
			if (arg === "quit") {
				manager.stop();
				ctx.ui.notify("cl_repl: session stopped", "info");
				return;
			}
			if (arg === "restart") {
				manager.restart();
				ctx.ui.notify("cl_repl: session stopped — will respawn on next use", "info");
				return;
			}
			ctx.ui.notify(manager.status(), "info");
		},
	});

	pi.on("session_shutdown", () => {
		manager.stop();
	});
}
