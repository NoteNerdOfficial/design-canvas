import { App, Component, Keymap, MarkdownPostProcessorContext, MarkdownRenderChild, TFile, debounce } from "obsidian";
import { Doc } from "../engine/document";
import { exportBounds } from "../engine/export";
import { multiply } from "../engine/geometry";
import { imagePathsIn } from "../engine/images";
import { drawNode } from "../engine/render";
import { CanvasTextMeasurer } from "../engine/text";
import { DESIGN_EXTENSION, parseFile } from "./DesignView";
import { VaultImages } from "./images";
import { Player, PlayModal, openPrototypeLink } from "./player";
import { connections, topFrameOf } from "../engine/prototype";
import { setIcon } from "obsidian";

/** Finds what "#Frame name" means in a design: a top-level layer by name, then any layer by name or id. */
export function findFrame(doc: Doc, subpath: string): string | null {
	const name = decodeURIComponent(subpath.replace(/^#/, "")).trim().toLowerCase();
	if (!name) return null;
	for (const page of doc.pages) {
		for (const id of doc.must(page).children) if (doc.must(id).name.trim().toLowerCase() === name) return id;
	}
	for (const n of doc.nodes.values()) if (n.type !== "page" && n.name.trim().toLowerCase() === name) return n.id;
	return doc.nodes.has(subpath.replace(/^#/, "")) ? subpath.replace(/^#/, "") : null;
}

const measurer = new CanvasTextMeasurer();

/** A live picture of a design, or of one frame in it, inside a note. */
export class DesignEmbed extends Component {
	private readonly images: VaultImages;
	private readonly canvas: HTMLCanvasElement;
	private readonly message: HTMLElement;
	private doc: Doc | null = null;
	private ids: string[] = [];
	/** Set when the embedded frame is part of a prototype: clicks on its buttons move between frames here. */
	private player: Player | null = null;
	private proto: HTMLElement | null = null;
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
		el.setAttr("aria-label", `${file.basename}${subpath ? ` › ${decodeURIComponent(subpath.slice(1))}` : ""}`);
		this.canvas = el.createEl("canvas", { cls: "dc-embed-canvas" });
		this.message = el.createDiv({ cls: "dc-embed-message" });
		this.images = new VaultImages(app, () => this.redraw());
	}

	onload(): void {
		this.registerEvent(
			this.app.vault.on("modify", (f) => {
				if (f === this.file) void this.loadFile();
				else if (f instanceof TFile && this.uses(f.path)) {
					this.images.forget(f.path);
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
		this.observer = new ResizeObserver(() => this.redraw());
		this.observer.observe(this.el);
	}

	onunload(): void {
		this.stopPrototype();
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
		if (this.subpath) {
			const id = findFrame(doc, this.subpath);
			if (!id) {
				this.show(`No frame named "${decodeURIComponent(this.subpath.slice(1))}" in ${this.file.basename}.`);
				return;
			}
			this.ids = [id];
			const page = doc.pageOf(id);
			if (page && topFrameOf(doc, id) === id && connections(doc, page.id).length) {
				await this.startPrototype(doc, id);
				return;
			}
		} else {
			this.ids = doc.must(doc.pages[0]).children.filter((id) => doc.must(id).visible);
		}
		this.stopPrototype();
		if (!this.ids.length) {
			this.show(`${this.file.basename} is empty.`);
			return;
		}
		await Promise.all(imagePathsIn(this.ids.flatMap((id) => [doc.must(id), ...doc.descendants(id)])).map((p) => this.images.load(p)));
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
		const start = this.player?.current ?? id;
		this.proto?.remove();
		this.canvas.hide();
		this.message.hide();
		this.el.addClass("is-prototype");
		const proto = (this.proto = this.el.createDiv({ cls: "dc-embed-proto" }));
		const open = (target: string) => openPrototypeLink(this.app, target, this.sourcePath);
		const player = new Player(doc, doc.get(start) ? start : id, proto, this.images, { openLink: open, onChange: () => tools.update(), maxScale: 1 });
		this.player = player;
		const bar = proto.createDiv({ cls: "dc-embed-tools" });
		const button = (icon: string, label: string, run: () => void) => {
			const b = bar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
			setIcon(b, icon);
			b.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				run();
			});
			return b;
		};
		const back = button("undo-2", "Back", () => void player.back());
		button("rotate-ccw", "Restart", () => player.restart(id));
		button("maximize-2", "Play full screen", () => new PlayModal(this.app, doc, player.current, this.images, open).open());
		button("pen-tool", "Open design", () => void this.app.workspace.openLinkText(`${this.file.path}#${doc.must(player.current).name}`, this.sourcePath, "tab"));
		const tools = { update: () => back.toggleClass("is-disabled", !player.flow.canGoBack) };
		tools.update();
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

	private show(msg: string): void {
		this.stopPrototype();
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
		const scale = cssScale * dpr;
		this.canvas.width = Math.max(1, Math.round(b.width * scale));
		this.canvas.height = Math.max(1, Math.round(b.height * scale));
		this.canvas.setCssStyles({ width: `${cssWidth}px`, height: `${b.height * cssScale}px` });
		const ctx = this.canvas.getContext("2d");
		if (!ctx) return;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
		for (const id of this.ids) {
			const m = multiply([scale, 0, 0, scale, -b.x * scale, -b.y * scale], doc.parentMatrix(id));
			ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
			drawNode(ctx, doc, id, { measurer, scale, images: this.images });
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
 * Shows "![[file.design]]" and "![[file.design#Frame]]" as live pictures in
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
