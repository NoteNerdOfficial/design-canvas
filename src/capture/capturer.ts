import { App, FileSystemAdapter, Platform, TFile, TFolder, normalizePath, requestUrl } from "obsidian";
import { IMAGE_EXTENSIONS } from "../engine/types";
import { CaptureAsset, ConvertedFrame, collectAssets, convertPage, insertCaptures } from "./convert";
import type { CapturedPage } from "./types";
import { walkerScript } from "./walker";
import { fileUrl, normalizeUrl } from "../engine/capture-address";
import { CAPTURES_FOLDER, assetName, captureFolderFor, freeName, siteFolder } from "../engine/capture-files";
import { sizedSvg } from "../engine/svg-size";

export { fileUrl, normalizeUrl };
import type { DesignView } from "../view/DesignView";

/** The parts of Electron's webview element this uses. */
export interface WebviewTag extends HTMLElement {
	src: string;
	executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>;
	getURL(): string;
	stop(): void;
	insertCSS(css: string): Promise<string>;
}

export const VIEWPORTS = [
	{ id: "desktop", label: "Desktop", width: 1440 },
	{ id: "tablet", label: "Tablet", width: 768 },
	{ id: "mobile", label: "Mobile", width: 390 },
] as const;

/** Viewport height while capturing; units such as vh resolve against it. */
export const VIEWPORT_HEIGHT = 900;
const MAX_ASSET_BYTES = 8 * 1024 * 1024;

/**
 * Like normalizeUrl, and a path inside the vault ("Sites/landing.html")
 * becomes that file. HTML files only, so a typed note name isn't loaded as a page.
 */
export function captureAddress(app: App, input: string): string {
	const typed = input.trim().replace(/^(["'])(.*)\1$/, "$2").replace(/^\/+/, "");
	const adapter = app.vault.adapter;
	if (adapter instanceof FileSystemAdapter && /\.html?$/i.test(typed)) {
		const file = app.vault.getFileByPath(typed);
		if (file) return fileUrl(adapter.getFullPath(file.path));
	}
	const env = (window as unknown as { process?: { env?: Record<string, string | undefined> } }).process?.env;
	return normalizeUrl(input, env?.HOME ?? env?.USERPROFILE ?? "");
}

/**
 * A webview in its own in-memory session, so captured sites share no
 * cookies or storage with Obsidian.
 */
export function createWebview(parent: HTMLElement): WebviewTag {
	const wv = parent.createEl("webview" as "div") as unknown as WebviewTag;
	wv.setAttribute("partition", "design-canvas-capture");
	wv.setAttribute("webpreferences", "contextIsolation=yes, javascript=yes");
	wv.addClass("dc-webview");
	return wv;
}

function waitFor(wv: WebviewTag, event: string, timeoutMs: number): Promise<void> {
	return new Promise((resolve, reject) => {
		const timer = window.setTimeout(() => {
			wv.removeEventListener(event, done);
			reject(new Error("The page took too long to load."));
		}, timeoutMs);
		const done = () => {
			window.clearTimeout(timer);
			wv.removeEventListener(event, done);
			resolve();
		};
		wv.addEventListener(event, done);
	});
}

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

/** Loads a URL and waits until the page has stopped loading. */
export async function loadPage(wv: WebviewTag, url: string): Promise<void> {
	const failed = new Promise<never>((_, reject) => {
		const onFail = (e: Event) => {
			const ev = e as Event & { errorCode?: number; errorDescription?: string; isMainFrame?: boolean };
			// -3 is an aborted load, which a redirect causes.
			if (ev.isMainFrame === false || ev.errorCode === -3) return;
			wv.removeEventListener("did-fail-load", onFail);
			reject(new Error(`Could not load the page: ${ev.errorDescription ?? "unknown error"}`));
		};
		wv.addEventListener("did-fail-load", onFail);
	});
	const loaded = waitFor(wv, "did-stop-loading", 30000);
	wv.src = url;
	await Promise.race([loaded, failed]);
	// No scrollbar: a phone has none taking up width, so the page lays out at the full width chosen.
	await wv.insertCSS("::-webkit-scrollbar { width: 0 !important; height: 0 !important; } html { scrollbar-width: none; }").catch(() => "");
	// Give web fonts and late scripts a moment.
	await sleep(400);
	await wv.executeJavaScript("document.fonts ? document.fonts.ready.then(() => true) : true").catch(() => true);
}

/** Resizes the webview and waits until the page sees the new width. */
export async function setViewport(wv: WebviewTag, width: number): Promise<void> {
	wv.style.width = `${width}px`;
	wv.style.height = `${VIEWPORT_HEIGHT}px`;
	let w = 0;
	for (let i = 0; i < 40; i++) {
		await sleep(75);
		w = Number(await wv.executeJavaScript("window.innerWidth").catch(() => 0));
		if (Math.abs(w - width) <= 1) break;
	}
	if (Math.abs(w - width) > 1) throw new Error(`Could not resize the page to ${width} px (it stayed at ${w} px).`);
	await sleep(350);
}

/** Captures the loaded page at each width, widest first. */
export async function capturePage(wv: WebviewTag, widths: number[], onStep?: (msg: string) => void, selector?: string): Promise<CapturedPage[]> {
	const out: CapturedPage[] = [];
	for (const [i, width] of widths.entries()) {
		onStep?.(`Capturing at ${width} px…`);
		await setViewport(wv, width);
		// A chosen element needs no scroll through the page; it may be hidden at another width.
		const page = (await wv.executeJavaScript(walkerScript(4000, i === 0 && !selector, selector))) as CapturedPage;
		if (selector && page.width <= 1 && page.height <= 1) throw new Error(`The selection isn't shown at ${width} px.`);
		out.push(page);
	}
	return out;
}

const MIME_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "image/avif": "avif", "image/bmp": "bmp" };

function decodeDataUrl(url: string): { data: ArrayBuffer; mime: string } | null {
	const m = /^data:([^;,]+)((?:;[^;,]+)*?)(;base64)?,(.*)$/s.exec(url);
	if (!m) return null;
	if (m[3]) {
		const bin = atob(m[4]);
		const bytes = new Uint8Array(bin.length);
		for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
		return { data: bytes.buffer, mime: m[1] };
	}
	return { data: new TextEncoder().encode(decodeURIComponent(m[4])).buffer, mime: m[1] };
}

/** An image as saved: SVGs get a size of their own, so they draw as images anywhere. */
async function fetchAsset(asset: CaptureAsset): Promise<{ data: ArrayBuffer; ext: string } | null> {
	const got = await fetchRaw(asset);
	if (!got || got.ext !== "svg") return got;
	return { data: new TextEncoder().encode(sizedSvg(new TextDecoder().decode(got.data))).buffer, ext: "svg" };
}

async function fetchRaw(asset: CaptureAsset): Promise<{ data: ArrayBuffer; ext: string } | null> {
	if (asset.kind === "svg") return { data: new TextEncoder().encode(asset.value).buffer, ext: "svg" };
	if (asset.value.startsWith("data:")) {
		const d = decodeDataUrl(asset.value);
		const ext = d && MIME_EXT[d.mime];
		return d && ext && d.data.byteLength <= MAX_ASSET_BYTES ? { data: d.data, ext } : null;
	}
	// Images on a page from a file: read through Obsidian's own address for files on this computer; nothing goes over the network.
	if (asset.value.startsWith("file:")) return readLocalAsset(asset.value);
	const res = await requestUrl({ url: asset.value, throw: false });
	if (res.status >= 400) return null;
	const mime = (res.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
	const fromPath = new URL(asset.value).pathname.split(".").pop()?.toLowerCase() ?? "";
	const ext = MIME_EXT[mime] ?? (IMAGE_EXTENSIONS.includes(fromPath) ? fromPath : null);
	if (!ext || res.arrayBuffer.byteLength > MAX_ASSET_BYTES) return null;
	return { data: res.arrayBuffer, ext };
}

async function readLocalAsset(url: string): Promise<{ data: ArrayBuffer; ext: string } | null> {
	try {
		let path = decodeURIComponent(new URL(url).pathname);
		if (/^\/[a-z]:\//i.test(path)) path = path.slice(1);
		const ext = path.split(".").pop()?.toLowerCase() ?? "";
		if (!IMAGE_EXTENSIONS.includes(ext)) return null;
		// Obsidian's address for a file on disk: its prefix, then the full path without the leading slash ("Users/…" or "C:/…").
		const res = await window.fetch(Platform.resourcePathPrefix + encodeURI(path.replace(/^\/+/, "")));
		if (!res.ok) return null;
		const data = await res.arrayBuffer();
		return data.byteLength <= MAX_ASSET_BYTES ? { data, ext } : null;
	} catch {
		return null;
	}
}

/** The folder for a page's images, not made yet: from the setting, or null for a folder per site where Obsidian puts attachments. */
async function captureFolder(app: App, url: string, designPath: string, setting: string | null): Promise<string> {
	if (setting !== null) return captureFolderFor(setting, designPath, siteFolder(url));
	const beside = await app.fileManager.getAvailablePathForAttachment("capture.svg", designPath);
	return normalizePath(`${beside.split("/").slice(0, -1).join("/")}/${CAPTURES_FOLDER}/${siteFolder(url)}`);
}

/** Makes a folder and those above it, using ones already there even if typed in another case. */
async function makeFolder(app: App, path: string): Promise<TFolder> {
	let at = app.vault.getRoot();
	for (const part of path.split("/").filter(Boolean)) {
		const there = at.children.find((c): c is TFolder => c instanceof TFolder && c.name.toLowerCase() === part.toLowerCase());
		at = there ?? (await app.vault.createFolder(at.isRoot() ? part : `${at.path}/${part}`));
	}
	return at;
}

const sameBytes = (a: ArrayBuffer, b: ArrayBuffer) => {
	if (a.byteLength !== b.byteLength) return false;
	const x = new Uint8Array(a);
	const y = new Uint8Array(b);
	return x.every((v, i) => v === y[i]);
};

/** Downloads the page's images and icons into the site's folder, using a file already there when it is the same; returns vault paths by asset key. */
export async function saveAssets(app: App, pages: CapturedPage[], sourcePath: string, setting: string | null, onStep?: (msg: string) => void): Promise<Map<string, string>> {
	const assets = new Map<string, CaptureAsset>();
	for (const p of pages) for (const a of collectAssets(p)) if (assets.size < 80 && !assets.has(a.key)) assets.set(a.key, a);
	const paths = new Map<string, string>();
	const list = [...assets.values()];
	if (!list.length) return paths;
	// Worked out first: a folder that can't be used stops here, not after the downloads.
	const wanted = await captureFolder(app, pages[0].url, sourcePath, setting);
	let folder: TFolder | null = null;
	const files: TFile[] = [];
	const save = async (a: CaptureAsset, got: { data: ArrayBuffer; ext: string }): Promise<string> => {
		if (!folder) {
			folder = await makeFolder(app, wanted);
			for (const f of folder.children) if (f instanceof TFile) files.push(f);
		}
		for (const f of files) {
			if (f.extension.toLowerCase() === got.ext && f.stat.size === got.data.byteLength && sameBytes(await app.vault.readBinary(f), got.data)) return f.path;
		}
		const name = freeName(assetName(a), got.ext, new Set(files.map((f) => f.name.toLowerCase())));
		const file = await app.vault.createBinary(folder.isRoot() ? name : `${folder.path}/${name}`, got.data);
		files.push(file);
		return file.path;
	};
	// A few downloads at a time, then saved one by one so names and copies are settled in order.
	for (let i = 0; i < list.length; i += 6) {
		onStep?.(`Saving images ${Math.min(i + 6, list.length)} of ${list.length}…`);
		const batch = list.slice(i, i + 6);
		const got = await Promise.all(batch.map((a) => fetchAsset(a).catch(() => null)));
		for (let j = 0; j < batch.length; j++) {
			const g = got[j];
			if (!g) continue;
			try {
				paths.set(batch[j].key, await save(batch[j], g));
			} catch {
				// Images that cannot be downloaded or saved become grey placeholders.
			}
		}
	}
	return paths;
}

/** Converts captured pages, saves their images and adds them to a design as frames. `folder` is the capture folder setting, null to follow Obsidian's. */
export async function addCapturesToDesign(app: App, view: DesignView, pages: CapturedPage[], folder: string | null, onStep?: (msg: string) => void): Promise<string[]> {
	const paths = await saveAssets(app, pages, view.file?.path ?? "", folder, onStep);
	onStep?.("Building layers…");
	const frames: ConvertedFrame[] = pages.map((p) => {
		const preset = VIEWPORTS.find((v) => v.width === p.width)?.label;
		const title = (p.title || new URL(p.url).hostname).slice(0, 60);
		const size = preset ? `${preset}, ${p.width}` : `${p.width}`;
		return convertPage(p, { name: `${title} (${size})`, assetPath: (k) => paths.get(k) ?? null });
	});
	const roots = insertCaptures(view.editor, frames);
	view.editor.zoomToSelection();
	return roots;
}

/** Loads and captures a page in a hidden webview, for agents. */
export async function captureOffscreen(url: string, widths: number[]): Promise<CapturedPage[]> {
	const wv = createWebview(activeDocument.body);
	wv.addClass("dc-webview-offscreen");
	try {
		wv.style.width = `${widths[0]}px`;
		wv.style.height = `${VIEWPORT_HEIGHT}px`;
		await loadPage(wv, url);
		return await capturePage(wv, widths);
	} finally {
		wv.remove();
	}
}
