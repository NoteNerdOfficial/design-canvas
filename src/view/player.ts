import { App, Modal, setIcon } from "obsidian";
import { Doc, clone } from "../engine/document";
import { multiply, unionRects } from "../engine/geometry";
import { imagePathsIn } from "../engine/images";
import {
	Flow,
	blendFrame,
	easingCss,
	easingFn,
	flowFrames,
	flowsOf,
	hotspotAt,
	hotspots,
	liveInteractions,
	matchLayers,
	overlayOf,
	reverseDirection,
	transitionOf,
} from "../engine/prototype";
import { drawNode } from "../engine/render";
import { CanvasTextMeasurer } from "../engine/text";
import type { DNode, Direction, Interaction, Trigger, TransitionSpec, TransitionType } from "../engine/types";
import type { VaultImages } from "./images";

const measurer = new CanvasTextMeasurer();
type Spec = Required<TransitionSpec>;

export interface PlayerOptions {
	/** Opens a note or web address that a layer links to. */
	openLink(target: string): void;
	/** Called after the screen showing changes. */
	onChange?(): void;
	/** Called when a click lands on nothing, after the hotspots flash. */
	onMiss?(e: MouseEvent): void;
	/** The largest a frame may be scaled up. */
	maxScale?: number;
}

/** A frame on screen: its box, the part that scrolls, and the layers that stay put. */
interface Screen {
	frame: string;
	el: HTMLElement;
	scroller: HTMLElement;
	fixed: HTMLCanvasElement;
	fit: number;
	/** Timers for this screen's after-delay interactions. */
	timers: number[];
}

interface OverlayScreen {
	screen: Screen;
	layer: HTMLElement;
	interaction: Interaction;
}

/** What a hover or press set going, to undo when the pointer leaves or lifts. */
interface Undo {
	kind: "navigate" | "overlay";
	/** The hotspot's box in the player, while the pointer stays inside it nothing is undone. */
	rect: DOMRect;
}

const VEC: Record<Direction, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

/**
 * Plays a design's frames as a prototype inside an element: clicks, hovers,
 * presses, keys and timers set off interactions; screens change with
 * transitions; overlays open over them; long frames scroll; back retraces
 * the way it came.
 */
/** Actions that change what's on screen; a click runs at most one of them. */
const SCREEN_ACTIONS = new Set<Interaction["action"]>(["navigate", "back", "overlay", "swap", "close"]);

export class Player {
	readonly el: HTMLElement;
	readonly flow: Flow;
	private base: Screen | null = null;
	private overlays: OverlayScreen[] = [];
	private busy = false;
	private hovered: { id: string; screen: Screen } | null = null;
	private hoverUndo: Undo | null = null;
	private pressUndo: Undo | null = null;

	constructor(
		private readonly doc: Doc,
		start: string,
		parent: HTMLElement,
		private readonly images: VaultImages,
		private readonly opts: PlayerOptions,
	) {
		this.flow = new Flow(doc, start);
		this.el = parent.createDiv({ cls: "dc-player", attr: { tabindex: "0" } });
		this.el.addEventListener("click", (e) => this.click(e));
		this.el.addEventListener("mousemove", (e) => this.move(e));
		this.el.addEventListener("mouseleave", () => this.leaveAll());
		this.el.addEventListener("mousedown", (e) => this.press(e));
		activeDocument.addEventListener("mouseup", this.release);
		this.el.addEventListener("keydown", (e) => {
			if (this.key(e)) {
				e.preventDefault();
				e.stopPropagation();
			}
		});
	}

	get frames(): string[] {
		return flowFrames(this.doc, this.doc.must(this.current).parent ?? this.doc.pages[0]);
	}

	get current(): string {
		return this.flow.current;
	}

	/** Loads the images of every frame on the page, then shows the first. */
	async load(): Promise<void> {
		const ids = this.frames;
		await Promise.all(imagePathsIn(ids.flatMap((id) => [this.doc.must(id), ...this.doc.descendants(id)])).map((p) => this.images.load(p)));
		this.draw();
	}

	/** Draws what is showing again, to fit the player's box. */
	draw(): void {
		const scroll = this.base ? { x: this.base.scroller.scrollLeft, y: this.base.scroller.scrollTop } : null;
		this.dropScreen(this.base);
		this.base = this.makeScreen(this.current);
		if (this.base && scroll) this.base.scroller.scrollTo(scroll.x, scroll.y);
		const open = this.overlays.splice(0);
		for (const o of open) {
			o.layer.remove();
			this.dropScreen(o.screen);
		}
		for (const o of open) void this.openOverlay(o.interaction, false);
	}

	dispose(): void {
		activeDocument.removeEventListener("mouseup", this.release);
		this.dropScreen(this.base);
		for (const o of this.overlays) this.dropScreen(o.screen);
	}

	private box(): { width: number; height: number } {
		return { width: this.el.clientWidth, height: this.el.clientHeight };
	}

	private fitFor(frame: DNode): number {
		const b = this.box();
		return Math.max(0.01, Math.min(b.width / frame.width, b.height / frame.height, this.opts.maxScale ?? 2));
	}

	/** The frame's content area: the frame, grown to what is in it along the ways it scrolls. */
	private contentSize(f: DNode): { width: number; height: number } {
		const mode = f.protoScroll ?? "none";
		if (mode === "none") return { width: f.width, height: f.height };
		const kids = f.children.map((id) => this.doc.must(id)).filter((n) => n.visible && !n.scrollFixed);
		const fw = this.doc.worldBounds(f.id);
		const r = unionRects(kids.map((k) => this.doc.worldBounds(k.id)));
		const right = r ? Math.max(f.width, r.x + r.width - fw.x) : f.width;
		const bottom = r ? Math.max(f.height, r.y + r.height - fw.y) : f.height;
		return { width: mode === "horizontal" || mode === "both" ? right : f.width, height: mode === "vertical" || mode === "both" ? bottom : f.height };
	}

	/** Draws a frame into a new screen box: content in a scroller, fixed layers above it. */
	private makeScreen(frameId: string, fitOverride?: number): Screen | null {
		const f = this.doc.get(frameId);
		if (!f) return null;
		const fit = fitOverride ?? this.fitFor(f);
		const b = this.box();
		const el = this.el.createDiv({ cls: "dc-player-screen" });
		el.setCssStyles({ width: `${f.width * fit}px`, height: `${f.height * fit}px`, left: `${(b.width - f.width * fit) / 2}px`, top: `${(b.height - f.height * fit) / 2}px` });
		const scroller = el.createDiv({ cls: "dc-player-scroll" });
		const mode = f.protoScroll ?? "none";
		scroller.toggleClass("is-scroll-x", mode === "horizontal" || mode === "both");
		scroller.toggleClass("is-scroll-y", mode === "vertical" || mode === "both");
		const size = this.contentSize(f);
		const content = scroller.createEl("canvas", { cls: "dc-player-frame" });
		const fixedIds = f.children.filter((id) => this.doc.must(id).scrollFixed && this.doc.must(id).visible);
		// Drawn at the content's full size, without the layers that stay put.
		this.withFrameAs(f, size, fixedIds, () => this.paint(content, frameId, size, fit));
		const fixed = el.createEl("canvas", { cls: "dc-player-fixed" });
		this.paintFixed(fixed, f, fixedIds, fit);
		const screen: Screen = { frame: frameId, el, scroller, fixed, fit, timers: [] };
		this.armDelays(screen);
		return screen;
	}

	/** Runs drawing with the frame sized to its content and its fixed layers hidden, then puts both back. */
	private withFrameAs(f: DNode, size: { width: number; height: number }, hidden: string[], run: () => void): void {
		const was = { width: f.width, height: f.height };
		f.width = size.width;
		f.height = size.height;
		for (const id of hidden) this.doc.must(id).visible = false;
		try {
			run();
		} finally {
			f.width = was.width;
			f.height = was.height;
			for (const id of hidden) this.doc.must(id).visible = true;
		}
	}

	private paint(canvas: HTMLCanvasElement, frameId: string, size: { width: number; height: number }, fit: number, doc: Doc = this.doc): void {
		const dpr = window.devicePixelRatio || 1;
		canvas.width = Math.max(1, Math.round(size.width * fit * dpr));
		canvas.height = Math.max(1, Math.round(size.height * fit * dpr));
		canvas.setCssStyles({ width: `${size.width * fit}px`, height: `${size.height * fit}px` });
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		const f = doc.must(frameId);
		const s = fit * dpr;
		const m = multiply([s, 0, 0, s, -f.x * s, -f.y * s], doc.parentMatrix(frameId));
		ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
		drawNode(ctx, doc, frameId, { measurer, scale: s, images: this.images });
	}

	private paintFixed(canvas: HTMLCanvasElement, f: DNode, ids: string[], fit: number): void {
		const dpr = window.devicePixelRatio || 1;
		canvas.width = Math.max(1, Math.round(f.width * fit * dpr));
		canvas.height = Math.max(1, Math.round(f.height * fit * dpr));
		canvas.setCssStyles({ width: `${f.width * fit}px`, height: `${f.height * fit}px` });
		const ctx = canvas.getContext("2d");
		if (!ctx || !ids.length) return;
		const s = fit * dpr;
		const fw = this.doc.worldBounds(f.id);
		for (const id of ids) {
			const m = multiply([s, 0, 0, s, -fw.x * s, -fw.y * s], this.doc.parentMatrix(id));
			ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
			drawNode(ctx, this.doc, id, { measurer, scale: s, images: this.images });
		}
	}

	private dropScreen(s: Screen | null): void {
		if (!s) return;
		for (const t of s.timers) window.clearTimeout(t);
		s.el.remove();
	}

	/** Starts the timers for a screen's after-delay interactions. */
	private armDelays(screen: Screen): void {
		for (const n of [this.doc.must(screen.frame), ...this.doc.descendants(screen.frame)]) {
			for (const i of liveInteractions(this.doc, n, ["delay"])) {
				screen.timers.push(window.setTimeout(() => void this.run(i, screen), Math.max(0, i.delay ?? 800)));
			}
		}
	}

	/** The screen on top: the last overlay, or the base. */
	private top(): Screen | null {
		return this.overlays[this.overlays.length - 1]?.screen ?? this.base;
	}

	/** The layer with one of these triggers under the pointer on a screen, fixed layers first. */
	private hitOn(screen: Screen, e: MouseEvent, triggers: Trigger[]): DNode | null {
		const r = screen.el.getBoundingClientRect();
		const px = e.clientX - r.left;
		const py = e.clientY - r.top;
		if (px < 0 || py < 0 || px > r.width || py > r.height) return null;
		const f = this.doc.must(screen.frame);
		const fw = this.doc.worldBounds(f.id);
		const fixedIds = f.children.filter((id) => this.doc.must(id).scrollFixed && this.doc.must(id).visible);
		const still = { x: fw.x + px / screen.fit, y: fw.y + py / screen.fit };
		for (let i = fixedIds.length - 1; i >= 0; i--) {
			const hit = hotspotAt(this.doc, fixedIds[i], still, triggers);
			if (hit) return hit;
		}
		const scrolled = { x: still.x + screen.scroller.scrollLeft / screen.fit, y: still.y + screen.scroller.scrollTop / screen.fit };
		let hit: DNode | null = null;
		for (const id of fixedIds) this.doc.must(id).visible = false;
		try {
			hit = hotspotAt(this.doc, screen.frame, scrolled, triggers);
		} finally {
			for (const id of fixedIds) this.doc.must(id).visible = true;
		}
		return hit;
	}

	/** Which screen the pointer is over and what it hits there; overlays above the base. */
	private hit(e: MouseEvent, triggers: Trigger[]): { node: DNode; screen: Screen } | null {
		const top = this.top();
		if (!top) return null;
		const node = this.hitOn(top, e, triggers);
		return node ? { node, screen: top } : null;
	}

	private insideTop(e: MouseEvent): boolean {
		const top = this.top();
		if (!top) return false;
		const r = top.el.getBoundingClientRect();
		return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
	}

	private click(e: MouseEvent): void {
		const found = this.hit(e, ["click"]);
		if (!found) {
			const o = this.overlays[this.overlays.length - 1];
			if (o && !this.insideTop(e)) {
				if (overlayOf(o.interaction).closeOnOutside) void this.closeOverlay();
				return;
			}
			this.flash();
			this.opts.onMiss?.(e);
			return;
		}
		e.preventDefault();
		e.stopPropagation();
		void this.runAll(liveInteractions(this.doc, found.node, ["click"]), found.screen);
	}

	/**
	 * A layer's actions, one after another. Only one may change the screen:
	 * the first that does ends the run, so "back" and "navigate" on the same
	 * button don't animate over each other; a back with nowhere to go falls
	 * through to the next. Nothing starts while a screen change is under way.
	 */
	private async runAll(list: Interaction[], from: Screen | null): Promise<void> {
		if (this.busy) return;
		for (const i of list) {
			const changes = SCREEN_ACTIONS.has(i.action);
			const done = await this.run(i, from);
			if (changes && done) return;
		}
	}

	private move(e: MouseEvent): void {
		this.el.toggleClass("is-over-link", !!this.hit(e, ["click", "hover", "press"]));
		// A hover's screen stays until the pointer leaves where the hotspot was.
		if (this.hoverUndo && !inRect(this.hoverUndo.rect, e)) {
			const undo = this.hoverUndo;
			this.hoverUndo = null;
			void this.undo(undo);
		}
		const found = this.hit(e, ["hover", "enter", "leave"]);
		if (found?.node.id === this.hovered?.id) return;
		const was = this.hovered;
		this.hovered = found ? { id: found.node.id, screen: found.screen } : null;
		if (was && this.doc.get(was.id)) void this.runAll(liveInteractions(this.doc, this.doc.must(was.id), ["leave"]), was.screen);
		if (!found) return;
		void this.runAll(liveInteractions(this.doc, found.node, ["enter"]), found.screen);
		const hover = liveInteractions(this.doc, found.node, ["hover"])[0];
		if (hover && !this.hoverUndo) {
			const rect = this.rectOf(found.node, found.screen);
			void this.run(hover, found.screen).then((done) => {
				if (done && (hover.action === "navigate" || hover.action === "overlay" || hover.action === "swap")) this.hoverUndo = { kind: hover.action === "navigate" ? "navigate" : "overlay", rect };
			});
		}
	}

	private leaveAll(): void {
		const was = this.hovered;
		this.hovered = null;
		if (was && this.doc.get(was.id)) void this.runAll(liveInteractions(this.doc, this.doc.must(was.id), ["leave"]), was.screen);
		if (this.hoverUndo) {
			const undo = this.hoverUndo;
			this.hoverUndo = null;
			void this.undo(undo);
		}
	}

	private press(e: MouseEvent): void {
		const found = this.hit(e, ["press"]);
		if (!found) return;
		const i = liveInteractions(this.doc, found.node, ["press"])[0];
		if (!i) return;
		e.preventDefault();
		const rect = this.rectOf(found.node, found.screen);
		void this.run(i, found.screen).then((done) => {
			if (done && (i.action === "navigate" || i.action === "overlay" || i.action === "swap")) this.pressUndo = { kind: i.action === "navigate" ? "navigate" : "overlay", rect };
		});
	}

	private readonly release = (): void => {
		const undo = this.pressUndo;
		this.pressUndo = null;
		if (undo) void this.undo(undo);
	};

	private async undo(u: Undo): Promise<void> {
		if (u.kind === "navigate") await this.back();
		else await this.closeOverlay();
	}

	/** Key-press interactions on the screen on top. Returns true when a key was used. */
	key(e: KeyboardEvent): boolean {
		const top = this.top();
		if (!top) return false;
		for (const n of [this.doc.must(top.frame), ...this.doc.descendants(top.frame)]) {
			for (const i of liveInteractions(this.doc, n, ["key"])) {
				if (i.key && (i.key === e.key || i.key.toLowerCase() === e.key.toLowerCase())) {
					void this.run(i, top);
					return true;
				}
			}
		}
		return false;
	}

	/** A layer's box on screen, in page coordinates. */
	private rectOf(n: DNode, screen: Screen): DOMRect {
		const r = screen.el.getBoundingClientRect();
		const fw = this.doc.worldBounds(screen.frame);
		const b = this.doc.worldBounds(n.id);
		const fixed = this.isFixed(n.id, screen.frame);
		const sx = fixed ? 0 : screen.scroller.scrollLeft;
		const sy = fixed ? 0 : screen.scroller.scrollTop;
		return new DOMRect(r.left + (b.x - fw.x) * screen.fit - sx, r.top + (b.y - fw.y) * screen.fit - sy, b.width * screen.fit, b.height * screen.fit);
	}

	private isFixed(id: string, frame: string): boolean {
		let n = this.doc.get(id);
		while (n && n.parent !== frame) n = this.doc.get(n.parent);
		return !!n?.scrollFixed;
	}

	/** Does what an interaction says. Resolves true when something happened. */
	async run(i: Interaction, from: Screen | null = this.top()): Promise<boolean> {
		const spec = transitionOf(i);
		switch (i.action) {
			case "open":
				if (i.target) this.opts.openLink(i.target);
				return !!i.target;
			case "back":
				if (this.overlays.length) return this.closeOverlay();
				return this.back();
			case "close":
				return this.closeOverlay();
			case "overlay":
				return this.openOverlay(i, true);
			case "swap":
				if (this.overlays.length) await this.closeOverlay(true);
				return this.openOverlay(i, true);
			case "scroll":
				return this.scrollTo(i, from);
			case "navigate": {
				if (!i.target || this.busy) return false;
				const keep = i.keepScroll && this.base ? { x: this.base.scroller.scrollLeft, y: this.base.scroller.scrollTop } : null;
				for (const o of this.overlays.splice(0)) {
					o.layer.remove();
					this.dropScreen(o.screen);
				}
				const from = this.current;
				if (!this.flow.go(i.target, spec)) return false;
				await this.transition(from, i.target, spec, false);
				if (keep && this.base) this.base.scroller.scrollTo(keep.x, keep.y);
				return true;
			}
		}
		return false;
	}

	private scrollTo(i: Interaction, screen: Screen | null): boolean {
		const n = i.target ? this.doc.get(i.target) : undefined;
		if (!n || !screen) return false;
		const fw = this.doc.worldBounds(screen.frame);
		const b = this.doc.worldBounds(n.id);
		screen.scroller.scrollTo({ left: (b.x - fw.x) * screen.fit, top: (b.y - fw.y) * screen.fit, behavior: transitionOf(i).type === "instant" ? "auto" : "smooth" });
		return true;
	}

	/** Briefly outlines everything that reacts on the screen on top, after a click that missed. */
	flash(): void {
		const top = this.top();
		if (!top) return;
		const host = this.el.getBoundingClientRect();
		for (const n of hotspots(this.doc, top.frame)) {
			const r = this.rectOf(n, top);
			const el = this.el.createDiv({ cls: "dc-player-hot" });
			el.setCssStyles({ left: `${r.left - host.left}px`, top: `${r.top - host.top}px`, width: `${r.width}px`, height: `${r.height}px` });
			window.setTimeout(() => el.remove(), 700);
		}
	}

	/** Moves the base screen from one frame to another with a transition. */
	private async transition(fromFrame: string, toFrame: string, spec: Spec, back: boolean): Promise<void> {
		const reduced = activeWindow.matchMedia("(prefers-reduced-motion: reduce)").matches;
		const old = this.base;
		const next = this.makeScreen(toFrame);
		this.base = next;
		this.opts.onChange?.();
		if (!old || !next) return this.dropScreen(old);
		let type: TransitionType = reduced ? "instant" : spec.type;
		let dir = spec.direction;
		// Back runs the way in backwards.
		if (back) {
			dir = reverseDirection(dir);
			if (type === "move-in") type = "move-out";
			else if (type === "move-out") type = "move-in";
			else if (type === "slide-in") type = "slide-out";
			else if (type === "slide-out") type = "slide-in";
		}
		if (type === "instant" || spec.duration <= 0) return this.dropScreen(old);
		this.busy = true;
		// Screens move inside the device's box, not across the whole stage.
		const box = this.el.getBoundingClientRect();
		const a = old.el.getBoundingClientRect();
		const b = next.el.getBoundingClientRect();
		const l = Math.min(a.left, b.left) - box.left;
		const t = Math.min(a.top, b.top) - box.top;
		const r = box.right - Math.max(a.right, b.right);
		const btm = box.bottom - Math.max(a.bottom, b.bottom);
		this.el.setCssStyles({ clipPath: `inset(${t}px ${r}px ${btm}px ${l}px)` });
		try {
			if (type === "smart") await this.smart(fromFrame, toFrame, old, next, spec);
			else await this.animatePair(old, next, type, dir, spec);
		} finally {
			this.el.setCssStyles({ clipPath: "" });
			this.dropScreen(old);
			this.busy = false;
		}
	}

	/** Moves two screens the way a transition says, with the browser's own animation. */
	private animatePair(old: Screen, next: Screen, type: TransitionType, dir: Direction, spec: Spec): Promise<unknown> {
		const [vx, vy] = VEC[dir];
		const at = (k: number) => `translate(${vx * k * 100}%, ${vy * k * 100}%)`;
		const opts: KeyframeAnimationOptions = { duration: spec.duration, easing: easingCss(spec.easing), fill: "forwards" };
		const steps: Animation[] = [];
		const raise = (s: Screen) => this.el.appendChild(s.el);
		if (type === "dissolve") {
			raise(next);
			steps.push(next.el.animate([{ opacity: 0 }, { opacity: 1 }], opts));
		} else if (type === "move-in") {
			raise(next);
			steps.push(next.el.animate([{ transform: at(-1) }, { transform: at(0) }], opts));
		} else if (type === "move-out") {
			raise(old);
			steps.push(old.el.animate([{ transform: at(0) }, { transform: at(1) }], opts));
		} else if (type === "push") {
			raise(next);
			steps.push(next.el.animate([{ transform: at(-1) }, { transform: at(0) }], opts));
			steps.push(old.el.animate([{ transform: at(0) }, { transform: at(1) }], opts));
		} else if (type === "slide-in") {
			raise(next);
			steps.push(next.el.animate([{ transform: at(-1) }, { transform: at(0) }], opts));
			steps.push(old.el.animate([{ transform: at(0), filter: "brightness(1)" }, { transform: at(0.3), filter: "brightness(0.8)" }], opts));
		} else if (type === "slide-out") {
			raise(old);
			steps.push(old.el.animate([{ transform: at(0) }, { transform: at(1) }], opts));
			steps.push(next.el.animate([{ transform: at(-0.3), filter: "brightness(0.8)" }, { transform: at(0), filter: "brightness(1)" }], opts));
		}
		return Promise.all(steps.map((a) => a.finished)).catch(() => undefined);
	}

	/** Smart animate: layers with the same name move, resize and recolour into place; the rest fade. */
	private async smart(fromFrame: string, toFrame: string, old: Screen, next: Screen, spec: Spec): Promise<void> {
		const matches = matchLayers(this.doc, fromFrame, toFrame);
		const copy = new Doc(clone(this.doc.toFile()));
		const canvas = this.el.createEl("canvas", { cls: "dc-player-tween" });
		canvas.setCssStyles({ left: next.el.style.left, top: next.el.style.top });
		next.el.setCssStyles({ visibility: "hidden" });
		const to = this.doc.must(toFrame);
		const ease = easingFn(spec.easing);
		const matched = new Set(matches.values());
		// What only the old frame had: its outermost such layers, faded out where they were.
		const leaving = this.doc.descendants(fromFrame).filter((n) => !matched.has(n.id) && (n.parent === fromFrame || matched.has(n.parent ?? "")));
		const fromW = this.doc.worldBounds(fromFrame);
		const fit = next.fit;
		const dpr = window.devicePixelRatio || 1;
		const start = performance.now();
		await new Promise<void>((resolve) => {
			const tick = (now: number) => {
				const t = Math.min(1, (now - start) / spec.duration);
				const k = ease(t);
				blendFrame(this.doc, copy, toFrame, matches, k);
				this.paint(canvas, toFrame, { width: to.width, height: to.height }, fit, copy);
				const ctx = canvas.getContext("2d");
				if (ctx) {
					ctx.save();
					ctx.globalAlpha = Math.max(0, 1 - k);
					const s = fit * dpr;
					for (const n of leaving) {
						const m = multiply([s, 0, 0, s, (-fromW.x) * s, (-fromW.y) * s], this.doc.parentMatrix(n.id));
						ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
						drawNode(ctx, this.doc, n.id, { measurer, scale: s, images: this.images });
					}
					ctx.restore();
				}
				if (t < 1) window.requestAnimationFrame(tick);
				else resolve();
			};
			old.el.setCssStyles({ visibility: "hidden" });
			window.requestAnimationFrame(tick);
		});
		next.el.setCssStyles({ visibility: "" });
		canvas.remove();
	}

	/** Opens a frame as an overlay over the screen, where its settings place it. */
	private async openOverlay(i: Interaction, animate: boolean): Promise<boolean> {
		if (!i.target || !this.base) return false;
		const f = this.doc.get(i.target);
		if (!f) return false;
		const o = overlayOf(i);
		const layer = this.el.createDiv({ cls: "dc-player-overlay" });
		const baseEl = this.base.el;
		layer.setCssStyles({ left: baseEl.style.left, top: baseEl.style.top, width: baseEl.style.width, height: baseEl.style.height, background: o.background || "transparent" });
		const screen = this.makeScreen(i.target, this.base.fit);
		if (!screen) {
			layer.remove();
			return false;
		}
		layer.appendChild(screen.el);
		const bw = this.doc.must(this.base.frame).width * this.base.fit;
		const bh = this.doc.must(this.base.frame).height * this.base.fit;
		const w = f.width * this.base.fit;
		const h = f.height * this.base.fit;
		const pos = o.position;
		const x = pos.includes("left") ? 0 : pos.includes("right") ? bw - w : (bw - w) / 2;
		const y = pos.startsWith("top") ? 0 : pos.startsWith("bottom") ? bh - h : (bh - h) / 2;
		screen.el.setCssStyles({ left: `${x}px`, top: `${y}px` });
		this.overlays.push({ screen, layer, interaction: i });
		this.opts.onChange?.();
		const spec = transitionOf(i);
		if (!animate || spec.type === "instant" || activeWindow.matchMedia("(prefers-reduced-motion: reduce)").matches) return true;
		const opts: KeyframeAnimationOptions = { duration: spec.duration, easing: easingCss(spec.easing), fill: "forwards" };
		const runs: Promise<unknown>[] = [layer.animate([{ backgroundColor: "transparent" }, { backgroundColor: o.background || "transparent" }], opts).finished];
		if (spec.type === "move-in" || spec.type === "push" || spec.type === "slide-in") {
			const [vx, vy] = VEC[spec.direction];
			runs.push(screen.el.animate([{ transform: `translate(${-vx * 100}%, ${-vy * 100}%)` }, { transform: "none" }], opts).finished);
		} else runs.push(screen.el.animate([{ opacity: 0 }, { opacity: 1 }], opts).finished);
		await Promise.all(runs).catch(() => undefined);
		return true;
	}

	/** Closes the overlay on top, the way it opened but backwards. */
	private async closeOverlay(quick = false): Promise<boolean> {
		const o = this.overlays.pop();
		if (!o) return false;
		this.opts.onChange?.();
		const spec = transitionOf(o.interaction);
		if (!quick && spec.type !== "instant" && !activeWindow.matchMedia("(prefers-reduced-motion: reduce)").matches) {
			const opts: KeyframeAnimationOptions = { duration: Math.min(spec.duration, 250), easing: "ease-in", fill: "forwards" };
			const runs: Promise<unknown>[] = [o.layer.animate([{ opacity: 1 }, { opacity: 0 }], opts).finished];
			if (spec.type === "move-in" || spec.type === "push" || spec.type === "slide-in") {
				const [vx, vy] = VEC[spec.direction];
				runs.push(o.screen.el.animate([{ transform: "none" }, { transform: `translate(${-vx * 100}%, ${-vy * 100}%)` }], opts).finished);
			}
			await Promise.all(runs).catch(() => undefined);
		}
		o.layer.remove();
		this.dropScreen(o.screen);
		return true;
	}

	/** Goes back a screen, running the way in backwards; with an overlay open, closes it. */
	async back(): Promise<boolean> {
		if (this.busy) return false;
		if (this.overlays.length) return this.closeOverlay();
		const from = this.current;
		const prev = this.flow.back();
		if (!prev) return false;
		await this.transition(from, prev.frame, prev.transition, true);
		return true;
	}

	/** Next or previous frame in reading order, as the arrow keys do. */
	step(by: 1 | -1): void {
		if (this.busy) return;
		const frames = this.frames;
		const to = frames[frames.indexOf(this.current) + by];
		if (!to) return;
		const from = this.current;
		const spec: Spec = { type: "move-in", direction: by > 0 ? "left" : "right", easing: "ease-out", duration: 280 };
		for (const o of this.overlays.splice(0)) {
			o.layer.remove();
			this.dropScreen(o.screen);
		}
		this.flow.go(to, spec);
		void this.transition(from, to, spec, false);
	}

	restart(first: string): void {
		if (this.busy) return;
		for (const o of this.overlays.splice(0)) {
			o.layer.remove();
			this.dropScreen(o.screen);
		}
		const from = this.current;
		this.flow.reset(first);
		void this.transition(from, first, { type: "dissolve", direction: "left", easing: "ease-out", duration: 250 }, false);
	}
}

function inRect(r: DOMRect, e: MouseEvent): boolean {
	return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
}

/** Opens what a prototype layer links to: a web address in the browser, a note in a new tab. */
export function openPrototypeLink(app: App, target: string, sourcePath: string): void {
	if (/^https?:\/\//i.test(target)) window.open(target);
	else void app.workspace.openLinkText(target, sourcePath, "tab");
}

/** The prototype full screen, with a bar to choose a flow and step through frames, and keys to match. */
export class PlayModal extends Modal {
	private player: Player | null = null;
	private start: string;
	private readonly resize = () => this.player?.draw();

	constructor(
		app: App,
		private readonly design: Doc,
		start: string,
		private readonly images: VaultImages,
		private readonly openLink: (target: string) => void,
	) {
		super(app);
		this.start = start;
	}

	onOpen(): void {
		this.containerEl.addClass("dc-play-modal");
		const page = this.design.get(this.design.must(this.start).parent ?? "");
		if (page?.protoBackground) this.containerEl.setCssProps({ "--dc-play-bg": page.protoBackground });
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
		const flows = page ? flowsOf(this.design, page.id) : [];
		if (flows.length > 1) {
			const pick = bar.createEl("select", { cls: "dropdown dc-play-flow" });
			for (const f of flows) pick.createEl("option", { value: f.frame, text: f.name });
			pick.value = flows.some((f) => f.frame === this.start) ? this.start : flows[0].frame;
			pick.addEventListener("change", () => {
				this.start = pick.value;
				this.player?.restart(this.start);
			});
		}
		const back = button("undo-2", "Back (⌫)", () => void this.player?.back());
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
		// The prototype's own key presses come first; the bar's keys only when it has none for that key.
		const keyed = (key: string, run: () => void) =>
			this.scope.register([], key, (e) => {
				if (this.player?.key(e)) return false;
				run();
				return false;
			});
		keyed("ArrowRight", () => this.player?.step(1));
		keyed("ArrowLeft", () => this.player?.step(-1));
		keyed("Backspace", () => void this.player?.back());
		keyed("R", () => this.player?.restart(this.start));
		this.scope.register(null, null, (e) => (this.player?.key(e) ? false : undefined));
		activeWindow.addEventListener("resize", this.resize);
	}

	onClose(): void {
		activeWindow.removeEventListener("resize", this.resize);
		this.player?.dispose();
		this.player = null;
		this.modalEl.empty();
	}
}
