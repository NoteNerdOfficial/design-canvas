/** Reading proxy settings and Claude Code's server list, for the connection test. */

/** Whether NO_PROXY keeps requests to this computer away from the proxy. */
export function bypassesLoopback(noProxy: string): boolean {
	const entries = noProxy.split(/[\s,]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);
	return entries.some((e) => e === "*" || e === "127.0.0.1" || e === "localhost" || e.startsWith("127.") || e === "::1" || e === "[::1]");
}

/** The proxy settings in an environment listing (one VAR=value per line). */
export function proxySettings(env: string): { proxy: string | null; noProxy: string } {
	const vars = new Map<string, string>();
	for (const line of env.split("\n")) {
		const i = line.indexOf("=");
		if (i > 0) vars.set(line.slice(0, i).trim().toUpperCase(), line.slice(i + 1).trim());
	}
	const proxy = vars.get("HTTPS_PROXY") || vars.get("HTTP_PROXY") || vars.get("ALL_PROXY") || null;
	return { proxy, noProxy: vars.get("NO_PROXY") ?? "" };
}

/** Reads `claude mcp list` for the line about this server. */
export function claudeStatus(out: string, name = "design-canvas"): "connected" | "failed" | "missing" {
	const line = out.split("\n").find((l) => l.trim().startsWith(`${name}:`));
	if (!line) return "missing";
	return /connected|✓/i.test(line) && !/failed|✗|error/i.test(line) ? "connected" : "failed";
}
