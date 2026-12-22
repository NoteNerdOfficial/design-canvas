import { ItemView, Notice, TFile, WorkspaceLeaf, setIcon } from "obsidian";
import { VIEWPORT_HEIGHT, VIEWPORTS, WebviewTag, addCapturesToDesign, capturePage, createWebview, loadPage, normalizeUrl, setViewport } from "../capture/capturer";
import { designViewFor } from "../mcp/tools";
import type DesignCanvasPlugin from "../main";
import { DESIGN_EXTENSION } from "./DesignView";

export const VIEW_TYPE_CAPTURE = "design-canvas-capture";

const NEW_DESIGN = "\u0000new";

/** Browse to a page and capture it into a design as editable layers. */
export class CaptureView extends ItemView {
	private webview: WebviewTag | null = null;
	private urlInput!: HTMLInputElement;
	private stage!: HTMLElement;
	private status!: HTMLElement;
	private captureBtn!: HTMLButtonElement;
	private targetSelect!: HTMLSelectElement;
	private preview = 1440;
	private widths = new Set<number>([1440]);
	private busy = false;
	private resizeObserver: ResizeObserver | null = null;

	constructor(leaf: WorkspaceLeaf, private readonly plugin: DesignCanvasPlugin) {
		super(leaf);
	}

	getViewType(): string {
		return VIEW_TYPE_CAPTURE;
	}

	getDisplayText(): string {
		return "Capture website";
	}

	getIcon(): string {
		return "globe";
	}

	async onOpen(): Promise<void> {
		const root = this.contentEl;
		root.empty();
		root.addClass("dc-capture");
		const bar = root.createDiv({ cls: "dc-capture-bar" });
		const form = bar.createEl("form", { cls: "dc-capture-url" });
		this.urlInput = form.createEl("input", { type: "text", placeholder: "Web address, such as example.com" });
		this.urlInput.spellcheck = false;
		const go = form.createEl("button", { attr: { type: "submit", "aria-label": "Load page" } });
		setIcon(go, "arrow-right");
		form.addEventListener("submit", (e) => {
			e.preventDefault();
			void this.loadUrl();
		});

		const sizes = bar.createDiv({ cls: "dc-capture-sizes" });
		for (const vp of VIEWPORTS) {
			const chip = sizes.createEl("label", { cls: "dc-capture-size" });
			const box = chip.createEl("input", { type: "checkbox" });
			box.checked = this.widths.has(vp.width);
			box.addEventListener("change", () => {
				if (box.checked) this.widths.add(vp.width);
				else this.widths.delete(vp.width);
				this.updateButton();
			});
			const name = chip.createSpan({ text: `${vp.label} ${vp.width}` });
			name.addEventListener("click", (e) => {
				// Clicking the name previews that width; the box chooses what to capture.
				e.preventDefault();
				void this.showWidth(vp.width);
			});
		}

		const right = bar.createDiv({ cls: "dc-capture-target" });
		right.createSpan({ text: "Into" });
		this.targetSelect = right.createEl("select", { cls: "dropdown" });
		this.targetSelect.addEventListener("focus", () => this.fillTargets());
		this.captureBtn = right.createEl("button", { cls: "mod-cta", text: "Capture" });
		this.captureBtn.addEventListener("click", () => void this.capture());

		this.stage = root.createDiv({ cls: "dc-capture-stage" });
		const empty = this.stage.createDiv({ cls: "dc-capture-empty" });
		empty.createEl("p", { text: "Enter a web address to load a page, then capture it as editable layers." });
		empty.createEl("p", { cls: "dc-muted", text: "Pages load in a private session that shares nothing with Obsidian. Capture only pages you have the right to use." });
		this.status = root.createDiv({ cls: "dc-capture-status" });
		this.fillTargets();
		this.updateButton();
		this.resizeObserver = new ResizeObserver(() => this.fit());
		this.resizeObserver.observe(this.stage);
		window.setTimeout(() => this.urlInput.focus(), 50);
	}

	async onClose(): Promise<void> {
		this.resizeObserver?.disconnect();
		this.webview?.remove();
		this.webview = null;
	}

	/** Loads a URL (used by the command and by agents). */
	async openUrl(url: string): Promise<void> {
		this.urlInput.value = url;
		await this.loadUrl();
	}

	private setStatus(msg: string, error = false): void {
		this.status.setText(msg);
		this.status.toggleClass("is-error", error);
	}

	private updateButton(): void {
		this.captureBtn.disabled = this.busy || !this.webview || this.widths.size === 0;
		const n = this.widths.size;
		this.captureBtn.setText(n > 1 ? `Capture ${n} sizes` : "Capture");
	}

	/** Chooses the design that captures go into. */
	setTarget(path: string): void {
		this.fillTargets();
		if (Array.from(this.targetSelect.options).some((o) => o.value === path)) this.targetSelect.value = path;
	}

	private fillTargets(): void {
		const current = this.targetSelect.value;
		this.targetSelect.empty();
		this.targetSelect.createEl("option", { value: NEW_DESIGN, text: "New design" });
		const files = this.app.vault.getFiles().filter((f) => f.extension === DESIGN_EXTENSION);
		const recent = this.plugin.lastDesignPath;
		files.sort((a, b) => (a.path === recent ? -1 : b.path === recent ? 1 : b.stat.mtime - a.stat.mtime));
		for (const f of files) this.targetSelect.createEl("option", { value: f.path, text: f.basename });
		this.targetSelect.value = files.some((f) => f.path === current) ? current : files.some((f) => f.path === recent) && recent ? recent : NEW_DESIGN;
	}

	private ensureWebview(): WebviewTag {
		if (this.webview) return this.webview;
		this.stage.empty();
		const frame = this.stage.createDiv({ cls: "dc-capture-frame" });
		const wv = createWebview(frame);
		wv.addEventListener("did-navigate", () => (this.urlInput.value = wv.getURL()));
		wv.addEventListener("did-navigate-in-page", () => (this.urlInput.value = wv.getURL()));
		this.webview = wv;
		this.sizeWebview(this.preview);
		return wv;
	}

	private sizeWebview(width: number): void {
		if (!this.webview) return;
		this.webview.style.width = `${width}px`;
		this.webview.style.height = `${VIEWPORT_HEIGHT}px`;
		this.fit();
	}

	/** Scales the page preview down to fit the pane. */
	private fit(): void {
		const frame = this.webview?.parentElement;
		if (!frame || !this.webview) return;
		const width = parseFloat(this.webview.style.width) || this.preview;
		const avail = Math.max(100, this.stage.clientWidth - 32);
		const scale = Math.min(1, avail / width);
		frame.style.width = `${width * scale}px`;
		frame.style.height = `${VIEWPORT_HEIGHT * scale}px`;
		this.webview.style.transform = `scale(${scale})`;
	}

	private async showWidth(width: number): Promise<void> {
		this.preview = width;
		this.sizeWebview(width);
	}

	private async loadUrl(): Promise<void> {
		let url: string;
		try {
			url = normalizeUrl(this.urlInput.value);
		} catch (err) {
			this.setStatus((err as Error).message, true);
			return;
		}
		const wv = this.ensureWebview();
		this.setStatus(`Loading ${url}…`);
		this.updateButton();
		try {
			await loadPage(wv, url);
			this.setStatus("Ready to capture.");
		} catch (err) {
			this.setStatus((err as Error).message, true);
		}
		this.updateButton();
	}

	private async capture(): Promise<void> {
		const wv = this.webview;
		if (!wv || this.busy) return;
		this.busy = true;
		this.updateButton();
		const widths = [...this.widths].sort((a, b) => b - a);
		try {
			const pages = await capturePage(wv, widths, (m) => this.setStatus(m));
			await setViewport(wv, this.preview);
			this.fit();
			let path = this.targetSelect.value;
			if (path === NEW_DESIGN) {
				const f: TFile = await this.plugin.createDesign(undefined, undefined, false);
				path = f.path;
			}
			const view = await designViewFor(this.app, path);
			await addCapturesToDesign(this.app, view, pages, (m) => this.setStatus(m));
			const truncated = pages.some((p) => p.truncated);
			this.setStatus(`Captured ${pages.length === 1 ? "1 frame" : `${pages.length} frames`} into ${view.file?.basename ?? "the design"}.${truncated ? " The page was very large, so only its first part was captured." : ""}`);
			this.app.workspace.setActiveLeaf(view.leaf, { focus: true });
			this.fillTargets();
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			this.setStatus(`Capture failed: ${msg}`, true);
			new Notice(`Capture failed: ${msg}`);
		} finally {
			this.busy = false;
			this.updateButton();
		}
	}
}
