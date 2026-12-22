import { App, Modal, setIcon } from "obsidian";
import type { Doc } from "../engine/document";
import { exportBounds } from "../engine/export";
import { multiply, type Point } from "../engine/geometry";
import { imagePathsIn } from "../engine/images";
import { Flow, flowFrames, hotspotAt, hotspots } from "../engine/prototype";
import { drawNode } from "../engine/render";
import { CanvasTextMeasurer } from "../engine/text";
import type { Transition } from "../engine/types";
import type { VaultImages } from "./images";

const measurer = new CanvasTextMeasurer();
const DURATION = 260;

/** Where a frame was drawn in its box, to turn a click back into a point on the frame. */
interface Placement {
	fit: number;
	ox: number;
	oy: number;
	bx: number;
	by: number;
}

export interface PlayerOptions {
	/** Opens a note or web address that a layer links to. */
	openLink(target: string): void;
	/** Called after the frame on screen changes. */
	onChange?(): void;
	/** Called when a click lands on nothing, after the hotspots flash. */
	onMiss?(e: MouseEvent): void;
	/** The largest a frame may be scaled up. */
	maxScale?: number;
}

/**
 * Plays a design's frames as a prototype inside an element: clicks on linked
 * layers move between frames with a transition, and back retraces the way.
 */
export class Player {
	readonly el: HTMLElement;
	readonly flow: Flow;
	private canvas: HTMLCanvasElement;
	private placement: Placement | null = null;
	private busy = false;

	constructor(
		private readonly doc: Doc,
		start: string,
		parent: HTMLElement,
		private readonly images: VaultImages,
		private readonly opts: PlayerOptions,
	) {
		this.flow = new Flow(doc, start);
		this.el = parent.createDiv({ cls: "dc-player" });
		this.canvas = this.el.createEl("canvas", { cls: "dc-player-frame" });
		this.el.addEventListener("click", (e) => this.click(e));
		this.el.addEventListener("mousemove", (e) => {
			this.el.toggleClass("is-over-link", !!this.hit(e));
		});
	}

	get frames(): string[] {
		return flowFrames(this.doc, this.doc.must(this.current).parent ?? this.doc.pages[0]);
	}

	get current(): string {
		return this.flow.current;
	}

	/** Loads the images of every frame on the page, then draws the first. */
	async load(): Promise<void> {
		const ids = this.frames;
		await Promise.all(imagePathsIn(ids.flatMap((id) => [this.doc.must(id), ...this.doc.descendants(id)])).map((p) => this.images.load(p)));
		this.draw();
	}

	/** Draws the current frame to fill the player's box. */
	draw(): void {
		this.placement = this.paint(this.canvas, this.current);
	}

	private paint(canvas: HTMLCanvasElement, id: string): Placement | null {
		const box = { width: this.el.clientWidth, height: this.el.clientHeight };
		if (box.width < 2 || box.height < 2 || !this.doc.get(id)) return null;
		const b = exportBounds(this.doc, [id]);
		if (b.width <= 0 || b.height <= 0) return null;
		const fit = Math.min(box.width / b.width, box.height / b.height, this.opts.maxScale ?? 2);
		const dpr = window.devicePixelRatio || 1;
		canvas.width = Math.round(box.width * dpr);
		canvas.height = Math.round(box.height * dpr);
		canvas.setCssStyles({ width: `${box.width}px`, height: `${box.height}px` });
		const ctx = canvas.getContext("2d");
		if (!ctx) return null;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		const ox = (box.width - b.width * fit) / 2;
		const oy = (box.height - b.height * fit) / 2;
		const s = fit * dpr;
		const m = multiply([s, 0, 0, s, (ox - b.x * fit) * dpr, (oy - b.y * fit) * dpr], this.doc.parentMatrix(id));
		ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
		drawNode(ctx, this.doc, id, { measurer, scale: s, images: this.images });
		return { fit, ox, oy, bx: b.x, by: b.y };
	}

	private toWorld(e: MouseEvent): Point | null {
		const p = this.placement;
		if (!p) return null;
		const r = this.el.getBoundingClientRect();
		return { x: p.bx + (e.clientX - r.left - p.ox) / p.fit, y: p.by + (e.clientY - r.top - p.oy) / p.fit };
	}

	private hit(e: MouseEvent) {
		const w = this.toWorld(e);
		return w ? hotspotAt(this.doc, this.current, w) : null;
	}

	private click(e: MouseEvent): void {
		const target = this.hit(e);
		if (!target?.interaction) {
			this.flash();
			this.opts.onMiss?.(e);
			return;
		}
		e.preventDefault();
		e.stopPropagation();
		const step = this.flow.follow(target.interaction);
		if (!step) return;
		if ("open" in step) return this.opts.openLink(step.open);
		void this.show(step.frame, step.transition, step.back);
	}

	/** Briefly outlines everything clickable on the frame, after a click that missed. */
	flash(): void {
		const p = this.placement;
		if (!p) return;
		for (const n of hotspots(this.doc, this.current)) {
			const b = this.doc.worldBounds(n.id);
			const el = this.el.createDiv({ cls: "dc-player-hot" });
			el.setCssStyles({ left: `${p.ox + (b.x - p.bx) * p.fit}px`, top: `${p.oy + (b.y - p.by) * p.fit}px`, width: `${b.width * p.fit}px`, height: `${b.height * p.fit}px` });
			window.setTimeout(() => el.remove(), 700);
		}
	}

	/** Moves to a frame with a transition; back runs a slide or push the other way. */
	async show(frame: string, transition: Transition = "dissolve", back = false): Promise<void> {
		if (this.busy) return;
		const motion = activeWindow.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : transition;
		const old = this.canvas;
		const next = this.el.createEl("canvas", { cls: "dc-player-frame" });
		this.el.insertBefore(next, old.nextSibling);
		this.placement = this.paint(next, frame);
		this.canvas = next;
		this.opts.onChange?.();
		if (motion === "instant") return void old.remove();
		this.busy = true;
		const dir = back ? -1 : 1;
		const ease = "cubic-bezier(0.22, 1, 0.36, 1)";
		const run = (el: HTMLElement, from: Keyframe, to: Keyframe) => el.animate([from, to], { duration: DURATION, easing: ease, fill: "forwards" }).finished;
		const steps: Promise<unknown>[] = [];
		if (motion === "dissolve") steps.push(run(next, { opacity: 0 }, { opacity: 1 }));
		if (motion === "slide") steps.push(run(next, { transform: `translateX(${dir * 100}%)` }, { transform: "translateX(0)" }));
		if (motion === "push") {
			steps.push(run(next, { transform: `translateX(${dir * 100}%)` }, { transform: "translateX(0)" }));
			steps.push(run(old, { transform: "translateX(0)" }, { transform: `translateX(${-dir * 100}%)` }));
		}
		await Promise.all(steps).catch(() => undefined);
		old.remove();
		this.busy = false;
	}

	back(): void {
		const prev = this.flow.back();
		if (prev) void this.show(prev, "dissolve", true);
	}

	/** Next or previous frame in reading order, as the arrow keys do. */
	step(by: 1 | -1): void {
		const frames = this.frames;
		const at = frames.indexOf(this.current);
		const to = frames[at + by];
		if (!to) return;
		this.flow.jump(to);
		void this.show(to, "slide", by < 0);
	}

	restart(first: string): void {
		this.flow.jump(first);
		void this.show(first, "dissolve", true);
	}
}

/** Opens what a prototype layer links to: a web address in the browser, a note in a new tab. */
export function openPrototypeLink(app: App, target: string, sourcePath: string): void {
	if (/^https?:\/\//i.test(target)) window.open(target);
	else void app.workspace.openLinkText(target, sourcePath, "tab");
}

/** The prototype full screen, with a bar to step through frames and keys to match. */
export class PlayModal extends Modal {
	private player: Player | null = null;
	private readonly resize = () => this.player?.draw();

	constructor(
		app: App,
		private readonly design: Doc,
		private readonly start: string,
		private readonly images: VaultImages,
		private readonly openLink: (target: string) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.containerEl.addClass("dc-play-modal");
		this.modalEl.empty();
		this.modalEl.addClass("dc-play");
		const stage = this.modalEl.createDiv({ cls: "dc-play-stage" });
		const bar = this.modalEl.createDiv({ cls: "dc-play-bar" });
		const button = (icon: string, label: string, run: () => void) => {
			const b = bar.createEl("button", { cls: "dc-play-btn clickable-icon", attr: { "aria-label": label } });
			setIcon(b, icon);
			b.addEventListener("click", run);
			return b;
		};
		const back = button("undo-2", "Back (⌫)", () => this.player?.back());
		const prev = button("chevron-left", "Previous frame (←)", () => this.player?.step(-1));
		const where = bar.createDiv({ cls: "dc-play-where" });
		const next = button("chevron-right", "Next frame (→)", () => this.player?.step(1));
		button("rotate-ccw", "Restart (R)", () => this.player?.restart(this.start));
		button("x", "Close (Esc)", () => this.close());
		const update = () => {
			const p = this.player;
			if (!p) return;
			const frames = p.frames;
			const at = frames.indexOf(p.current);
			where.empty();
			where.createSpan({ cls: "dc-play-name", text: this.design.get(p.current)?.name ?? "" });
			if (at >= 0) where.createSpan({ cls: "dc-play-count", text: `${at + 1} of ${frames.length}` });
			back.toggleClass("is-disabled", !p.flow.canGoBack);
			prev.toggleClass("is-disabled", at <= 0);
			next.toggleClass("is-disabled", at < 0 || at >= frames.length - 1);
		};
		this.player = new Player(this.design, this.start, stage, this.images, { openLink: (t) => (this.close(), this.openLink(t)), onChange: update, maxScale: 2 });
		void this.player.load().then(update);
		this.scope.register([], "ArrowRight", () => void this.player?.step(1));
		this.scope.register([], "ArrowLeft", () => void this.player?.step(-1));
		this.scope.register([], "Backspace", () => void this.player?.back());
		this.scope.register([], "R", () => void this.player?.restart(this.start));
		activeWindow.addEventListener("resize", this.resize);
	}

	onClose(): void {
		activeWindow.removeEventListener("resize", this.resize);
		this.player = null;
		this.modalEl.empty();
	}
}
