import { App, requestUrl } from "obsidian";
import { IMAGE_EXTENSIONS } from "../engine/types";
import { saveAttachment } from "../view/images";
import { CaptureAsset, ConvertedFrame, collectAssets, convertPage, insertCaptures } from "./convert";
import type { CapturedPage } from "./types";
import { walkerScript } from "./walker";
import type { DesignView } from "../view/DesignView";

/** The parts of Electron's webview element this uses. */
export interface WebviewTag extends HTMLElement {
	src: string;
	executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>;
	getURL(): string;
	stop(): void;
}

export const VIEWPORTS = [
	{ id: "desktop", label: "Desktop", width: 1440 },
	{ id: "tablet", label: "Tablet", width: 768 },
	{ id: "mobile", label: "Mobile", width: 390 },
] as const;

/** Viewport height while capturing; units such as vh resolve against it. */
export const VIEWPORT_HEIGHT = 900;
const MAX_ASSET_BYTES = 8 * 1024 * 1024;

/** Accepts "example.com" as well as full URLs; only http and https. */
export function normalizeUrl(input: string): string {
	let s = input.trim();
	if (!s) throw new Error("Enter a web address.");
	if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
		// Local addresses usually serve plain http; everything else defaults to https.
		const local = /^(localhost|127(?:\.\d+){3}|\[::1\]|[^/:]+\.localhost)(?=[:/]|$)/i.test(s);
		s = `${local ? "http" : "https"}://${s}`;
	}
	const url = new URL(s);
	if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Only http and https pages can be captured.");
	return url.href;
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
export async function capturePage(wv: WebviewTag, widths: number[], onStep?: (msg: string) => void): Promise<CapturedPage[]> {
	const out: CapturedPage[] = [];
	for (const [i, width] of widths.entries()) {
		onStep?.(`Capturing at ${width} px…`);
		await setViewport(wv, width);
		const page = (await wv.executeJavaScript(walkerScript(4000, i === 0))) as CapturedPage;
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

async function fetchAsset(asset: CaptureAsset): Promise<{ data: ArrayBuffer; ext: string } | null> {
	if (asset.kind === "svg") return { data: new TextEncoder().encode(asset.value).buffer, ext: "svg" };
	if (asset.value.startsWith("data:")) {
		const d = decodeDataUrl(asset.value);
		const ext = d && MIME_EXT[d.mime];
		return d && ext && d.data.byteLength <= MAX_ASSET_BYTES ? { data: d.data, ext } : null;
	}
	const res = await requestUrl({ url: asset.value, throw: false });
	if (res.status >= 400) return null;
	const mime = (res.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
	const fromPath = new URL(asset.value).pathname.split(".").pop()?.toLowerCase() ?? "";
	const ext = MIME_EXT[mime] ?? (IMAGE_EXTENSIONS.includes(fromPath) ? fromPath : null);
	if (!ext || res.arrayBuffer.byteLength > MAX_ASSET_BYTES) return null;
	return { data: res.arrayBuffer, ext };
}

/** Downloads the page's images and icons into the vault; returns vault paths by asset key. */
export async function saveAssets(app: App, pages: CapturedPage[], sourcePath: string, onStep?: (msg: string) => void): Promise<Map<string, string>> {
	const assets = new Map<string, CaptureAsset>();
	for (const p of pages) for (const a of collectAssets(p)) if (assets.size < 80) assets.set(a.key, a);
	const host = (() => {
		try {
			return new URL(pages[0].url).hostname.replace(/^www\./, "").replace(/[^a-z0-9.-]/gi, "-");
		} catch {
			return "page";
		}
	})();
	const paths = new Map<string, string>();
	let n = 0;
	const list = [...assets.values()];
	// A few downloads at a time.
	for (let i = 0; i < list.length; i += 6) {
		onStep?.(`Saving images ${Math.min(i + 6, list.length)} of ${list.length}…`);
		await Promise.all(
			list.slice(i, i + 6).map(async (a) => {
				try {
					const got = await fetchAsset(a);
					if (!got) return;
					const file = await saveAttachment(app, `${host} ${++n}.${got.ext}`, got.data, sourcePath);
					paths.set(a.key, file.path);
				} catch {
					// Images that cannot be downloaded become grey placeholders.
				}
			}),
		);
	}
	return paths;
}

/** Converts captured pages, saves their images and adds them to a design as frames. */
export async function addCapturesToDesign(app: App, view: DesignView, pages: CapturedPage[], onStep?: (msg: string) => void): Promise<string[]> {
	const paths = await saveAssets(app, pages, view.file?.path ?? "", onStep);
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
