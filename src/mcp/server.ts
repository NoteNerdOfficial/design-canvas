import { Platform } from "obsidian";
import { AgentIdentity, ServerInfo, ToolDef, checkRequest, handleBody } from "./protocol";

type Server = import("http").Server;
type IncomingMessage = import("http").IncomingMessage;
type ServerResponse = import("http").ServerResponse;

const MAX_BODY = 20 * 1024 * 1024;

/** The MCP endpoint over HTTP, listening on 127.0.0.1 only. */
export class McpHttpServer {
	private server: Server | null = null;

	constructor(
		private readonly tools: ToolDef[],
		private readonly info: ServerInfo,
		/** The agent a token other than the main one belongs to, if any. */
		private readonly agentFor: (bearer: string) => AgentIdentity | null = () => null,
	) {}

	get running(): boolean {
		return this.server !== null;
	}

	start(port: number, token: string): Promise<void> {
		if (!Platform.isDesktop) return Promise.reject(new Error("The agent server needs the desktop app."));
		this.stop();
		// eslint-disable-next-line @typescript-eslint/no-require-imports -- Node modules come from Electron at run time and must be loaded with require() in Obsidian.
		const http = require("http") as typeof import("http");
		const server = http.createServer((req, res) => void this.handle(req, res, port, token));
		this.server = server;
		return new Promise((resolve, reject) => {
			server.once("error", (err) => {
				this.server = null;
				reject(err);
			});
			server.listen(port, "127.0.0.1", () => resolve());
		});
	}

	stop(): void {
		this.server?.close();
		this.server = null;
	}

	private async handle(req: IncomingMessage, res: ServerResponse, port: number, token: string): Promise<void> {
		const send = (status: number, body?: unknown, headers: Record<string, string> = {}) => {
			res.writeHead(status, { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers });
			res.end(body !== undefined ? JSON.stringify(body) : undefined);
		};
		const path = (req.url ?? "").split("?")[0];
		if (path !== "/mcp") return send(404, { error: "Not found; the endpoint is /mcp" });
		const check = checkRequest(req.headers, token, port, (b) => this.agentFor(b) !== null);
		if (!check.ok) return send(check.status, { error: check.message });
		// No server-sent stream: every answer comes back on the POST.
		if (req.method === "GET") return send(405, undefined, { Allow: "POST, DELETE" });
		if (req.method === "DELETE") return send(200, {});
		if (req.method !== "POST") return send(405, undefined, { Allow: "POST" });
		let size = 0;
		const chunks: Buffer[] = [];
		for await (const chunk of req as AsyncIterable<Buffer>) {
			size += chunk.length;
			if (size > MAX_BODY) return send(413, { error: "Request too large" });
			chunks.push(chunk);
		}
		const agent = check.bearer === token ? null : this.agentFor(check.bearer);
		const answer = await handleBody(Buffer.concat(chunks).toString("utf8"), this.tools, this.info, { agent });
		if (answer === null) return send(202);
		send(200, answer);
	}
}
