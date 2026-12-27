/** Where a captured page's images are kept, and what they are called. */

/** The folder inside the attachment folder that captures go in, one folder per site. */
export const CAPTURES_FOLDER = "Captures";

/** The folder for captured images when the plugin's own setting decides and nothing else was typed. */
export const DEFAULT_CAPTURE_FOLDER = `${CAPTURES_FOLDER}/{{site}}`;

/**
 * Turns the capture folder setting into a vault path for one design.
 *
 * - `Captures/{{site}}`: beside the design
 * - `../assets`: relative to the design's folder
 * - `/Assets/web`: a leading slash starts from the vault root
 *
 * `{{site}}` is the site's name and `{{design}}` the design's. A path that
 * climbs out of the vault, or into a folder Obsidian hides, throws rather
 * than saving somewhere other than the setting says. Returns "" for the vault root.
 */
export function captureFolderFor(template: string, designPath: string, site: string): string {
	return folderFor(template.trim() || DEFAULT_CAPTURE_FOLDER, designPath, { site }, "capture");
}

/** The folder for files brought into a design (pictures inside an SVG, dropped and pasted images): one for each design, beside it. */
export const DEFAULT_IMPORT_FOLDER = "assets/{{design}}";

/** Turns the import folder setting into a vault path for one design, written the same way as the capture folder. */
export function importFolderFor(template: string, designPath: string): string {
	return folderFor(template.trim() || DEFAULT_IMPORT_FOLDER, designPath, {}, "import");
}

function folderFor(template: string, designPath: string, names: { site?: string }, kind: "capture" | "import"): string {
	const parts = designPath.split("/").filter(Boolean);
	const design = (parts.pop() ?? "").replace(/\.[^.]*$/, "");
	const filled = template.replace(/\{\{\s*(site|design)\s*\}\}/gi, (_, k: string) => (k.toLowerCase() === "site" ? (names.site ?? "") : design)).replace(/\\/g, "/");
	const out = filled.startsWith("/") ? [] : parts;
	for (const raw of filled.split("/")) {
		const part = raw.trim();
		if (!part || part === ".") continue;
		if (part === "..") {
			if (!out.length) throw new Error(`The ${kind} folder "${template}" points outside the vault. Check it in the settings.`);
			out.pop();
			continue;
		}
		if (part.startsWith(".")) throw new Error(`Obsidian hides folders that start with a dot, such as "${part}". Choose another ${kind} folder in the settings.`);
		if (/[:*?"<>|]/.test(part)) throw new Error(`A folder can't be called "${part}". Check the ${kind} folder in the settings.`);
		out.push(part);
	}
	return out.join("/");
}

/** Text made safe as a file or folder name on every system; "" when nothing is left. */
export function safeName(text: string, max = 60): string {
	const clean = text
		.normalize("NFC")
		.replace(/[^\p{L}\p{N}\p{M} ._-]+/gu, "-")
		.replace(/\s+/g, " ")
		.replace(/-{2,}/g, "-")
		.slice(0, max)
		// A leading dot hides a file, and Windows drops dots and spaces at the end.
		.replace(/^[ ._-]+|[ ._-]+$/g, "");
	return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean) ? `${clean}-file` : clean;
}

const decode = (s: string) => {
	try {
		return decodeURIComponent(s);
	} catch {
		return s;
	}
};

/** The folder for a page's images: its site, or an HTML file's own name. */
export function siteFolder(url: string): string {
	try {
		const u = new URL(url);
		if (u.protocol === "file:") return safeName(decode(u.pathname).split("/").pop()!.replace(/\.[^.]*$/, "")) || "page";
		// Local servers differ by port, so each keeps its own folder.
		return safeName(u.hostname.replace(/^www\./, "") + (u.port ? `-${u.port}` : "")) || "page";
	} catch {
		return "page";
	}
}

/** A name made by a machine, such as a content hash: it says nothing about the picture. */
function isHash(name: string): boolean {
	return /^[0-9a-f-]{16,}$/i.test(name) || (/^[a-z0-9_-]{16,}$/i.test(name) && (name.match(/\d/g)?.length ?? 0) >= 2 && /[a-z]/.test(name) && /[A-Z]/.test(name));
}

/** The last part of an image address, without its extension. */
function nameInUrl(url: string): string {
	try {
		const u = new URL(url);
		if (u.protocol === "data:") return "";
		// Image resizers carry the picture's own address in a parameter.
		const inner = u.searchParams.get("url") ?? u.searchParams.get("src");
		const path = inner ? inner.split(/[?#]/)[0] : u.pathname;
		return safeName(decode(path.split("/").filter(Boolean).pop() ?? "").replace(/\.[a-z0-9]{2,5}$/i, ""));
	} catch {
		return "";
	}
}

/**
 * What to call a saved image, without its extension: the picture's own file
 * name, or its label when that says nothing. An icon has only a label.
 */
export function assetName(asset: { kind: "url" | "svg"; value: string; label?: string }): string {
	const label = safeName(asset.label ?? "", 40).toLowerCase().replace(/ /g, "-");
	if (asset.kind === "svg") return label || "icon";
	const own = nameInUrl(asset.value);
	return own && !isHash(own) ? own : label || own || "image";
}

/** A free name in a folder: "hero.jpg", then "hero-2.jpg". Unnamed ones count from 1. `taken` holds lower-case names. */
export function freeName(base: string, ext: string, taken: Set<string>): string {
	const counted = base === "icon" || base === "image";
	for (let n = 1; ; n++) {
		const name = `${base}${n > 1 || counted ? `-${n}` : ""}.${ext}`;
		if (!taken.has(name.toLowerCase())) return name;
	}
}
