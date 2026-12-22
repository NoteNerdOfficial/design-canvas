import { Menu, Notice, Scope, TFile, TextFileView, WorkspaceLeaf, normalizePath, setIcon, setTooltip } from "obsidian";
import { emptyFile } from "../engine/document";
import { Camera, Editor, Tool } from "../engine/editor";
import { exportPng, exportSvg } from "../engine/export";
import { Interaction } from "../engine/interaction";
import { handleKeyDown, handleKeyUp } from "../engine/keys";
import { Renderer, Theme } from "../engine/render";
import { CanvasTextMeasurer } from "../engine/text";
import { DesignFile } from "../engine/types";
import type DesignCanvasPlugin from "../main";
import { LayersPanel } from "./layers";
import { PropertiesPanel } from "./properties";

export const VIEW_TYPE_DESIGN = "design-canvas-view";
export const DESIGN_EXTENSION = "design";

const TOOLS: { tool: Tool; icon: string; label: string; key: string }[] = [
	{ tool: "move", icon: "mouse-pointer-2", label: "Move", key: "V" },
	{ tool: "hand", icon: "hand", label: "Hand", key: "H" },
	{ tool: "frame", icon: "frame", label: "Frame", key: "F" },
	{ tool: "rect", icon: "square", label: "Rectangle", key: "R" },
	{ tool: "ellipse", icon: "circle", label: "Ellipse", key: "O" },
	{ tool: "line", icon: "minus", label: "Line", key: "L" },
	{ tool: "text", icon: "type", label: "Text", key: "T" },
];

function parseFile(data: string): DesignFile {
	if (!data.trim()) return emptyFile();
	const parsed = JSON.parse(data) as Partial<DesignFile>;
	if (parsed.format !== "design-canvas" || typeof parsed.nodes !== "object" || !Array.isArray(parsed.pages)) {
		throw new Error("This is not a design file.");
	}
	return parsed as DesignFile;
}

export class DesignView extends TextFileView {
	editor: Editor;
	private measurer = new CanvasTextMeasurer();
	private renderer: Renderer | null = null;
	private interaction: Interaction | null = null;
	private layers: LayersPanel | null = null;
	private props: PropertiesPanel | null = null;
	private canvasEl: HTMLCanvasElement | null = null;
	private toolButtons = new Map<Tool, HTMLElement>();
	private zoomLabel: HTMLElement | null = null;
	private resizeObserver: ResizeObserver | null = null;
	private lastSaved = "";
	private loadError: string | null = null;
	private placedCamera = false;
	private loaded = false;

	constructor(leaf: WorkspaceLeaf, private readonly plugin: DesignCanvasPlugin) {
		super(leaf);
		this.editor = new Editor(emptyFile(), this.measurer);
		this.scope = new Scope(this.app.scope);
		// Every key reaches the canvas first while this view is active; keys it does not use go on to Obsidian.
		this.scope.register(null, null, (evt) => {
			if (!this.interaction || this.loadError) return true;
			if (!this.containerEl.contains(document.activeElement) && document.activeElement !== document.body) return true;
			return !handleKeyDown(evt, this.editor, this.interaction, this.keyHost);
		});
	}

	getViewType(): string {
		return VIEW_TYPE_DESIGN;
	}

	getDisplayText(): string {
		return this.file?.basename ?? "Design";
	}

	getIcon(): string {
		return "pen-tool";
	}

	private keyHost = {
		copy: (text: string) => void navigator.clipboard.writeText(text),
		readClipboard: async () => {
			try {
				return await navigator.clipboard.readText();
			} catch {
				return "";
			}
		},
		exportSelection: (format: "png" | "svg") => void this.exportSelection(format),
	};

	async onOpen(): Promise<void> {
		this.containerEl.addClass("dc-view");
		const root = this.contentEl.createDiv({ cls: "dc-root" });
		const layersEl = root.createDiv();
		const stage = root.createDiv({ cls: "dc-stage" });
		const propsEl = root.createDiv();

		const canvas = stage.createEl("canvas", { cls: "dc-canvas" });
		canvas.tabIndex = 0;
		this.canvasEl = canvas;
		this.renderer = new Renderer(canvas, this.editor);
		this.interaction = new Interaction(canvas, stage, this.editor, this.renderer, {
			contextMenu: (e) => this.showContextMenu(e),
			renameLabel: (id) => this.renameFrame(id),
		});
		this.layers = new LayersPanel(layersEl, this.editor);
		this.props = new PropertiesPanel(propsEl, this.editor, { exportSelection: (f) => void this.exportSelection(f) });

		this.buildToolbar(stage);
		this.buildZoomControl(stage);

		const ed = this.editor;
		const redraw = () => this.renderer?.schedule();
		ed.on("doc", (info) => {
			redraw();
			if (!info?.live) this.onDocChanged();
		});
		ed.on("selection", redraw);
		ed.on("overlay", redraw);
		ed.on("camera", () => {
			redraw();
			this.updateZoomLabel();
			if (this.file) this.plugin.cameras.set(this.file.path, { ...ed.camera });
		});
		ed.on("tool", () => {
			this.updateToolbar();
			this.interaction?.updateCursor();
		});

		this.registerDomEvent(window, "keyup", (e) => {
			if (this.interaction) handleKeyUp(e, this.editor, this.interaction);
		});
		this.registerDomEvent(window, "blur", () => {
			if (ed.spacePan) {
				ed.spacePan = false;
				this.interaction?.updateCursor();
			}
		});

		this.resizeObserver = new ResizeObserver(() => this.resize());
		this.resizeObserver.observe(stage);
		this.registerEvent(this.app.workspace.on("css-change", () => this.applyTheme()));
		this.applyTheme();
		this.resize();
		// Web fonts may arrive after the first draw; measure text again when they do.
		void document.fonts?.ready.then(() => {
			this.measurer.reset();
			redraw();
		});
	}

	async onClose(): Promise<void> {
		this.resizeObserver?.disconnect();
		this.interaction?.dispose();
		this.renderer?.dispose();
		this.layers?.dispose();
		this.props?.dispose();
	}

	private resize(): void {
		const canvas = this.canvasEl;
		const stage = canvas?.parentElement;
		if (!canvas || !stage || !this.renderer) return;
		const w = stage.clientWidth;
		const h = stage.clientHeight;
		if (!w || !h) return;
		canvas.setCssStyles({ width: `${w}px`, height: `${h}px` });
		this.renderer.resize(w, h, window.devicePixelRatio || 1);
		if (!this.placedCamera && this.file && this.loaded) this.placeCamera();
	}

	/** Restores the last camera for this file, or fits the content. */
	private placeCamera(): void {
		// Wait until the stage has its real size, or fitting uses a made-up viewport.
		const stage = this.canvasEl?.parentElement;
		if (!this.file || !stage || !stage.clientWidth || !stage.clientHeight) return;
		this.placedCamera = true;
		const saved: Camera | undefined = this.plugin.cameras.get(this.file.path);
		if (saved) this.editor.setCamera(saved);
		else this.editor.zoomToFit();
	}

	private applyTheme(): void {
		if (!this.renderer) return;
		const css = getComputedStyle(this.contentEl);
		const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
		const theme: Theme = {
			canvas: v("--background-secondary", "#f0f0f0"),
			accent: v("--interactive-accent", "#7c5cff"),
			onAccent: v("--text-on-accent", "#ffffff"),
			guide: v("--color-red", "#ff3d71"),
			label: v("--text-muted", "#777777"),
			handleFill: "#ffffff",
		};
		this.renderer.theme = theme;
		// Normalise the theme colour (it may be hsl() or a variable) so text contrast can be computed.
		const probe = this.contentEl.createDiv();
		probe.setCssStyles({ color: theme.canvas, display: "none" });
		this.editor.themeCanvas = getComputedStyle(probe).color || theme.canvas;
		probe.remove();
		this.renderer.schedule();
	}

	// --------------------------------------------------------------- file

	getViewData(): string {
		if (this.loadError) return this.data;
		const text = JSON.stringify(this.editor.doc.toFile(), null, "\t") + "\n";
		this.lastSaved = text;
		return text;
	}

	setViewData(data: string, clear: boolean): void {
		// Our own save coming back from disk needs no reload.
		if (!clear && data === this.lastSaved) return;
		try {
			const file = parseFile(data);
			this.loadError = null;
			this.contentEl.removeClass("is-load-error");
			this.editor.load(file);
			this.lastSaved = data;
			this.loaded = true;
		} catch (err) {
			this.loadError = err instanceof Error ? err.message : String(err);
			this.contentEl.addClass("is-load-error");
			new Notice(`Could not open ${this.file?.name ?? "this design"}: ${this.loadError}`);
		}
		if (clear) {
			this.placedCamera = false;
			this.editor.select([]);
		}
		if (!this.placedCamera) this.placeCamera();
		this.renderer?.schedule();
	}

	clear(): void {
		this.editor.load(emptyFile());
	}

	private onDocChanged(): void {
		if (!this.loadError) this.requestSave();
	}

	// ------------------------------------------------------------ toolbar

	private buildToolbar(stage: HTMLElement): void {
		const bar = stage.createDiv({ cls: "dc-toolbar" });
		for (const t of TOOLS) {
			const b = bar.createEl("button", { cls: "dc-tool clickable-icon" });
			setIcon(b, t.icon);
			setTooltip(b, `${t.label} (${t.key})`, { placement: "top" });
			b.setAttr("aria-label", t.label);
			b.addEventListener("click", () => {
				this.editor.setTool(t.tool);
				this.canvasEl?.focus();
			});
			this.toolButtons.set(t.tool, b);
			if (t.tool === "hand") bar.createDiv({ cls: "dc-toolbar-sep" });
		}
		this.updateToolbar();
	}

	private updateToolbar(): void {
		for (const [tool, b] of this.toolButtons) b.toggleClass("is-active", tool === this.editor.tool);
	}

	private buildZoomControl(stage: HTMLElement): void {
		const z = stage.createEl("button", { cls: "dc-zoom" });
		this.zoomLabel = z;
		setTooltip(z, "Zoom");
		z.addEventListener("click", (e) => {
			const ed = this.editor;
			const menu = new Menu();
			menu.addItem((i) => i.setTitle("Zoom in").setIcon("zoom-in").onClick(() => ed.zoomStep(1)));
			menu.addItem((i) => i.setTitle("Zoom out").setIcon("zoom-out").onClick(() => ed.zoomStep(-1)));
			menu.addSeparator();
			menu.addItem((i) => i.setTitle("Zoom to fit (⇧1)").onClick(() => ed.zoomToFit()));
			menu.addItem((i) => i.setTitle("Zoom to selection (⇧2)").onClick(() => ed.zoomToSelection()));
			menu.addItem((i) => i.setTitle("Zoom to 100% (⇧0)").onClick(() => ed.zoomAt({ x: ed.viewport.width / 2, y: ed.viewport.height / 2 }, 1)));
			menu.addSeparator();
			menu.addItem((i) =>
				i
					.setTitle("Snap to pixel grid")
					.setChecked(ed.snapToPixels)
					.onClick(() => (ed.snapToPixels = !ed.snapToPixels)),
			);
			menu.showAtMouseEvent(e);
		});
		this.updateZoomLabel();
	}

	private updateZoomLabel(): void {
		this.zoomLabel?.setText(`${Math.round(this.editor.camera.zoom * 100)}%`);
	}

	// ------------------------------------------------------------ menus

	private showContextMenu(e: MouseEvent): void {
		const ed = this.editor;
		const has = ed.selection.length > 0;
		const nodes = ed.selectedNodes();
		const menu = new Menu();
		if (has) {
			menu.addItem((i) => i.setTitle("Copy").setIcon("copy").onClick(() => {
				const t = ed.copySelection();
				if (t) this.keyHost.copy(t);
			}));
		}
		menu.addItem((i) =>
			i.setTitle("Paste").setIcon("clipboard-paste").onClick(async () => {
				const t = await this.keyHost.readClipboard();
				if (!t) return;
				if (Editor.isClipboardData(t)) ed.paste(t);
				else ed.pasteText(t);
			}),
		);
		if (has) {
			menu.addItem((i) => i.setTitle("Duplicate").setIcon("copy-plus").onClick(() => ed.duplicateSelection()));
			menu.addItem((i) => i.setTitle("Delete").setIcon("trash-2").onClick(() => ed.deleteSelection()));
			menu.addSeparator();
			menu.addItem((i) => i.setTitle("Bring to front").onClick(() => ed.reorder("front")));
			menu.addItem((i) => i.setTitle("Bring forward").onClick(() => ed.reorder("forward")));
			menu.addItem((i) => i.setTitle("Send backward").onClick(() => ed.reorder("backward")));
			menu.addItem((i) => i.setTitle("Send to back").onClick(() => ed.reorder("back")));
			menu.addSeparator();
			menu.addItem((i) => i.setTitle("Group selection").setIcon("group").onClick(() => ed.groupSelection()));
			menu.addItem((i) => i.setTitle("Frame selection").setIcon("frame").onClick(() => ed.frameSelection()));
			if (nodes.some((n) => n.type === "group" || n.type === "frame")) {
				menu.addItem((i) => i.setTitle("Ungroup").setIcon("ungroup").onClick(() => ed.ungroupSelection()));
			}
			menu.addSeparator();
			const allVisible = nodes.every((n) => n.visible);
			menu.addItem((i) => i.setTitle(allVisible ? "Hide" : "Show").setIcon(allVisible ? "eye-off" : "eye").onClick(() => ed.setVisible(ed.selection, !allVisible)));
			const allLocked = nodes.every((n) => n.locked);
			menu.addItem((i) => i.setTitle(allLocked ? "Unlock" : "Lock").setIcon(allLocked ? "lock-open" : "lock").onClick(() => ed.setLocked(ed.selection, !allLocked)));
			if (nodes.length === 1) menu.addItem((i) => i.setTitle("Rename").setIcon("pencil").onClick(() => this.renameFrame(nodes[0].id)));
			menu.addSeparator();
			menu.addItem((i) => i.setTitle("Export as PNG").setIcon("image").onClick(() => void this.exportSelection("png")));
			menu.addItem((i) => i.setTitle("Export as SVG").setIcon("file-code").onClick(() => void this.exportSelection("svg")));
		} else {
			menu.addItem((i) => i.setTitle("Zoom to fit").setIcon("scan").onClick(() => ed.zoomToFit()));
		}
		menu.showAtMouseEvent(e);
	}

	private renameFrame(id: string): void {
		this.layers?.startRename(id);
	}

	// ------------------------------------------------------------ export

	async exportSelection(format: "png" | "svg"): Promise<void> {
		const ed = this.editor;
		let ids = ed.inPaintOrder(ed.topSelection());
		if (!ids.length) ids = [...ed.page.children];
		if (!ids.length) {
			new Notice("Nothing to export yet.");
			return;
		}
		const base = (ids.length === 1 ? ed.doc.must(ids[0]).name : this.file?.basename ?? "design").replace(/[\\/:*?"<>|#^[\]]/g, "-").trim() || "design";
		try {
			const path = await this.app.fileManager.getAvailablePathForAttachment(`${base}.${format}`, this.file?.path);
			if (format === "png") {
				await this.app.vault.createBinary(normalizePath(path), await exportPng(ed.doc, ids, this.measurer, 2));
			} else {
				await this.app.vault.create(normalizePath(path), exportSvg(ed.doc, ids, this.measurer));
			}
			new Notice(`Exported ${path}`);
		} catch (err) {
			new Notice(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	/** True when this view shows the given file. */
	shows(file: TFile): boolean {
		return this.file?.path === file.path;
	}
}
