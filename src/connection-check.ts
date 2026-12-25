import { Platform, setIcon } from "obsidian";
import { bypassesLoopback, claudeStatus, proxySettings } from "./connection-parse";

/**
 * Checks, from the user's side, that an agent can reach the agent server:
 * the server answers, the shell's proxy settings leave this computer out,
 * and Claude Code (when installed) reports the server as connected.
 */

type Status = "ok" | "warn" | "fail" | "info";
interface Line {
	status: Status;
	title: string;
	detail?: string;
	/** Text the user can copy, such as a line for their shell profile. */
	copy?: string;
}

/* eslint-disable @typescript-eslint/no-require-imports -- Node modules come from Electron at run time and must be loaded with require() in Obsidian. */
function node() {
	if (!Platform.isDesktop) throw new Error("This needs the desktop app.");
	return {
		http: require("http") as typeof import("http"),
		cp: require("child_process") as typeof import("child_process"),
	};
}
/* eslint-enable @typescript-eslint/no-require-imports -- End of the Node modules above. */

/** Asks our own server for a ping, directly on 127.0.0.1 (never through a proxy). */
function pingServer(port: number, token: string): Promise<string | null> {
	const { http } = node();
	return new Promise((resolve) => {
		const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });
		const req = http.request(
			{ host: "127.0.0.1", port, path: "/mcp", method: "POST", timeout: 4000, headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}`, "content-length": Buffer.byteLength(body) } },
			(res) => {
				res.resume();
				resolve(res.statusCode === 200 ? null : `The server answered with status ${res.statusCode}.`);
			},
		);
		req.on("timeout", () => req.destroy(new Error("No answer within 4 seconds.")));
		req.on("error", (e) => resolve(e.message));
		req.end(body);
	});
}

/** Runs a command in the user's login shell, which has the PATH and proxy settings their terminal has. */
function inLoginShell(command: string, timeout: number): Promise<{ out: string; code: number | null; timedOut: boolean }> {
	const { cp } = node();
	return new Promise((resolve) => {
		const shell = Platform.isWin ? "cmd.exe" : process.env.SHELL || "/bin/zsh";
		const args = Platform.isWin ? ["/d", "/s", "/c", command] : ["-lic", command];
		cp.execFile(shell, args, { timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
			const timedOut = !!err && (err as NodeJS.ErrnoException & { killed?: boolean }).killed === true;
			const code = err ? (typeof (err as { code?: unknown }).code === "number" ? ((err as { code: number }).code) : 1) : 0;
			resolve({ out: `${stdout}\n${stderr}`, code, timedOut });
		});
	});
}

export async function checkConnection(port: number, token: string): Promise<Line[]> {
	const lines: Line[] = [];
	const err = await pingServer(port, token);
	lines.push(err ? { status: "fail", title: "The agent server isn't answering", detail: `${err} Turn the server on, or try another port.` } : { status: "ok", title: "The agent server is running", detail: `http://127.0.0.1:${port}/mcp answered.` });

	if (!Platform.isWin) {
		const env = await inLoginShell("env", 8000);
		const { proxy, noProxy } = proxySettings(env.out);
		if (!proxy) lines.push({ status: "ok", title: "No proxy is set in your shell", detail: "Agents reach this computer directly." });
		else if (bypassesLoopback(noProxy)) lines.push({ status: "ok", title: "Your proxy leaves this computer out", detail: `A proxy is set, and NO_PROXY includes this computer (${noProxy}).` });
		else
			lines.push({
				status: "warn",
				title: "Your proxy may catch requests to this computer",
				detail: "A proxy is set in your shell, but NO_PROXY doesn't include 127.0.0.1 or localhost. An agent may send its requests for this server to the proxy, which can't reach it. Add this line to your shell profile (such as ~/.zshrc), then open a new terminal:",
				copy: 'export NO_PROXY="${NO_PROXY:+$NO_PROXY,}127.0.0.1,localhost"',
			});
	}

	const claude = await inLoginShell("claude mcp list", 45000);
	if (claude.timedOut) lines.push({ status: "warn", title: "Claude Code took too long to answer", detail: "It may be waiting on the network. On a company network, check that your terminal can run claude." });
	else if (/command not found|not recognized|No such file/i.test(claude.out) && claude.code !== 0) lines.push({ status: "info", title: "Claude Code isn't installed here", detail: "Other agents can connect with the configuration below." });
	else {
		const s = claudeStatus(claude.out);
		if (s === "connected") lines.push({ status: "ok", title: "Claude Code is connected", detail: "claude mcp list shows design-canvas as connected." });
		else if (s === "failed") lines.push({ status: "fail", title: "Claude Code can't reach the server", detail: "claude mcp list shows design-canvas but couldn't connect. If the token changed, add the server again with the command below; on a company network, check the proxy line above." });
		else lines.push({ status: "info", title: "Claude Code doesn't know this server yet", detail: "Copy the command below and run it in a terminal." });
	}
	return lines;
}

/** Runs the checks and shows the results in a container, such as below the settings button. */
export async function showConnectionCheck(list: HTMLElement, port: number, token: string): Promise<void> {
	list.empty();
	list.addClass("dc-check-list");
	const wait = list.createDiv({ cls: "dc-check-line is-info" });
	setIcon(wait.createSpan({ cls: "dc-check-icon" }), "loader");
	wait.createSpan({ text: "Checking the server, your proxy settings and Claude Code…" });
	const lines = await checkConnection(port, token);
	list.empty();
	for (const l of lines) {
		const row = list.createDiv({ cls: `dc-check-line is-${l.status}` });
		setIcon(row.createSpan({ cls: "dc-check-icon" }), l.status === "ok" ? "check-circle-2" : l.status === "warn" ? "alert-triangle" : l.status === "fail" ? "x-circle" : "info");
		const text = row.createDiv({ cls: "dc-check-text" });
		text.createDiv({ cls: "dc-check-title", text: l.title });
		if (l.detail) text.createDiv({ cls: "dc-check-detail", text: l.detail });
		if (l.copy) {
			const code = text.createDiv({ cls: "dc-check-copy" });
			code.createEl("code", { text: l.copy });
			const b = code.createEl("button", { text: "Copy" });
			b.addEventListener("click", () => void navigator.clipboard.writeText(l.copy ?? "").then(() => b.setText("Copied")));
		}
	}
}
