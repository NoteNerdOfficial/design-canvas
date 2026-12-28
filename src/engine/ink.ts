import type { Doc } from "./document";
import { Point, Rect, apply, boundsOfPoints, rectCorners } from "./geometry";
import { headReach } from "./line-ends";
import { effectReach } from "./shader";
import { fittedContours, polygonPoints } from "./shapes";
import { isOpenOutline, strokeAlign, strokeJoin, strokeReach } from "./stroke";
import type { DNode, PathPoint } from "./types";

/** A corner sharper than this many times half the stroke is drawn cut flat. */
const MITER_LIMIT = 10;

/** How far shadows, blur and shaders reach outside what they are on. */
function effectsReach(n: DNode): number {
	let reach = 0;
	for (const e of n.effects) {
		if (!e.visible) continue;
		if (e.type === "drop-shadow") reach = Math.max(reach, e.blur + Math.max(0, e.spread ?? 0) + Math.max(Math.abs(e.x), Math.abs(e.y)));
		else if (e.type === "layer-blur") reach = Math.max(reach, e.radius * 2);
		else if (e.type === "shader") reach = Math.max(reach, effectReach(e));
	}
	return reach;
}

/** How far a layer's own strokes and arrowheads reach outside its outline. */
const strokesReach = (n: DNode): number => Math.max(0, headReach(n), ...n.strokes.filter((s) => s.visible).map((s) => strokeReach(n, s)));

/** The points of a pointed shape's sharp corners, which stick out further than the stroke is wide. */
function spikes(n: DNode): Point[] {
	if (n.type !== "polygon" && n.type !== "path") return [];
	const half = Math.max(0, ...n.strokes.filter((s) => s.visible && strokeJoin(n, s) === "miter").map((s) => (strokeAlign(n, s) === "inside" ? 0 : strokeAlign(n, s) === "outside" ? s.width : s.width / 2)));
	if (!half) return [];
	const out: Point[] = [];
	const unit = (x: number, y: number): Point | null => {
		const l = Math.hypot(x, y);
		return l > 1e-6 ? { x: x / l, y: y / l } : null;
	};
	const outlines: PathPoint[][] = n.type === "path" ? fittedContours(n) : [polygonPoints(n)];
	for (const [k, points] of outlines.entries()) points.forEach((p, i) => {
		// An open path has no corner where it starts and stops.
		if (k === 0 && isOpenOutline(n) && (i === 0 || i === points.length - 1)) return;
		const before = points[(i + points.length - 1) % points.length];
		const after = points[(i + 1) % points.length];
		const a = p.in ? unit(p.in.x, p.in.y) : unit(before.x - p.x, before.y - p.y);
		const b = p.out ? unit(p.out.x, p.out.y) : unit(after.x - p.x, after.y - p.y);
		const away = a && b ? unit(-(a.x + b.x), -(a.y + b.y)) : null;
		if (!a || !b || !away) return;
		// Half the angle between the two sides: the sharper it is, the longer the spike.
		const long = 1 / Math.sqrt(Math.max(1e-9, (1 - (a.x * b.x + a.y * b.y)) / 2));
		if (long <= MITER_LIMIT) out.push({ x: p.x + away.x * half * long, y: p.y + away.y * half * long });
	});
	return out;
}

/**
 * World bounds of everything a layer draws: its box and what is inside it,
 * with the strokes, arrowheads, shadows and blur that reach past their edges.
 * What a frame clips off doesn't count.
 */
export function inkBounds(doc: Doc, id: string): Rect {
	const n = doc.must(id);
	const m = doc.worldMatrix(id);
	const grow = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, width: r.width + by * 2, height: r.height + by * 2 });
	const pts = spikes(n).map((p) => apply(m, p));
	const add = (r: Rect) => pts.push(...rectCorners(r));
	add(grow(doc.worldBounds(id), strokesReach(n)));
	if (!(n.type === "frame" && n.clipsContent)) {
		let masked = !!(n.type === "group" && n.booleanOp);
		for (const cid of n.children) {
			const c = doc.must(cid);
			if (!c.visible) continue;
			if (c.isMask) masked = true;
			// A mask cuts what is above it, and a combined shape only borrows outlines: neither shows its strokes.
			add(masked ? doc.visualBounds(cid) : inkBounds(doc, cid));
		}
	}
	// Shadows and blur fall outside all of it.
	return grow(boundsOfPoints(pts), effectsReach(n));
}
