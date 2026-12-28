import { linksOf } from "./node-links";
import { Editor } from "./editor";
import { Point } from "./geometry";

export interface ViewerHost {
	openLink?(link: string): void;
	/** A layer has several links: ask which to open, at a point on the canvas. */
	chooseLink?(links: string[], at: Point): void;
}

const TAP_SLOP = 8;
const TAP_MS = 350;
const DOUBLE_TAP_MS = 300;
/** Velocity kept per millisecond while a flick coasts. */
const FRICTION = 0.995;

/**
 * Touch and pointer input for viewing a design without editing it: drag to
 * pan, pinch or ctrl+wheel to zoom, double tap to zoom to a frame or out to
 * everything, and tap a linked layer to open its link.
 */
export class ViewerInput {
	private pointers = new Map<number, Point>();
	private start: { at: Point; time: number; moved: boolean } | null = null;
	private pinch: { dist: number; mid: Point } | null = null;
	private lastTap: { at: Point; time: number } | null = null;
	private velocity: Point = { x: 0, y: 0 };
	private lastMove = 0;
	private coast = 0;
	private disposers: (() => void)[] = [];

	constructor(private readonly canvas: HTMLCanvasElement, private readonly editor: Editor, private readonly host: ViewerHost = {}) {
		const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
			canvas.addEventListener(type, fn, opts);
			this.disposers.push(() => canvas.removeEventListener(type, fn, opts));
		};
		on("pointerdown", (e) => this.onDown(e));
		on("pointermove", (e) => this.onMove(e));
		on("pointerup", (e) => this.onUp(e));
		on("pointercancel", (e) => this.onUp(e, true));
		on("wheel", (e) => this.onWheel(e), { passive: false });
		on("contextmenu", (e) => e.preventDefault());
	}

	dispose(): void {
		this.stopCoast();
		this.disposers.forEach((d) => d());
		this.disposers = [];
	}

	private point(e: { clientX: number; clientY: number }): Point {
		const r = this.canvas.getBoundingClientRect();
		return { x: e.clientX - r.left, y: e.clientY - r.top };
	}

	private stopCoast(): void {
		if (this.coast) window.cancelAnimationFrame(this.coast);
		this.coast = 0;
	}

	private pinchState(): { dist: number; mid: Point } | null {
		const [a, b] = [...this.pointers.values()];
		if (!a || !b) return null;
		return { dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
	}

	private onDown(e: PointerEvent): void {
		if (e.button > 0) return;
		e.preventDefault();
		this.stopCoast();
		this.canvas.setPointerCapture?.(e.pointerId);
		const p = this.point(e);
		this.pointers.set(e.pointerId, p);
		this.velocity = { x: 0, y: 0 };
		this.lastMove = e.timeStamp;
		if (this.pointers.size === 1) this.start = { at: p, time: e.timeStamp, moved: false };
		else {
			// A second finger turns the gesture into a pinch, which is never a tap.
			if (this.start) this.start.moved = true;
			this.pinch = this.pinchState();
		}
	}

	private onMove(e: PointerEvent): void {
		const prev = this.pointers.get(e.pointerId);
		if (!prev) return;
		const p = this.point(e);
		this.pointers.set(e.pointerId, p);
		const ed = this.editor;
		if (this.pointers.size >= 2 && this.pinch) {
			const next = this.pinchState();
			if (!next) return;
			const cam = ed.camera;
			// Zoom around the old midpoint, then follow the midpoint as it moves.
			const z = cam.zoom * (next.dist / this.pinch.dist);
			ed.zoomAt(this.pinch.mid, z);
			const c = ed.camera;
			ed.setCamera({ zoom: c.zoom, x: c.x + next.mid.x - this.pinch.mid.x, y: c.y + next.mid.y - this.pinch.mid.y });
			this.pinch = next;
			return;
		}
		const dx = p.x - prev.x;
		const dy = p.y - prev.y;
		if (this.start && !this.start.moved && Math.hypot(p.x - this.start.at.x, p.y - this.start.at.y) < TAP_SLOP) return;
		if (this.start) this.start.moved = true;
		const dt = Math.max(1, e.timeStamp - this.lastMove);
		this.lastMove = e.timeStamp;
		// Smooth the velocity so the last uneven move doesn't decide the flick.
		this.velocity = { x: this.velocity.x * 0.6 + (dx / dt) * 0.4, y: this.velocity.y * 0.6 + (dy / dt) * 0.4 };
		const cam = ed.camera;
		ed.setCamera({ zoom: cam.zoom, x: cam.x + dx, y: cam.y + dy });
	}

	private onUp(e: PointerEvent, cancelled = false): void {
		if (!this.pointers.has(e.pointerId)) return;
		this.pointers.delete(e.pointerId);
		if (this.pointers.size === 1) {
			// One finger left after a pinch: carry on panning from where it is.
			this.pinch = null;
			this.velocity = { x: 0, y: 0 };
			return;
		}
		if (this.pointers.size > 0) {
			this.pinch = this.pinchState();
			return;
		}
		this.pinch = null;
		const start = this.start;
		this.start = null;
		if (cancelled || !start) return;
		const p = this.point(e);
		if (!start.moved && e.timeStamp - start.time < TAP_MS) {
			this.tap(p, e.timeStamp);
			return;
		}
		// Coast after a flick, unless the finger rested before lifting.
		if (e.timeStamp - this.lastMove < 60 && Math.hypot(this.velocity.x, this.velocity.y) > 0.2) this.startCoast();
	}

	/** Trackpads and mice on tablets: pinch (ctrl+wheel) zooms, scrolling pans. */
	private onWheel(e: WheelEvent): void {
		e.preventDefault();
		this.stopCoast();
		const ed = this.editor;
		const scale = e.deltaMode === 1 ? 16 : 1;
		const dx = e.deltaX * scale;
		const dy = e.deltaY * scale;
		if (e.ctrlKey || e.metaKey) ed.zoomAt(this.point(e), ed.camera.zoom * Math.exp(-Math.max(-50, Math.min(50, dy)) * 0.01));
		else ed.setCamera({ zoom: ed.camera.zoom, x: ed.camera.x - dx, y: ed.camera.y - dy });
	}

	private startCoast(): void {
		let last = performance.now();
		const step = (now: number) => {
			const dt = Math.min(50, now - last);
			last = now;
			const decay = Math.pow(FRICTION, dt);
			this.velocity = { x: this.velocity.x * decay, y: this.velocity.y * decay };
			if (Math.hypot(this.velocity.x, this.velocity.y) < 0.02) {
				this.coast = 0;
				return;
			}
			const cam = this.editor.camera;
			this.editor.setCamera({ zoom: cam.zoom, x: cam.x + this.velocity.x * dt, y: cam.y + this.velocity.y * dt });
			this.coast = window.requestAnimationFrame(step);
		};
		this.coast = window.requestAnimationFrame(step);
	}

	private tap(screen: Point, time: number): void {
		const prev = this.lastTap;
		if (prev && time - prev.time < DOUBLE_TAP_MS && Math.hypot(screen.x - prev.at.x, screen.y - prev.at.y) < TAP_SLOP * 3) {
			this.lastTap = null;
			this.doubleTap(screen);
			return;
		}
		this.lastTap = { at: screen, time };
		const links = this.linksAt(screen);
		if (links.length > 1 && this.host.chooseLink) this.host.chooseLink(links, screen);
		else if (links.length) this.host.openLink?.(links[0]);
	}

	/** The links of the deepest linked layer under a point, or of a frame label. */
	linksAt(screen: Point): string[] {
		const ed = this.editor;
		const label = ed.labelAt(screen);
		if (label) return linksOf(ed.doc.must(label));
		const path = ed.hitPath(ed.screenToWorld(screen));
		for (let i = path.length - 1; i >= 0; i--) {
			if (path[i].link) return linksOf(path[i]);
		}
		return [];
	}

	/** Zooms to the frame under the point; if it already fills the view, out to everything. */
	private doubleTap(screen: Point): void {
		const ed = this.editor;
		const world = ed.screenToWorld(screen);
		const label = ed.labelAt(screen);
		const top = label ?? ed.hitPath(world)[0]?.id;
		if (!top) {
			ed.zoomToFit();
			return;
		}
		const before = { ...ed.camera };
		ed.zoomToRect(ed.doc.visualBounds(top), 24, 8);
		const after = ed.camera;
		const same = Math.abs(after.zoom / before.zoom - 1) < 0.02 && Math.hypot(after.x - before.x, after.y - before.y) < 4;
		if (same) ed.zoomToFit();
	}
}
