import { Component, setIcon } from "obsidian";
import { ZOOM_STEP, ZoomView, atRest, wheelFactor, zoomAt } from "../engine/zoom";

const SETTLE_MS = 120;
/** A design drawn within this many milliseconds is drawn afresh on every frame of a gesture. */
const SMOOTH_MS = 12;

interface Shot {
	picture: HTMLCanvasElement;
	view: ZoomView;
}

interface SurfaceOptions {
	/** Takes the gestures; the canvas itself, or a box around it. */
	stage: HTMLElement;
	canvas: HTMLCanvasElement;
	/** Full screen, the wheel zooms by itself and a drag always pans. In a note, neither gets in the way of scrolling. */
	fullScreen: boolean;
	max: () => number;
	/** Draws the design at `view`, sharp. */
	draw: () => void;
	onChange?: () => void;
}

/**
 * Zoom and pan for a drawn design. While a gesture runs, a design that draws
 * quickly is drawn on every frame. For a slower one the last picture is moved
 * and scaled over a softer one of the whole design, so no part is left empty,
 * and the design itself is drawn once the gesture pauses.
 */
export class ZoomSurface extends Component {
	view: ZoomView = { s: 1, x: 0, y: 0 };
	private shot: Shot | null = null;
	/** The whole design, as it was drawn at rest. */
	private whole: Shot | null = null;
	/** How long the design last took to draw. */
	private cost = Infinity;
	private frame = 0;
	private timer = 0;
	private readonly pointers = new Map<number, { x: number; y: number }>();
	/** Set while a press has moved the picture, so letting go is not a click. */
	private moved = false;

	constructor(private readonly o: SurfaceOptions) {
		super();
	}

	onload(): void {
		const { stage } = this.o;
		this.registerDomEvent(stage, "wheel", (e) => this.wheel(e), { passive: false });
		this.registerDomEvent(stage, "pointerdown", (e) => this.down(e));
		this.registerDomEvent(stage, "pointermove", (e) => this.move(e));
		const up = (e: PointerEvent) => {
			this.pointers.delete(e.pointerId);
			if (!this.pointers.size) stage.removeClass("is-panning");
		};
		this.registerDomEvent(stage, "pointerup", up);
		this.registerDomEvent(stage, "pointercancel", up);
		this.registerDomEvent(stage, "dragstart", (e) => this.active && e.preventDefault());
		// The editor would take a press on an embed as a place for the cursor.
		this.registerDomEvent(stage, "mousedown", (e) => this.active && e.stopPropagation());
		this.registerDomEvent(
			stage,
			"click",
			(e) => {
				if (!this.moved) return;
				this.moved = false;
				e.preventDefault();
				e.stopImmediatePropagation();
			},
			{ capture: true },
		);
	}

	onunload(): void {
		const win = this.o.stage.win;
		win.cancelAnimationFrame(this.frame);
		win.clearTimeout(this.timer);
		this.shot = this.whole = null;
	}

	/** Whether a drag pans here now. */
	private get active(): boolean {
		return this.o.fullScreen || !atRest(this.view);
	}

	in(): void {
		this.step(ZOOM_STEP);
	}

	out(): void {
		this.step(1 / ZOOM_STEP);
	}

	reset(): void {
		this.set({ s: 1, x: 0, y: 0 });
	}

	/** Back to rest without drawing, when what is shown is about to be drawn anew. */
	forget(): void {
		this.view = { s: 1, x: 0, y: 0 };
		this.changed();
		this.o.onChange?.();
	}

	/** The canvas holds a new sharp picture. */
	drawn(): void {
		this.shot = null;
	}

	/** The design is not what it was, so no earlier picture of it will do. */
	changed(): void {
		this.shot = this.whole = null;
		this.cost = Infinity;
	}

	/** Copies what the canvas holds. */
	private capture(): Shot {
		const { canvas } = this.o;
		const picture = canvas.doc.createElement("canvas");
		picture.width = canvas.width;
		picture.height = canvas.height;
		picture.getContext("2d")?.drawImage(canvas, 0, 0);
		return { picture, view: this.view };
	}

	private sharp(): void {
		const start = performance.now();
		this.o.draw();
		this.cost = performance.now() - start;
	}

	private step(factor: number): void {
		const r = this.o.canvas.getBoundingClientRect();
		this.set(zoomAt(this.view, factor, r.width / 2, r.height / 2, this.o.max()));
	}

	private at(factor: number, clientX: number, clientY: number): void {
		const r = this.o.canvas.getBoundingClientRect();
		this.set(zoomAt(this.view, factor, clientX - r.left, clientY - r.top, this.o.max()));
	}

	private set(view: ZoomView): void {
		if (!this.shot && (this.cost > SMOOTH_MS || (atRest(this.view) && !this.whole))) {
			this.shot = this.capture();
			if (atRest(this.view)) this.whole = this.shot;
		}
		this.view = view;
		this.o.onChange?.();
		const win = this.o.stage.win;
		win.cancelAnimationFrame(this.frame);
		this.frame = win.requestAnimationFrame(() => this.quick());
		win.clearTimeout(this.timer);
		this.timer = win.setTimeout(() => {
			win.cancelAnimationFrame(this.frame);
			this.sharp();
		}, SETTLE_MS);
	}

	private quick(): void {
		if (this.cost <= SMOOTH_MS) return this.sharp();
		const { canvas } = this.o;
		const ctx = canvas.getContext("2d");
		if (!ctx || !this.shot) return;
		const dpr = this.o.stage.win.devicePixelRatio || 1;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		for (const shot of new Set([this.whole, this.shot])) {
			if (!shot) continue;
			const { picture, view: from } = shot;
			const k = this.view.s / from.s;
			ctx.setTransform(k, 0, 0, k, (this.view.x - from.x * k) * dpr, (this.view.y - from.y * k) * dpr);
			// See-through parts would otherwise show both pictures.
			if (shot !== this.whole) ctx.clearRect(0, 0, picture.width, picture.height);
			ctx.drawImage(picture, 0, 0);
		}
	}

	private wheel(e: WheelEvent): void {
		// A trackpad pinch arrives as a wheel with Ctrl held.
		if (!this.o.fullScreen && !e.ctrlKey && !e.metaKey) return;
		e.preventDefault();
		e.stopPropagation();
		this.at(wheelFactor(e.deltaY, e.deltaMode), e.clientX, e.clientY);
	}

	private down(e: PointerEvent): void {
		if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
		if (!this.pointers.size) this.moved = false;
		this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (this.active) e.stopPropagation();
	}

	private move(e: PointerEvent): void {
		const was = this.pointers.get(e.pointerId);
		if (!was) return;
		const now = { x: e.clientX, y: e.clientY };
		const other = [...this.pointers].find(([id]) => id !== e.pointerId)?.[1];
		if (!other && !this.active) return;
		if (!other && !this.moved && Math.hypot(now.x - was.x, now.y - was.y) < 3) return;
		if (!this.moved) {
			this.moved = true;
			this.o.stage.addClass("is-panning");
			this.o.stage.setPointerCapture(e.pointerId);
		}
		this.pointers.set(e.pointerId, now);
		if (other) {
			const apart = (p: { x: number; y: number }) => Math.hypot(p.x - other.x, p.y - other.y) || 1;
			this.at(apart(now) / apart(was), (now.x + other.x) / 2, (now.y + other.y) / 2);
			this.set({ ...this.view, x: this.view.x + (now.x - was.x) / 2, y: this.view.y + (now.y - was.y) / 2 });
		} else {
			this.set({ ...this.view, x: this.view.x + now.x - was.x, y: this.view.y + now.y - was.y });
		}
	}
}

/** One button of the bar over an embed. Keeps the press from the note around it. */
export function barButton(bar: HTMLElement, icon: string, label: string, run: () => void): HTMLButtonElement {
	const b = bar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
	setIcon(b, icon);
	b.addEventListener("mousedown", (e) => e.stopPropagation());
	b.addEventListener("click", (e) => {
		e.preventDefault();
		e.stopPropagation();
		run();
	});
	return b;
}
