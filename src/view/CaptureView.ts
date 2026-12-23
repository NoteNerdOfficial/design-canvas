import { App, FuzzySuggestModal, ItemView, Notice, TFile, WorkspaceLeaf, setIcon, setTooltip } from "obsidian";
import { Dropdown, dropdown } from "./popover";
import { VIEWPORT_HEIGHT, VIEWPORTS, WebviewTag, addCapturesToDesign, capturePage, createWebview, loadPage, captureAddress, setViewport } from "../capture/capturer";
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
	private targetDropdown!: Dropdown<string>;
	private target = NEW_DESIGN;
	private sizesEl: HTMLElement | null = null;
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
		this.urlInput = form.createEl("input", { type: "text", placeholder: "example.com, localhost:3000 or a path to an HTML file" });
		this.urlInput.spellcheck = false;
		setTooltip(this.urlInput, "A web address, a local server (localhost:3000, a network address, or just :3000), or an HTML file: a file:// link, a full path, or a path in the vault");
		const pick = form.createEl("button", { cls: "dc-capture-pick", attr: { type: "button", "aria-label": "Choose an HTML file from the vault" } });
		setIcon(pick, "file-code");
		setTooltip(pick, "Choose an HTML file from the vault");
		pick.addEventListener("click", () => this.pickHtml());
		const go = form.createEl("button", { attr: { type: "submit", "aria-label": "Load page" } });
		setIcon(go, "arrow-right");
		form.addEventListener("submit", (e) => {
			e.preventDefault();
			void this.loadUrl();
		});

		// A size shows the page at that width and is the one captured; Shift-click adds more sizes to capture together.
		const sizes = bar.createDiv({ cls: "dc-capture-sizes" });
		const icons: Record<string, string> = { desktop: "monitor", tablet: "tablet", mobile: "smartphone" };
		for (const vp of VIEWPORTS) {
			const chip = sizes.createEl("button", { cls: "dc-capture-size" });
			setIcon(chip.createSpan({ cls: "dc-capture-size-icon" }), icons[vp.id] ?? "monitor");
			chip.createSpan({ text: `${vp.label} ${vp.width}` });
			setTooltip(chip, `Preview and capture at ${vp.width} px wide. Shift-click to capture several sizes at once.`);
			chip.dataset.width = String(vp.width);
			chip.addEventListener("click", (e) => {
				if (e.shiftKey || e.metaKey || e.ctrlKey) {
					if (this.widths.has(vp.width) && this.widths.size > 1) this.widths.delete(vp.width);
					else this.widths.add(vp.width);
				} else {
					this.widths = new Set([vp.width]);
				}
				if (this.widths.has(vp.width)) void this.showWidth(vp.width);
				this.updateSizes();
				this.updateButton();
			});
		}
		this.sizesEl = sizes;
		this.updateSizes();

		const right = bar.createDiv({ cls: "dc-capture-target" });
		right.createSpan({ text: "Into" });
		this.targetDropdown = dropdown<string>(right, [], (v) => (this.target = v), { title: "Design to capture into", cls: "dc-capture-into" });
		this.targetDropdown.el.addEventListener("pointerdown", () => this.fillTargets(), true);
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
		if (this.app.vault.getAbstractFileByPath(path) instanceof TFile) {
			this.target = path;
			this.targetDropdown.set(path);
		}
	}

	private fillTargets(): void {
		const current = this.target;
		const files = this.app.vault.getFiles().filter((f) => f.extension === DESIGN_EXTENSION);
		const recent = this.plugin.lastDesignPath;
		files.sort((a, b) => (a.path === recent ? -1 : b.path === recent ? 1 : b.stat.mtime - a.stat.mtime));
		this.targetDropdown.setOptions([{ value: NEW_DESIGN, label: "New design", icon: "file-plus" }, ...files.map((f) => ({ value: f.path, label: f.basename, icon: "pen-tool" }))]);
		this.target = files.some((f) => f.path === current) ? current : files.some((f) => f.path === recent) && recent ? recent : NEW_DESIGN;
		this.targetDropdown.set(this.target);
	}

	/** Marks the sizes that will be captured, and the one shown. */
	private updateSizes(): void {
		for (const chip of Array.from(this.sizesEl?.children ?? []) as HTMLElement[]) {
			const w = Number(chip.dataset.width);
			chip.toggleClass("is-active", this.widths.has(w));
			chip.toggleClass("is-previewing", w === this.preview);
		}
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
		// Says the real size, since a wide page is shown smaller to fit.
		const name = VIEWPORTS.find((v) => v.width === width)?.label ?? "Custom";
		let caption = this.stage.querySelector<HTMLElement>(".dc-capture-caption");
		if (!caption) caption = this.stage.createDiv({ cls: "dc-capture-caption" });
		caption.setText(`${name}: ${width} × ${VIEWPORT_HEIGHT}${scale < 0.999 ? `, shown at ${Math.round(scale * 100)}%` : ""}`);
		caption.style.width = `${width * scale}px`;
	}

	private async showWidth(width: number): Promise<void> {
		this.preview = width;
		this.sizeWebview(width);
		this.fit();
		this.updateSizes();
	}

	/** HTML files in the vault, to load without typing their path. */
	private pickHtml(): void {
		const files = this.app.vault.getFiles().filter((f) => f.extension === "html" || f.extension === "htm");
		if (!files.length) return void new Notice("No HTML files in the vault. Type a path to one elsewhere, or a file:// link.");
		new HtmlFileModal(this.app, files, (file) => {
			this.urlInput.value = file.path;
			void this.loadUrl();
		}).open();
	}

	private async loadUrl(): Promise<void> {
		let url: string;
		try {
			url = captureAddress(this.app, this.urlInput.value);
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
			let path = this.target;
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

class HtmlFileModal extends FuzzySuggestModal<TFile> {
	constructor(app: App, private readonly files: TFile[], private readonly onPick: (file: TFile) => void) {
		super(app);
		this.setPlaceholder("Choose an HTML file to capture");
	}

	getItems(): TFile[] {
		return this.files;
	}

	getItemText(file: TFile): string {
		return file.path;
	}

	onChooseItem(file: TFile): void {
		this.onPick(file);
	}
}
