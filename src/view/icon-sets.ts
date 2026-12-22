/**
 * Icon sets that can be downloaded into the vault: open-licence sets from
 * the Iconify JSON packages, served by the jsDelivr CDN. Kept free of
 * obsidian imports so it can be tested.
 */

export interface DownloadableSet {
	id: string;
	name: string;
	count: string;
	style: string;
	license: string;
	author: string;
	size: string;
	url: string;
}

const pkg = (prefix: string) => `https://cdn.jsdelivr.net/npm/@iconify-json/${prefix}@1/icons.json`;

export const DOWNLOADABLE_SETS: DownloadableSet[] = [
	{ id: "tabler", name: "Tabler", count: "7,000", style: "outline and filled", license: "MIT", author: "Paweł Kuna", size: "2.4 MB", url: pkg("tabler") },
	{ id: "ph", name: "Phosphor", count: "9,000", style: "six weights", license: "MIT", author: "Phosphor Icons", size: "4.6 MB", url: pkg("ph") },
	{ id: "heroicons", name: "Heroicons", count: "1,300", style: "outline and solid", license: "MIT", author: "Refactoring UI", size: "0.6 MB", url: pkg("heroicons") },
	{ id: "ri", name: "Remix Icon", count: "3,200", style: "line and fill", license: "Apache 2.0", author: "Remix Design", size: "1.1 MB", url: pkg("ri") },
	{ id: "material-symbols", name: "Material Symbols", count: "15,800", style: "outlined, rounded and sharp", license: "Apache 2.0", author: "Google", size: "8.5 MB", url: pkg("material-symbols") },
];

/** A downloaded set as saved in the vault. */
export interface DownloadedSet {
	id: string;
	name: string;
	license: string;
	author: string;
	width: number;
	height: number;
	/** Icon name to its SVG body, or [body, width, height] when its size differs. */
	icons: Record<string, string | [string, number, number]>;
}

interface IconifyIcon {
	body: string;
	width?: number;
	height?: number;
	hidden?: boolean;
}
interface IconifyAlias {
	parent: string;
	width?: number;
	height?: number;
	rotate?: number;
	hFlip?: boolean;
	vFlip?: boolean;
}
interface IconifyJson {
	width?: number;
	height?: number;
	icons: Record<string, IconifyIcon>;
	aliases?: Record<string, IconifyAlias>;
}

/** Turns a downloaded Iconify package into the smaller form saved in the vault. */
export function packSet(info: DownloadableSet, raw: unknown): DownloadedSet {
	const json = raw as IconifyJson;
	if (!json || typeof json !== "object" || !json.icons || typeof json.icons !== "object") throw new Error("The download wasn't an icon set.");
	const width = json.width ?? 16;
	const height = json.height ?? 16;
	const icons: DownloadedSet["icons"] = {};
	const put = (name: string, body: string, w: number, h: number) => (icons[name] = w === width && h === height ? body : [body, w, h]);
	for (const [name, icon] of Object.entries(json.icons)) {
		if (icon.hidden || typeof icon.body !== "string") continue;
		put(name, icon.body, icon.width ?? width, icon.height ?? height);
	}
	// Plain aliases (other names for an icon) are kept; turned or flipped ones are left out.
	for (const [name, alias] of Object.entries(json.aliases ?? {})) {
		const parent = json.icons[alias.parent];
		if (!parent || alias.rotate || alias.hFlip || alias.vFlip || icons[name]) continue;
		put(name, parent.body, alias.width ?? parent.width ?? width, alias.height ?? parent.height ?? height);
	}
	return { id: info.id, name: info.name, license: info.license, author: info.author, width, height, icons };
}

/** An icon of a downloaded set as SVG markup, for the canvas to draw. */
export function downloadedSvg(set: DownloadedSet, name: string): string | null {
	const icon = set.icons[name];
	if (icon === undefined) return null;
	const [body, w, h] = typeof icon === "string" ? [icon, set.width, set.height] : icon;
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${body}</svg>`;
}
