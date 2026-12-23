/** The addresses capture accepts, turned into URLs. Pure, so it is tested without Obsidian. */

/** Hosts on this computer or the local network, which usually serve plain http. */
const LOCAL_HOST = /^(localhost|0\.0\.0\.0|127(?:\.\d+){3}|10(?:\.\d+){3}|192\.168(?:\.\d+){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d+){2}|\[::1\]|[^/:]+\.(?:localhost|local|test|internal|lan|home\.arpa))(?=[:/?#]|$)/i;

/** A path on this computer as a file:// URL: forward slashes, and the characters a URL would read as its own escaped. */
export function fileUrl(path: string): string {
	let p = path.replace(/\\/g, "/");
	if (!p.startsWith("/")) p = `/${p}`;
	return new URL(`file://${encodeURI(p).replace(/\?/g, "%3F").replace(/#/g, "%23")}`).href;
}

/**
 * What can be captured, as a URL: a web address ("example.com" or a full
 * URL), a local server ("localhost:3000", a LAN address, or just ":3000"),
 * or an HTML file on this computer (a file:// link or an absolute path, with
 * ~ for the home folder).
 */
export function normalizeUrl(input: string, home = ""): string {
	let s = input.trim().replace(/^(["'])(.*)\1$/, "$2");
	if (!s) throw new Error("Enter a web address, a local port or an HTML file.");
	// A port alone ("3000", ":3000") or with a path (":3000/about") is a server on this computer.
	if (/^\d{2,5}$/.test(s) || /^:\d{2,5}(?=[/?#]|$)/.test(s)) s = `http://localhost:${s.replace(/^:/, "")}`;
	else if (/^~[\\/]/.test(s)) {
		if (!home) throw new Error("Use the full path to the file.");
		s = fileUrl(home.replace(/[\\/]+$/, "") + s.slice(1));
	} else if (s.startsWith("/") || /^[a-z]:[\\/]/i.test(s) || s.startsWith("\\\\")) s = fileUrl(s);
	// A colon followed by digits is a port ("localhost:3000"), not a scheme.
	else if (!/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s)) s = `${LOCAL_HOST.test(s) ? "http" : "https"}://${s}`;
	const url = new URL(s);
	if (url.protocol !== "http:" && url.protocol !== "https:" && url.protocol !== "file:") throw new Error("Only web pages (http or https) and HTML files can be captured.");
	return url.href;
}
