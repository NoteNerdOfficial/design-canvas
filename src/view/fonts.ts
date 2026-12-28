import { App, Notice, Platform, TAbstractFile, TFile, TFolder, normalizePath } from "obsidian";
import { HAND_FONT } from "../engine/kit-parts";
import handFont from "./patrick-hand.woff2";
import { type FontInfo, type Inflaters, readFont } from "../engine/font-info";

/**
 * The fonts text can use: the ones installed on this computer, the ones that
 * come with Obsidian, and the user's own font files, kept in a vault folder
 * so designs look the same wherever the vault goes.
 */

/** One of a family's styles. */
export interface FontStyle {
	weight: number;
	italic: boolean;
}

interface LocalFont {
	family: string;
	fullName: string;
	style: string;
	blob(): Promise<Blob>;
}

export const FONT_EXTENSIONS = ["ttf", "otf", "woff", "woff2"];
/** Always offered, installed or not: they work everywhere, or fall back well. */
const BASICS = ["Inter", "system-ui", "Arial", "Georgia", "Helvetica Neue", "Menlo", HAND_FONT, "Times New Roman"];

let app: App | null = null;
let folder = "Design fonts";
let onChange: (() => void) | null = null;
let local: Promise<LocalFont[]> | null = null;
const custom = new Map<string, { info: FontInfo; faces: FontStyle[] }>();
let loaded: FontFace[] = [];
const infos = new Map<string, Promise<FontInfo | null>>();
let run = 0;

function inflaters(): Inflaters {
	if (!Platform.isDesktop) return {};
	// eslint-disable-next-line @typescript-eslint/no-require-imports -- Node modules come from Electron at run time and must be loaded with require() in Obsidian.
	const zlib = require("zlib") as typeof import("zlib");
	return { zlib: (d) => new Uint8Array(zlib.inflateSync(d)), brotli: (d) => new Uint8Array(zlib.brotliDecompressSync(d)) };
}

/** Fonts installed on this computer; none where the app can't ask. */
function installed(): Promise<LocalFont[]> {
	return (local ??= (async () => {
		const ask = (window as unknown as { queryLocalFonts?: () => Promise<LocalFont[]> }).queryLocalFonts;
		if (!ask) return [];
		try {
			return await ask.call(window);
		} catch {
			return [];
		}
	})());
}

const WEIGHT_WORDS: [RegExp, number][] = [
	[/thin|hairline/i, 100],
	[/(extra|ultra)[ -]?light/i, 200],
	[/semi[ -]?light|light/i, 300],
	[/medium/i, 500],
	[/(semi|demi)[ -]?bold|demi/i, 600],
	[/(extra|ultra)[ -]?bold|heavy/i, 800],
	[/black/i, 900],
	[/bold/i, 700],
];

/** The weight a style's name means: "Semi Bold Italic" is 600. */
export function weightOf(style: string): number {
	return WEIGHT_WORDS.find(([re]) => re.test(style))?.[1] ?? 400;
}

export function customFamilies(): string[] {
	return [...custom.keys()].sort((a, b) => a.localeCompare(b));
}

/** Every family that can be chosen, sorted. */
export async function allFamilies(): Promise<string[]> {
	const names = new Set([...BASICS, ...custom.keys()]);
	// Names starting with a dot are the system's own, not meant to be picked.
	for (const f of await installed()) if (!f.family.startsWith(".")) names.add(f.family);
	return [...names].sort((a, b) => a.localeCompare(b));
}

/** The styles a family comes in; null when that isn't known, or it is variable. */
export async function familyFaces(family: string): Promise<FontStyle[] | null> {
	const own = custom.get(family);
	if (own) return own.info.axes.some((a) => a.tag === "wght") ? null : own.faces;
	if (family === HAND_FONT) return [{ weight: 400, italic: false }];
	if (bundledUrl(family)) return null;
	const styles = (await installed()).filter((f) => f.family === family).map((f) => ({ weight: weightOf(f.style), italic: /italic|oblique/i.test(f.style) }));
	return styles.length ? styles : null;
}

/** The file behind a font the app's own styles load, such as Inter. */
function bundledUrl(family: string): string | null {
	for (const sheet of Array.from(document.styleSheets)) {
		let rules: CSSRuleList;
		try {
			rules = sheet.cssRules;
		} catch {
			continue;
		}
		for (const r of Array.from(rules)) {
			if (!(r instanceof CSSFontFaceRule) || r.style.getPropertyValue("font-family").replace(/["']/g, "").trim() !== family) continue;
			if (/italic/.test(r.style.getPropertyValue("font-style"))) continue;
			const src = /url\(["']?([^"')]+)["']?\)/.exec(r.style.getPropertyValue("src"))?.[1];
			if (src) return new URL(src, sheet.href ?? document.baseURI).href;
		}
	}
	return null;
}

/** A family's features and axes, read from its file; null when the file can't be read here. */
export function fontInfo(family: string): Promise<FontInfo | null> {
	const own = custom.get(family);
	if (own) return Promise.resolve(own.info);
	let p = infos.get(family);
	if (!p) {
		p = (async () => {
			try {
				const url = bundledUrl(family);
				if (url) return readFont(await (await window.fetch(url)).arrayBuffer(), inflaters());
				const faces = (await installed()).filter((f) => f.family === family);
				const pick = faces.find((f) => /^(regular|book|roman)$/i.test(f.style)) ?? faces[0];
				return pick ? readFont(await (await pick.blob()).arrayBuffer(), inflaters()) : null;
			} catch {
				return null;
			}
		})();
		infos.set(family, p);
	}
	return p;
}

/** Loads the font folder's files; called at start and whenever the folder changes. */
export async function loadCustomFonts(a: App, fontFolder: string, changed: () => void): Promise<void> {
	app = a;
	folder = normalizePath(fontFolder.trim() || "Design fonts");
	onChange = changed;
	const mine = ++run;
	const had = loaded.length > 0;
	const found = new Map<string, { info: FontInfo; faces: FontStyle[] }>();
	// The handwriting comes with the plugin.
	const faces: FontFace[] = [await new FontFace(HAND_FONT, handFont.slice().buffer, { weight: "400" }).load()];
	const root = a.vault.getAbstractFileByPath(folder);
	const files: TFile[] = [];
	const walk = (f: TAbstractFile) => {
		if (f instanceof TFolder) f.children.forEach(walk);
		else if (f instanceof TFile && FONT_EXTENSIONS.includes(f.extension.toLowerCase())) files.push(f);
	};
	if (root) walk(root);
	for (const f of files) {
		try {
			const data = await a.vault.readBinary(f);
			// A file this can't read into still works as a font, under its file's name.
			const info = readFont(data, inflaters()) ?? { family: "", features: new Map<string, string>(), axes: [], weight: weightOf(f.basename), italic: /italic|oblique/i.test(f.basename) };
			const family = info.family || f.basename.replace(/[-_ ]?(variable\w*|thin|extra|ultra|semi|demi|light|regular|medium|bold|black|heavy|italic|oblique)+$/gi, "").trim() || f.basename;
			const wght = info.axes.find((x) => x.tag === "wght");
			const face = new FontFace(family, data, { weight: wght ? `${wght.min} ${wght.max}` : String(info.weight), style: info.italic ? "italic" : "normal" });
			await face.load();
			faces.push(face);
			const entry = found.get(family) ?? { info, faces: [] };
			if (!info.italic) entry.info = info;
			entry.faces.push({ weight: info.weight, italic: info.italic });
			found.set(family, entry);
		} catch {
			new Notice(`${f.name} isn't a font this can use.`);
		}
	}
	// A newer load started meanwhile and will finish the job.
	if (mine !== run) return;
	unloadCustomFonts();
	for (const f of faces) document.fonts.add(f);
	loaded = faces;
	for (const [k, v] of found) custom.set(k, v);
	if (had || faces.length) changed();
}

/** Takes the user's fonts out of the page. */
export function unloadCustomFonts(): void {
	for (const f of loaded) document.fonts.delete(f);
	loaded = [];
	custom.clear();
}

export function inFontFolder(file: TAbstractFile, oldPath?: string): boolean {
	const p = (path: string) => path === folder || path.startsWith(folder + "/");
	return p(file.path) || (!!oldPath && p(oldPath));
}

/** Asks for font files and copies them into the font folder. Resolves to the families added. */
export function addCustomFonts(): Promise<string[]> {
	const a = app;
	if (!a) return Promise.resolve([]);
	return new Promise((resolve) => {
		const input = activeDocument.body.createEl("input", { type: "file", attr: { accept: FONT_EXTENSIONS.map((e) => `.${e}`).join(","), multiple: "" } });
		input.hide();
		input.addEventListener("cancel", () => {
			input.remove();
			resolve([]);
		});
		input.addEventListener("change", () => {
			const files = [...(input.files ?? [])];
			input.remove();
			void (async () => {
				const before = new Set(custom.keys());
				if (files.length && !a.vault.getAbstractFileByPath(folder)) await a.vault.createFolder(folder).catch(() => undefined);
				for (const f of files) {
					const path = normalizePath(`${folder}/${f.name}`);
					const there = a.vault.getAbstractFileByPath(path);
					if (there instanceof TFile) await a.vault.modifyBinary(there, await f.arrayBuffer());
					else await a.vault.createBinary(path, await f.arrayBuffer());
				}
				if (files.length && onChange) await loadCustomFonts(a, folder, onChange);
				resolve(customFamilies().filter((x) => !before.has(x)));
			})().catch((err: Error) => {
				new Notice(`Couldn't add the fonts: ${err.message}`);
				resolve([]);
			});
		});
		input.click();
	});
}

export const fontFolder = () => folder;
