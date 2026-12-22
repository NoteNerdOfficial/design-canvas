/**
 * The MCP message layer: JSON-RPC requests in, responses out. It knows
 * nothing about HTTP or Obsidian, so it can be tested on its own.
 */

export interface ToolContent {
	type: "text" | "image";
	text?: string;
	data?: string;
	mimeType?: string;
}

export interface ToolResult {
	content: ToolContent[];
	isError?: boolean;
}

export interface ToolDef {
	name: string;
	title?: string;
	description: string;
	inputSchema: Record<string, unknown>;
	annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean };
	run(args: Record<string, unknown>, ctx: CallContext): Promise<ToolResult>;
}

/** An agent started for one job, with its own token: a name and colour for its character, and the frames it may change. */
export interface AgentIdentity {
	id: string;
	name: string;
	color: string;
	/** The design it works on, as a vault path. */
	file: string;
	/** The frames it may change, and everything inside them; empty for the whole design. */
	frames: string[];
}

/** Who is calling: null for an agent using the main token, which may change anything. */
export interface CallContext {
	agent: AgentIdentity | null;
}

const NOBODY: CallContext = { agent: null };

interface RpcRequest {
	jsonrpc: "2.0";
	id?: string | number | null;
	method: string;
	params?: Record<string, unknown>;
}

export interface RpcResponse {
	jsonrpc: "2.0";
	id: string | number | null;
	result?: unknown;
	error?: { code: number; message: string };
}

export const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

/** The name the last connecting agent gave, such as "claude-code", for showing who is working. */
export const client = { name: "" };

export interface ServerInfo {
	name: string;
	version: string;
	instructions: string;
}

/** Answers one JSON-RPC message; notifications (no id) get no answer. */
export async function handleMessage(msg: unknown, tools: ToolDef[], info: ServerInfo, ctx: CallContext = NOBODY): Promise<RpcResponse | null> {
	if (!msg || typeof msg !== "object" || (msg as RpcRequest).jsonrpc !== "2.0" || typeof (msg as RpcRequest).method !== "string") {
		return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } };
	}
	const req = msg as RpcRequest;
	const isNotification = req.id === undefined;
	const reply = (result: unknown): RpcResponse | null => (isNotification ? null : { jsonrpc: "2.0", id: req.id ?? null, result });
	const fail = (code: number, message: string): RpcResponse | null => (isNotification ? null : { jsonrpc: "2.0", id: req.id ?? null, error: { code, message } });
	switch (req.method) {
		case "initialize": {
			const asked = typeof req.params?.protocolVersion === "string" ? req.params.protocolVersion : "";
			const who = (req.params?.clientInfo as { name?: unknown } | undefined)?.name;
			if (typeof who === "string") client.name = who.slice(0, 40);
			return reply({
				protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
				capabilities: { tools: { listChanged: false } },
				serverInfo: { name: info.name, version: info.version },
				instructions: info.instructions,
			});
		}
		case "ping":
			return reply({});
		case "tools/list":
			return reply({
				tools: tools.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations })),
			});
		case "tools/call": {
			const name = req.params?.name;
			const tool = tools.find((t) => t.name === name);
			if (!tool) return fail(-32602, `Unknown tool: ${String(name)}`);
			const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
			try {
				return reply(await tool.run(args, ctx));
			} catch (err) {
				// Tool failures are results the agent can read and act on, not protocol errors.
				return reply({ content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }], isError: true });
			}
		}
		default:
			if (req.method.startsWith("notifications/")) return null;
			return fail(-32601, `Method not found: ${req.method}`);
	}
}

/** Answers a POST body: one message or a batch. Returns null when nothing needs an answer. */
export async function handleBody(body: string, tools: ToolDef[], info: ServerInfo, ctx: CallContext = NOBODY): Promise<unknown> {
	let parsed: unknown;
	try {
		parsed = JSON.parse(body);
	} catch {
		return { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } };
	}
	if (Array.isArray(parsed)) {
		const out = (await Promise.all(parsed.map((m) => handleMessage(m, tools, info, ctx)))).filter((r) => r !== null);
		return out.length ? out : null;
	}
	return handleMessage(parsed, tools, info, ctx);
}

/** Checks a request's headers: a matching token, a local Host, and no browser Origin. */
export function checkRequest(
	headers: Record<string, string | string[] | undefined>,
	token: string,
	port: number,
	/** Other tokens accepted, such as those of agents started for one job. */
	accepts: (bearer: string) => boolean = () => false,
): { ok: true; bearer: string } | { ok: false; status: number; message: string } {
	const one = (h: string) => {
		const v = headers[h];
		return Array.isArray(v) ? v[0] : v;
	};
	// Pages in a browser always send Origin; local agents do not. Refusing it stops websites reaching the server.
	const origin = one("origin");
	if (origin && origin !== "null") return { ok: false, status: 403, message: "Requests from web pages are not allowed" };
	const host = (one("host") ?? "").toLowerCase();
	if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}` && host !== `[::1]:${port}`) return { ok: false, status: 403, message: "Unexpected Host" };
	const auth = one("authorization") ?? "";
	const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
	if (!bearer || !((token && bearer === token) || accepts(bearer))) return { ok: false, status: 401, message: "Missing or wrong token" };
	return { ok: true, bearer };
}
