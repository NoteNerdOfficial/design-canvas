import { App, Component, Keymap, MarkdownPostProcessorContext, MarkdownRenderChild, TFile, debounce } from "obsidian";
import { Doc } from "../engine/document";
import { exportBounds } from "../engine/export";
import { findTarget, targetName } from "../engine/find-target";
import { multiply } from "../engine/geometry";
import { imagePathsIn } from "../engine/images";
import { drawNode } from "../engine/render";
import { pictured } from "../engine/areas";
import { CanvasTextMeasurer } from "../engine/text";
import { ZOOM_WORTH, atRest, maxZoom } from "../engine/zoom";
import { DESIGN_EXTENSION, parseFile } from "./DesignView";
import { VaultImages } from "./images";
import { Player, PlayModal, openPrototypeLink } from "./player";
import { connections, topFrameOf } from "../engine/prototype";
import { ZoomModal } from "./zoom-modal";
import { ZoomSurface, barButton } from "./zoom-surface";
import { Platform } from "obsidian";

const measurer = new CanvasTextMeasurer();
/** The least height a zoomed embed takes, in CSS pixels. */
const ZOOMED_HEIGHT = 224;

/** What an embed offers a plugin that saves the note, to draw any part of the design at any size. */
export interface DrawnDesign {
	width: number;
	height: number;
	/** Fills a canvas with the part of the design whose top left is (x, y), in the canvas's own pixels, at `scale` pixels to a design pixel. */
	draw(canvas: HTMLCanvasElement, scale: number, x: number, y: number): void;
}

/** A live picture of a design, or of one page or frame in it, inside a note. */
export class DesignEmbed extends Component {
	private readonly images: VaultImages;
	private readonly canvas: HTMLCanvasElement;
	private readonly message: HTMLElement;
	private doc: Doc | null = null;
	private ids: string[] = [];
	/** Set when the embedded frame is part of a prototype: clicks on its buttons move between frames here. */
	private player: Player | null = null;
	private proto: HTMLElement | null = null;
	/** Set once a design shown much smaller than it is has been pointed at. */
	private zoom: ZoomSurface | null = null;
	private zoomBar: HTMLElement | null = null;
	private shownWidth = 0;
	/** The design's size in the note, as a part of its own size. */
	private fit = 1;
	private observer: ResizeObserver | null = null;
	private readonly redraw = debounce(() => this.draw(), 60, true);

	constructor(
		private readonly app: App,
		private readonly el: HTMLElement,
		private readonly file: TFile,
		private readonly subpath: string,
		private readonly sourcePath: string,
	) {
		super();
		el.addClass("dc-embed");
		el.setAttr("aria-label", `${file.basename}${subpath ? ` › ${decodeURIComponent(subpath.slice(1)).replace(/\/$/, "")}` : ""}`);
		this.canvas = el.createEl("canvas", { cls: "dc-embed-canvas" });
		this.message = el.createDiv({ cls: "dc-embed-message" });
		this.images = new VaultImages(app, () => {
			this.zoom?.changed();
			this.redraw();
		});
		(el as HTMLElement & { drawDesign?: () => DrawnDesign | null }).drawDesign = () => this.drawn();
	}

	onload(): void {
		this.registerEvent(
			this.app.vault.on("modify", (f) => {
				if (f === this.file) void this.loadFile();
				else if (f instanceof TFile && this.uses(f.path)) {
					this.images.forget(f.path);
					this.zoom?.changed();
					this.redraw();
				}
			}),
		);
		this.registerDomEvent(this.el, "click", (e) => {
			e.preventDefault();
			// A playing prototype takes its own clicks; its bar opens the design.
			if (this.player) return void e.stopPropagation();
			e.stopPropagation();
			void this.app.workspace.openLinkText(`${this.file.path}${this.subpath}`, this.sourcePath, Keymap.isModEvent(e));
		});
		// Made when first wanted, so a note that is only rendered (to export or publish) has no buttons in it.
		this.registerDomEvent(this.el, "pointerenter", () => this.offerZoom());
		this.observer = new ResizeObserver(() => this.redraw());
		this.observer.observe(this.el);
	}

	onunload(): void {
		this.stopPrototype();
		this.stopZoom();
		this.observer?.disconnect();
		this.images.dispose();
	}

	private uses(path: string): boolean {
		return !!this.doc && imagePathsIn(this.ids.flatMap((id) => [this.doc!.must(id), ...this.doc!.descendants(id)])).includes(path);
	}

	/** Reads the file and draws it. Obsidian calls this after creating the embed. */
	async loadFile(): Promise<void> {
		try {
			this.doc = new Doc(parseFile(await this.app.vault.cachedRead(this.file)));
		} catch (err) {
			this.show(`Could not read ${this.file.name}: ${err instanceof Error ? err.message : String(err)}`);
			return;
		}
		const doc = this.doc;
		const target = this.subpath ? findTarget(doc, this.subpath) : { page: doc.pages[0] };
		if (!target) {
			this.show(`No page or frame named "${decodeURIComponent(this.subpath.slice(1))}" in ${this.file.basename}.`);
			return;
		}
		if ("layer" in target) {
			const id = target.layer;
			this.ids = pictured(doc, [id]);
			const page = doc.pageOf(id);
			if (page && topFrameOf(doc, id) === id && connections(doc, page.id).length) {
				await this.startPrototype(doc, id);
				return;
			}
		} else this.ids = doc.must(target.page).children.filter((id) => doc.must(id).visible);
		this.stopPrototype();
		if (!this.ids.length) {
			this.show(this.subpath ? `The page "${decodeURIComponent(this.subpath.slice(1)).replace(/\/$/, "")}" in ${this.file.basename} is empty.` : `${this.file.basename} is empty.`);
			return;
		}
		await Promise.all(imagePathsIn(this.ids.flatMap((id) => [doc.must(id), ...doc.descendants(id)])).map((p) => this.images.load(p)));
		this.zoom?.changed();
		this.draw();
	}

	private stopPrototype(): void {
		this.player?.dispose();
		this.player = null;
		this.proto?.remove();
		this.proto = null;
		this.el.removeClass("is-prototype");
	}

	/** Plays the embedded frame as a prototype, with back, full screen and open buttons over it. */
	private async startPrototype(doc: Doc, id: string): Promise<void> {
		this.stopZoom();
		const start = this.player?.current ?? id;
		this.proto?.remove();
		this.canvas.hide();
		this.message.hide();
		this.el.addClass("is-prototype");
		const proto = (this.proto = this.el.createDiv({ cls: "dc-embed-proto" }));
		const open = (target: string) => openPrototypeLink(this.app, target, this.sourcePath);
		const player = new Player(doc, doc.get(start) ? start : id, proto, this.images, { openLink: open, onChange: () => tools.update(), maxScale: 1 });
		this.player = player;
		let back: HTMLElement | null = null;
		const tools = { update: () => back?.toggleClass("is-disabled", !player.flow.canGoBack) };
		// Made when first wanted, so a note that is only rendered (to export or publish) has no buttons in it.
		const offer = () => {
			if (back) return;
			const bar = proto.createDiv({ cls: "dc-embed-tools" });
			const button = (icon: string, label: string, run: () => void) => barButton(bar, icon, label, run);
			back = button("undo-2", "Back", () => void player.back());
			button("rotate-ccw", "Restart", () => player.restart(id));
			button("maximize-2", "Play full screen", () => new PlayModal(this.app, doc, player.current, this.images, open).open());
			button("pen-tool", "Open design", () => void this.app.workspace.openLinkText(`${this.file.path}#${targetName(doc, player.current)}`, this.sourcePath, "tab"));
			tools.update();
		};
		for (const ev of ["pointerenter", "pointermove", "focusin"] as const) proto.addEventListener(ev, offer);
		if (Platform.isMobile) offer();
		this.sizePrototype();
		await player.load();
	}

	/** The embed takes the starting frame's shape, up to the note's width. */
	private sizePrototype(): void {
		if (!this.proto || !this.doc || !this.ids.length) return;
		const b = exportBounds(this.doc, this.ids);
		const asked = parseFloat(this.el.getAttr("width") ?? "");
		const avail = this.el.clientWidth || this.el.parentElement?.clientWidth || b.width;
		const w = Math.max(16, Math.min(Number.isFinite(asked) && asked > 0 ? asked : b.width, avail));
		this.proto.setCssStyles({ width: `${w}px`, height: `${(b.height * w) / b.width}px` });
	}

	/** Adds zoom controls to a design that is shown much smaller than it is, such as a user flow. */
	private offerZoom(): void {
		if (this.zoom || this.player || !this.doc || !this.ids.length || !this.canvas.isShown() || this.fit * ZOOM_WORTH > 1) return;
		this.el.addClass("can-zoom");
		const zoom = (this.zoom = this.addChild(
			new ZoomSurface({
				stage: this.el,
				canvas: this.canvas,
				fullScreen: false,
				max: () => maxZoom(this.fit),
				draw: () => this.draw(),
				onChange: () => this.el.toggleClass("is-zoomed", !!this.zoom && !atRest(this.zoom.view)),
			}),
		));
		const bar = (this.zoomBar = this.el.createDiv({ cls: "dc-embed-tools" }));
		barButton(bar, "plus", "Zoom in", () => zoom.in());
		barButton(bar, "minus", "Zoom out", () => zoom.out());
		barButton(bar, "rotate-ccw", "Reset zoom", () => zoom.reset());
		barButton(bar, "maximize-2", "Open full screen", () => {
			if (this.doc) new ZoomModal(this.app, this.doc, this.ids, (c, s, x, y) => this.paint(c, s, x, y)).open();
		});
	}

	private stopZoom(): void {
		if (this.zoom) this.removeChild(this.zoom);
		this.zoom = null;
		this.zoomBar?.remove();
		this.zoomBar = null;
		this.el.removeClasses(["can-zoom", "is-zoomed"]);
	}

	private show(msg: string): void {
		this.stopPrototype();
		this.stopZoom();
		this.doc = null;
		this.canvas.hide();
		this.message.show();
		this.message.setText(msg);
	}

	private draw(): void {
		if (this.player) {
			this.sizePrototype();
			return this.player.draw();
		}
		const doc = this.doc;
		if (!doc || !this.ids.length) return;
		this.message.hide();
		this.canvas.show();
		const b = exportBounds(doc, this.ids);
		if (b.width <= 0 || b.height <= 0) return;
		// "![[file.design|400]]" asks for a width; otherwise use the natural size, up to the note's width.
		const asked = parseFloat(this.el.getAttr("width") ?? "");
		const avail = this.el.clientWidth || this.el.parentElement?.clientWidth || b.width;
		const cssWidth = Math.max(16, Math.min(Number.isFinite(asked) && asked > 0 ? asked : b.width, avail));
		const cssScale = cssWidth / b.width;
		const dpr = window.devicePixelRatio || 1;
		this.fit = cssScale;
		if (this.zoom && cssScale * ZOOM_WORTH > 1) this.stopZoom();
		// Offsets are in the note's pixels, so they mean nothing at another width.
		if (cssWidth !== this.shownWidth) this.zoom?.forget();
		this.shownWidth = cssWidth;
		const view = this.zoom?.view ?? { s: 1, x: 0, y: 0 };
		// A long flow is a thin strip at the note's width: zoomed, it gets room to look around in.
		const cssHeight = atRest(view) ? b.height * cssScale : Math.max(b.height * cssScale, ZOOMED_HEIGHT);
		this.canvas.width = Math.max(1, Math.round(cssWidth * dpr));
		this.canvas.height = Math.max(1, Math.round(cssHeight * dpr));
		this.canvas.setCssStyles({ width: `${cssWidth}px`, height: `${cssHeight}px` });
		this.paint(this.canvas, cssScale * view.s, view.x, view.y);
		this.zoom?.drawn();
		if (Platform.isMobile) this.offerZoom();
	}

	/** The design as it can be drawn in parts, or null when there is none to show. */
	private drawn(): DrawnDesign | null {
		if (!this.doc || !this.ids.length) return null;
		const b = exportBounds(this.doc, this.ids);
		if (b.width <= 0 || b.height <= 0) return null;
		return {
			width: b.width,
			height: b.height,
			draw: (canvas, scale, x, y) => {
				const dpr = window.devicePixelRatio || 1;
				this.paint(canvas, scale / dpr, -x / dpr, -y / dpr);
			},
		};
	}

	/** Draws the design with its top left at (x, y), at `cssScale` of its own size, onto a canvas already sized. */
	private paint(canvas: HTMLCanvasElement, cssScale: number, x: number, y: number): void {
		const doc = this.doc;
		const ctx = canvas.getContext("2d");
		if (!doc || !ctx) return;
		const b = exportBounds(doc, this.ids);
		const dpr = window.devicePixelRatio || 1;
		const scale = cssScale * dpr;
		const ox = x * dpr - b.x * scale;
		const oy = y * dpr - b.y * scale;
		const cull = { x: -ox / scale, y: -oy / scale, width: canvas.width / scale, height: canvas.height / scale };
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		for (const id of this.ids) {
			const m = multiply([scale, 0, 0, scale, ox, oy], doc.parentMatrix(id));
			ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
			drawNode(ctx, doc, id, { measurer, scale, images: this.images, cull });
		}
	}
}

interface EmbedContext {
	app: App;
	containerEl: HTMLElement;
	sourcePath?: string;
}
type EmbedCreator = (ctx: EmbedContext, file: TFile, subpath?: string) => Component & { loadFile(): Promise<void> };
interface EmbedRegistry {
	registerExtension(ext: string, creator: EmbedCreator): void;
	unregisterExtension(ext: string): void;
}

/**
 * Shows "![[file.design]]" and "![[file.design#Page or frame]]" as live pictures in
 * notes. Uses the app's embed registry where it exists (reading view, live
 * preview and canvases), otherwise reading view only.
 */
export function registerDesignEmbeds(plugin: Component & { app: App; registerMarkdownPostProcessor: (fn: (el: HTMLElement, ctx: MarkdownPostProcessorContext) => void) => unknown }): void {
	const app = plugin.app;
	const key = "embedRegistry";
	const registry = (app as unknown as Record<string, EmbedRegistry | undefined>)[key];
	if (registry && typeof registry.registerExtension === "function") {
		registry.registerExtension(DESIGN_EXTENSION, (ctx, file, subpath) => new DesignEmbed(app, ctx.containerEl, file, subpath ?? "", ctx.sourcePath ?? ""));
		plugin.register(() => registry.unregisterExtension(DESIGN_EXTENSION));
		return;
	}
	plugin.registerMarkdownPostProcessor((el, ctx) => {
		for (const span of Array.from(el.querySelectorAll<HTMLElement>(".internal-embed[src]"))) {
			const src = span.getAttr("src") ?? "";
			const hash = src.indexOf("#");
			const linkpath = hash < 0 ? src : src.slice(0, hash);
			const file = app.metadataCache.getFirstLinkpathDest(linkpath, ctx.sourcePath);
			if (!file || file.extension !== DESIGN_EXTENSION) continue;
			span.empty();
			const embed = new DesignEmbed(app, span, file, hash < 0 ? "" : src.slice(hash), ctx.sourcePath);
			const child = new MarkdownRenderChild(span);
			child.addChild(embed);
			ctx.addChild(child);
			void embed.loadFile();
		}
	});
}

/**
 * Draws a small picture of a design's first page into a canvas, fitted inside
 * the box and centred. Returns false when the file is empty or unreadable.
 */
export async function drawPreview(app: App, file: TFile, canvas: HTMLCanvasElement, box: { width: number; height: number }, images: VaultImages): Promise<boolean> {
	let doc: Doc;
	try {
		doc = new Doc(parseFile(await app.vault.cachedRead(file)));
	} catch {
		return false;
	}
	const page = doc.must(doc.pages[0]);
	const ids = page.children.filter((id) => doc.must(id).visible);
	if (!ids.length) return false;
	await Promise.all(imagePathsIn(ids.flatMap((id) => [doc.must(id), ...doc.descendants(id)])).map((p) => images.load(p)));
	const b = exportBounds(doc, ids);
	if (b.width <= 0 || b.height <= 0) return false;
	const pad = 12;
	const fit = Math.min((box.width - pad * 2) / b.width, (box.height - pad * 2) / b.height, 1);
	const dpr = window.devicePixelRatio || 1;
	canvas.width = Math.round(box.width * dpr);
	canvas.height = Math.round(box.height * dpr);
	canvas.setCssStyles({ width: `${box.width}px`, height: `${box.height}px` });
	const ctx = canvas.getContext("2d");
	if (!ctx) return false;
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.clearRect(0, 0, canvas.width, canvas.height);
	const bg = page.fills.find((f) => f.visible && f.type === "solid");
	if (bg && bg.type === "solid") {
		ctx.fillStyle = bg.color.startsWith("#") ? bg.color : `#${bg.color}`;
		ctx.fillRect(0, 0, canvas.width, canvas.height);
	}
	const scale = fit * dpr;
	const ox = (box.width - b.width * fit) / 2 - b.x * fit;
	const oy = (box.height - b.height * fit) / 2 - b.y * fit;
	for (const id of ids) {
		const m = multiply([scale, 0, 0, scale, ox * dpr, oy * dpr], doc.parentMatrix(id));
		ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
		drawNode(ctx, doc, id, { measurer, scale, images });
	}
	return true;
}
