import type { Editor } from "./editor";
import { apply, invert, type Matrix, type Point } from "./geometry";
import { colorAt, gradientPoints, placeGradient, sortedStops, type GradientPoints } from "./paint";
import type { DNode, GradientKind, GradientPaint } from "./types";

/** A gradient fill being edited: which layer and fill, and the colour stop picked. */
export interface GradientEdit {
	id: string;
	index: number;
	stop: number;
	/** Tells the fill editor that another stop was picked on the canvas. */
	onStop?: (stop: number) => void;
}

/** How far a stop's swatch sits from the line, and how near a press must be, in screen pixels. */
const SWATCH_GAP = 20;
const REACH = 9;
/** Closer than this to a corner, an edge or the middle, a point goes there. */
const SNAP = 6;

/** What is drawn on the canvas for the gradient being edited, in screen space. */
export interface GradientMarks {
	kind: GradientKind;
	start: Point;
	end: Point;
	side: Point;
	/** Radial and angular: the ellipse where the gradient ends. */
	ring: Point[];
	/** Each stop: its place on the line or ring, and where its swatch is. */
	stops: { on: Point; at: Point; color: string; picked: boolean }[];
}

interface Target {
	n: DNode;
	g: GradientPaint;
	points: GradientPoints;
	world: Matrix;
}

/** The gradient being edited, while its layer is selected and can be changed. */
function targetOf(ed: Editor): Target | null {
	const edit = ed.gradientEdit;
	if (!edit || !ed.canEdit || ed.selection.length !== 1 || ed.selection[0] !== edit.id) return null;
	const n = ed.doc.get(edit.id);
	const g = n?.fills[edit.index];
	if (!n || n.locked || !g || g.type !== "gradient" || !g.visible) return null;
	return { n, g, points: gradientPoints(g, n.width, n.height), world: ed.doc.worldMatrix(n.id) };
}

/** A point of the gradient's own space, where end is (1, 0) and side is (0, 1), in the layer's units. */
function inside({ start, end, side }: GradientPoints, x: number, y: number): Point {
	return { x: start.x + (end.x - start.x) * x + (side.x - start.x) * y, y: start.y + (end.y - start.y) * x + (side.y - start.y) * y };
}

/** Where along the gradient a point of the layer is, 0 to 1. */
function offsetAt(kind: GradientKind, p: GradientPoints, q: Point): number {
	const u = { x: p.end.x - p.start.x, y: p.end.y - p.start.y };
	const d = { x: q.x - p.start.x, y: q.y - p.start.y };
	let t: number;
	if (kind === "angular") {
		const local = apply(invert([u.x, u.y, p.side.x - p.start.x, p.side.y - p.start.y, p.start.x, p.start.y]), q);
		t = (Math.atan2(local.y, local.x) / (Math.PI * 2) + 1) % 1;
	} else t = (d.x * u.x + d.y * u.y) / (u.x * u.x + u.y * u.y);
	return Math.round(Math.max(0, Math.min(1, t)) * 1000) / 1000;
}

export function gradientMarks(ed: Editor): GradientMarks | null {
	const t = targetOf(ed);
	if (!t) return null;
	const { g, points } = t;
	const screen = (p: Point) => ed.worldToScreen(apply(t.world, p));
	const around = (o: number) => screen(inside(points, Math.cos(o * Math.PI * 2), Math.sin(o * Math.PI * 2)));
	const start = screen(points.start);
	const end = screen(points.end);
	const away = (from: Point, to: Point): Point => {
		const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
		return { x: (to.x - from.x) / len, y: (to.y - from.y) / len };
	};
	const line = away(start, end);
	const stops = g.stops.map((s, i) => {
		const on = g.kind === "angular" ? around(s.offset) : screen(inside(points, s.offset, 0));
		// Beside the line, or outside the ring.
		const out = g.kind === "angular" ? away(start, on) : { x: line.y, y: -line.x };
		return { on, at: { x: on.x + out.x * SWATCH_GAP, y: on.y + out.y * SWATCH_GAP }, color: s.color, picked: i === ed.gradientEdit?.stop };
	});
	const ring = g.kind === "linear" ? [] : Array.from({ length: 65 }, (_, i) => around(i / 64));
	return { kind: g.kind, start, end, side: screen(points.side), ring, stops };
}

type Hit = { kind: "stop"; index: number } | { kind: "start" | "end" | "side" | "line" };

/** What of the gradient is under a point of the screen. */
export function gradientHit(ed: Editor, p: Point): Hit | null {
	const m = gradientMarks(ed);
	if (!m) return null;
	const near = (q: Point, r = REACH) => Math.hypot(p.x - q.x, p.y - q.y) <= r;
	// The picked stop is on top; the rest as they are drawn, last first.
	const order = m.stops.map((s, index) => ({ s, index })).sort((a, b) => Number(b.s.picked) - Number(a.s.picked) || b.index - a.index);
	const stop = order.find(({ s }) => Math.max(Math.abs(p.x - s.at.x), Math.abs(p.y - s.at.y)) <= REACH);
	if (stop) return { kind: "stop", index: stop.index };
	if (near(m.end)) return { kind: "end" };
	if (m.kind !== "linear" && near(m.side)) return { kind: "side" };
	if (near(m.start)) return { kind: "start" };
	const path = m.kind === "angular" ? m.ring : [m.start, m.end];
	for (let i = 1; i < path.length; i++) {
		const [a, b] = [path[i - 1], path[i]];
		const len2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1;
		const k = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / len2));
		if (near({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }, 4)) return { kind: "line" };
	}
	return null;
}

/**
 * Edits a gradient on the canvas while its fill editor is open: drag its ends
 * to move, turn and stretch it, its side to make it wider or narrower, and its
 * stops along the line. A press on the line adds a stop there.
 */
export class GradientController {
	private drag: { id: string; index: number; what: "start" | "end" | "side" | "stop"; stop: number; from: GradientPoints } | null = null;
	/** Whether the stop was picked on the canvas, so Delete is meant for it. */
	private picked: string | null = null;

	constructor(private readonly editor: Editor) {}

	cursor(screen: Point): string | null {
		if (this.drag) return "grabbing";
		const hit = gradientHit(this.editor, screen);
		return hit ? (hit.kind === "line" ? "copy" : "grab") : null;
	}

	down(screen: Point): boolean {
		const ed = this.editor;
		const hit = gradientHit(ed, screen);
		const t = targetOf(ed);
		const edit = ed.gradientEdit;
		this.picked = null;
		if (!hit || !t || !edit) return false;
		ed.begin("Gradient");
		let stop = edit.stop;
		if (hit.kind === "line") {
			const at = offsetAt(t.g.kind, t.points, apply(invert(t.world), ed.screenToWorld(screen)));
			const stops = sortedStops([...t.g.stops, { offset: at, ...colorAt(t.g.stops, at) }]);
			stop = stops.findIndex((s) => s.offset === at);
			this.pick(stop);
			this.change(edit.id, edit.index, (g) => (g.stops = stops));
		} else if (hit.kind === "stop") {
			stop = hit.index;
			this.pick(stop);
		}
		if (hit.kind === "line" || hit.kind === "stop") this.picked = `${edit.id}/${edit.index}`;
		this.drag = { id: edit.id, index: edit.index, what: hit.kind === "line" ? "stop" : hit.kind, stop, from: t.points };
		return true;
	}

	move(world: Point, keys: { shift: boolean; free: boolean }): boolean {
		const d = this.drag;
		const n = d && this.editor.doc.get(d.id);
		if (!d || !n) return false;
		const local = apply(invert(this.editor.doc.worldMatrix(d.id)), world);
		this.change(d.id, d.index, (g) => {
			if (d.what === "stop") {
				const s = g.stops[d.stop];
				if (!s) return;
				let t = offsetAt(g.kind, d.from, local);
				// Going round past the start stops there, not on the far side.
				if (g.kind === "angular" && Math.abs(t - s.offset) > 0.5) t = s.offset > 0.5 ? 1 : 0;
				s.offset = t;
				return;
			}
			placeGradient(g, this.moved(d.what, g.kind, d.from, this.steer(d.what, g.kind, d.from, local, n, keys)), n.width, n.height);
		});
		return true;
	}

	/** Where the point being dragged goes: snapped to the box, or kept to steps of 45° with Shift. */
	private steer(what: "start" | "end" | "side", kind: GradientKind, from: GradientPoints, p: Point, n: DNode, keys: { shift: boolean; free: boolean }): Point {
		if (what === "side") return p;
		if (keys.shift && (what === "end" || kind === "linear")) {
			const o = what === "end" ? from.start : from.end;
			const step = Math.PI / 4;
			const a = Math.round(Math.atan2(p.y - o.y, p.x - o.x) / step) * step;
			const len = (p.x - o.x) * Math.cos(a) + (p.y - o.y) * Math.sin(a);
			return { x: o.x + Math.cos(a) * len, y: o.y + Math.sin(a) * len };
		}
		if (keys.free) return p;
		const reach = SNAP / this.editor.camera.zoom;
		const near = (v: number, size: number) => [0, size / 2, size].find((t) => Math.abs(v - t) <= reach) ?? v;
		return { x: near(p.x, n.width), y: near(p.y, n.height) };
	}

	private moved(what: "start" | "end" | "side", kind: GradientKind, from: GradientPoints, p: Point): GradientPoints {
		const { start, end, side } = from;
		if (kind === "linear") return what === "start" ? { ...from, start: p } : { ...from, end: p };
		if (what === "start") {
			// The centre takes the whole gradient with it.
			const by = (q: Point): Point => ({ x: q.x + p.x - start.x, y: q.y + p.y - start.y });
			return { start: p, end: by(end), side: by(side) };
		}
		const length = (q: Point) => Math.hypot(q.x - start.x, q.y - start.y);
		if (what === "end") {
			// The other way across turns and grows along, so the ellipse keeps its shape.
			const k = length(side) / Math.max(0.01, length(end));
			return { start, end: p, side: { x: start.x - (p.y - start.y) * k, y: start.y + (p.x - start.x) * k } };
		}
		const dir = { x: (side.x - start.x) / length(side), y: (side.y - start.y) / length(side) };
		const len = Math.max(1, (p.x - start.x) * dir.x + (p.y - start.y) * dir.y);
		return { start, end, side: { x: start.x + dir.x * len, y: start.y + dir.y * len } };
	}

	up(): boolean {
		const d = this.drag;
		if (!d) return false;
		this.drag = null;
		if (d.what === "stop") {
			const g = this.editor.doc.get(d.id)?.fills[d.index];
			const moved = g?.type === "gradient" ? g.stops[d.stop] : undefined;
			if (g?.type === "gradient" && moved) {
				// Stops are kept in order; the picked one is followed to its new place.
				const order = sortedStops(g.stops);
				const now = order.indexOf(moved);
				if (now !== d.stop) this.change(d.id, d.index, (x) => (x.stops = sortedStops(x.stops)));
				this.pick(now);
			}
		}
		this.editor.commit();
		return true;
	}

	/** Puts the gradient back as it was when the drag began. */
	cancel(): boolean {
		if (!this.drag) return false;
		this.drag = null;
		this.editor.cancel();
		return true;
	}

	/** Takes away the stop picked on the canvas. A gradient keeps at least two. */
	removeStop(): void {
		const edit = this.editor.gradientEdit;
		const t = targetOf(this.editor);
		if (!edit || !t || this.picked !== `${edit.id}/${edit.index}` || t.g.stops.length <= 2) return;
		const gone = edit.stop;
		this.pick(Math.max(0, gone - 1));
		this.editor.updateNodes([edit.id], (n) => {
			const g = n.fills[edit.index];
			if (g?.type === "gradient") g.stops.splice(gone, 1);
		}, undefined, "Remove stop");
	}

	private pick(stop: number): void {
		const edit = this.editor.gradientEdit;
		if (!edit) return;
		edit.stop = stop;
		edit.onStop?.(stop);
		this.editor.emit("overlay");
	}

	private change(id: string, index: number, fn: (g: GradientPaint) => void): void {
		this.editor.transact("Gradient", (tx) =>
			tx.mutate(id, (n) => {
				const g = n.fills[index];
				if (g?.type === "gradient") fn(g);
			}),
		);
	}
}
