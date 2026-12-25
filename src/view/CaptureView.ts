import { App, FuzzySuggestModal, ItemView, Notice, TFile, WorkspaceLeaf, setIcon, setTooltip } from "obsidian";
import { Dropdown, dropdown } from "./popover";
import { VIEWPORT_HEIGHT, VIEWPORTS, WebviewTag, addCapturesToDesign, capturePage, createWebview, loadPage, captureAddress, setViewport } from "../capture/capturer";
import { designViewFor } from "../mcp/tools";
import { type InspectMessage, PICKED_SELECTOR, type Picked, inspectorScript, readInspectMessage } from "../capture/inspector";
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
	private inspectBtn!: HTMLButtonElement;
	/** The chosen element's details, under the address; hidden until there is one. */
	private selectionEl!: HTMLElement;
	/** Picking an element on the page with the inspector. */
	private inspecting = false;
	/** The element chosen with the inspector; capture takes just it. */
	private selection: Picked | null = null;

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
		// Where the page comes from is at the top; what to take from it, and where to, floats at the bottom.
		const bar = root.createDiv({ cls: "dc-capture-bar" });
		// Inspect: hover the page to see an element's boxes and styles, click to capture just it.
		this.inspectBtn = bar.createEl("button", { cls: "dc-capture-inspect clickable-icon" });
		setIcon(this.inspectBtn, "square-dashed-mouse-pointer");
		setTooltip(this.inspectBtn, "Inspect: point at an element to see its size, spacing and styles; click it to capture just that element");
		this.inspectBtn.addEventListener("click", () => void this.setInspecting(!this.inspecting));
		const form = bar.createEl("form", { cls: "dc-capture-url" });
		setIcon(form.createSpan({ cls: "dc-capture-url-icon" }), "globe");
		this.urlInput = form.createEl("input", { type: "text", placeholder: "Address, localhost:3000 or an HTML file" });
		this.urlInput.spellcheck = false;
		setTooltip(this.urlInput, "A web address, a local server (localhost:3000, a network address, or just :3000), or an HTML file: a file:// link, a full path, or a path in the vault");
		const pick = form.createEl("button", { cls: "dc-capture-pick clickable-icon", attr: { type: "button", "aria-label": "Choose an HTML file from the vault" } });
		setIcon(pick, "file-code");
		pick.addEventListener("click", () => this.pickHtml());
		const go = form.createEl("button", { cls: "dc-capture-go clickable-icon", attr: { type: "submit", "aria-label": "Load page" } });
		setIcon(go, "arrow-right");
		form.addEventListener("submit", (e) => {
			e.preventDefault();
			void this.loadUrl();
		});

		this.selectionEl = root.createDiv({ cls: "dc-capture-selection is-hidden", attr: { role: "group", "aria-label": "Chosen element" } });
		this.stage = root.createDiv({ cls: "dc-capture-stage" });
		this.drawEmpty();
		const foot = root.createDiv({ cls: "dc-capture-foot" });
		this.status = foot.createDiv({ cls: "dc-capture-status is-hidden", attr: { role: "status" } });
		const dock = foot.createDiv({ cls: "dc-capture-dock", attr: { role: "toolbar", "aria-label": "Capture" } });

		// A size shows the page at that width and is the one captured; Shift-click adds more sizes to capture together.
		const sizes = dock.createDiv({ cls: "dc-capture-sizes" });
		const icons: Record<string, string> = { desktop: "monitor", tablet: "tablet", mobile: "smartphone" };
		for (const vp of VIEWPORTS) {
			const chip = sizes.createEl("button", { cls: "dc-capture-size" });
			setIcon(chip.createSpan({ cls: "dc-capture-size-icon" }), icons[vp.id] ?? "monitor");
			chip.createSpan({ cls: "dc-capture-word", text: vp.label });
			chip.createSpan({ cls: "dc-capture-px", text: String(vp.width) });
			setTooltip(chip, `${vp.label}: preview and capture at ${vp.width} px wide. Shift-click to capture several sizes at once.`);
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

		dock.createDiv({ cls: "dc-toolbar-sep" });
		const right = dock.createDiv({ cls: "dc-capture-target" });
		right.createSpan({ cls: "dc-capture-word dc-capture-into-word", text: "Into" });
		this.targetDropdown = dropdown<string>(right, [], (v) => (this.target = v), { title: "Design to capture into", cls: "dc-capture-into" });
		this.targetDropdown.el.addEventListener("pointerdown", () => this.fillTargets(), true);
		this.captureBtn = dock.createEl("button", { cls: "mod-cta dc-capture-go-btn" });
		this.captureBtn.addEventListener("click", () => void this.capture());

		this.fillTargets();
		this.setSelection(null);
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
		this.status.toggleClass("is-hidden", !msg);
	}

	/** Before a page loads: what capture does, and the ways to use it. */
	private drawEmpty(): void {
		const empty = this.stage.createDiv({ cls: "dc-capture-empty" });
		setIcon(empty.createDiv({ cls: "dc-capture-empty-icon" }), "globe");
		empty.createEl("h3", { text: "Capture from the web" });
		empty.createEl("p", { cls: "dc-capture-empty-lead", text: "Open a live site, your local dev server or an HTML file, then bring it onto the canvas as editable layers." });
		const cta = empty.createEl("button", { cls: "dc-capture-empty-cta" });
		cta.createSpan({ text: "Enter an address" });
		setIcon(cta.createSpan({ cls: "dc-capture-btn-icon" }), "chevron-right");
		cta.addEventListener("click", () => this.urlInput.focus());
		const ways = empty.createDiv({ cls: "dc-capture-ways" });
		const way = (icon: string, title: string, text: string) => {
			const w = ways.createDiv({ cls: "dc-capture-way" });
			setIcon(w.createDiv({ cls: "dc-capture-way-icon" }), icon);
			w.createDiv({ cls: "dc-capture-way-title", text: title });
			w.createDiv({ cls: "dc-capture-way-text", text });
		};
		way("code-xml", "The whole page", "Frames, text and images you can edit.");
		way("square-dashed-mouse-pointer", "One element", "Press this icon by the address, then click a part.");
		way("monitor-smartphone", "Several sizes", "Shift-click sizes to capture each at once.");
		empty.createEl("p", { cls: "dc-capture-empty-note", text: "Pages load in a private session that shares nothing with Obsidian. Capture only pages you have the right to use." });
	}

	private updateButton(): void {
		this.captureBtn.disabled = this.busy || !this.webview || this.widths.size === 0;
		this.inspectBtn.disabled = !this.webview;
		const n = this.widths.size;
		// The end of it goes when there is little room; the size buttons and the chosen element say it too.
		const more = `${this.selection ? " selection" : ""}${n > 1 ? ` at ${n} sizes` : ""}`;
		this.captureBtn.empty();
		this.captureBtn.createSpan({ text: "Capture" });
		if (more) this.captureBtn.createSpan({ cls: "dc-capture-more", text: more });
		this.captureBtn.setAttr("aria-label", `Capture${more}`);
	}

	/** Turns the page inspector on or off. */
	private async setInspecting(on: boolean): Promise<void> {
		const wv = this.webview;
		if (!wv) return;
		this.inspecting = on;
		this.inspectBtn.toggleClass("is-active", on);
		this.inspectBtn.setAttr("aria-pressed", String(on));
		await wv.executeJavaScript(inspectorScript(on ? "start" : "stop")).catch(() => undefined);
		if (on) this.setStatus("Point at an element to inspect it; click to choose it. Esc stops.");
		else if (!this.selection) this.setStatus("");
	}

	/** Shows the chosen element's details under the address, on one line that scrolls sideways if it must. */
	private setSelection(sel: Picked | null): void {
		this.selection = sel;
		const el = this.selectionEl;
		const scrolled = el.querySelector(".dc-capture-facts")?.scrollLeft ?? 0;
		el.empty();
		el.toggleClass("is-hidden", !sel);
		if (sel) {
			const name = el.createDiv({ cls: "dc-capture-picked" });
			name.createDiv({ cls: "dc-capture-picked-name", text: sel.label });
			name.createDiv({ cls: "dc-capture-fact-label", text: `${sel.w} × ${sel.h}` });
			setTooltip(name, sel.label);
			const facts = el.createDiv({ cls: "dc-capture-facts" });
			for (const f of sel.facts) {
				const b = facts.createEl("button", { cls: "dc-capture-fact" });
				b.createSpan({ cls: "dc-capture-fact-label", text: f.label });
				const value = b.createSpan({ cls: "dc-capture-fact-value" });
				if (f.swatch) value.createSpan({ cls: "dc-capture-swatch" }).setCssStyles({ backgroundColor: f.swatch });
				value.createSpan({ text: f.value });
				setTooltip(b, `Copy ${f.label.toLowerCase()}`);
				b.addEventListener("click", () => {
					void navigator.clipboard.writeText(f.value);
					new Notice(`Copied ${f.value}`);
				});
			}
			// A mouse wheel moves it sideways: there is nothing to scroll up or down.
			facts.addEventListener("wheel", (e) => {
				if (!e.deltaX) facts.scrollLeft += e.deltaY;
			}, { passive: true });
			facts.scrollLeft = scrolled;
			const act = (icon: string, label: string, run: () => void) => {
				const b = el.createEl("button", { cls: "dc-capture-act clickable-icon", attr: { "aria-label": label } });
				setIcon(b, icon);
				b.addEventListener("click", run);
				return b;
			};
			const tell = (cmd: "parent" | "clear") => void this.webview?.executeJavaScript(inspectorScript(cmd)).catch(() => undefined);
			act("corner-left-up", "Choose the element around this one", () => tell("parent")).disabled = !sel.hasParent;
			act("x", "Clear the selection and capture the whole page", () => {
				tell("clear");
				this.setSelection(null);
				this.setStatus("");
			});
		}
		this.updateButton();
	}

	private onInspectMessage(m: InspectMessage): void {
		if ("picked" in m) {
			this.inspecting = false;
			this.inspectBtn.removeClass("is-active");
			this.setSelection(m.picked);
			this.setStatus("Only this element will be captured. Clear it to capture the whole page.");
		} else if ("changed" in m) {
			// Cleared while the page was still settling: it stays cleared.
			if (this.selection) this.setSelection(m.changed);
		} else {
			this.inspecting = false;
			this.inspectBtn.removeClass("is-active");
			if (!this.selection) this.setStatus("");
		}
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
		wv.addEventListener("did-navigate", () => {
			this.urlInput.value = wv.getURL();
			// A new page: the inspector and its selection went with the old one.
			this.inspecting = false;
			this.inspectBtn.removeClass("is-active");
			this.setSelection(null);
		});
		wv.addEventListener("console-message", (e) => {
			const msg = (e as Event & { message?: string }).message ?? "";
			const m = readInspectMessage(msg);
			if (m) this.onInspectMessage(m);
		});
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
			if (this.inspecting) await this.setInspecting(false);
			const pages = await capturePage(wv, widths, (m) => this.setStatus(m), this.selection ? PICKED_SELECTOR : undefined);
			await setViewport(wv, this.preview);
			this.fit();
			let path = this.target;
			if (path === NEW_DESIGN) {
				const f: TFile = await this.plugin.createDesign(undefined, undefined, false);
				path = f.path;
			}
			const view = await designViewFor(this.app, path);
			await addCapturesToDesign(this.app, view, pages, this.plugin.captureFolder(), (m) => this.setStatus(m));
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
