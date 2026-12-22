import { Point } from "./geometry";
import { polygonPoints, radiiOf } from "./shapes";
import { DNode, PathPoint } from "./types";

/** Point editing on paths: shapes turned into points, points added, segments cut. */

/** Handle length for a quarter circle drawn with one cubic curve. */
const K = 0.5522847498;

export interface PathShape {
	points: PathPoint[];
	closed: boolean;
}

/** The kinds of layer that can become an editable path. */
export function canEditAsPath(n: Pick<DNode, "type" | "arcSweep" | "arcInner" | "sourceId" | "locked">): boolean {
	if (n.locked || n.sourceId) return false;
	if (n.type === "ellipse") return !((n.arcSweep ?? 360) < 360 || (n.arcInner ?? 0) > 0);
	return n.type === "rect" || n.type === "polygon" || n.type === "line";
}

/** A shape's outline as path points in its own box, ready to edit. */
export function shapeToPoints(n: DNode): PathShape | null {
	const w = n.width;
	const h = n.height;
	switch (n.type) {
		case "rect": {
			const [tl, tr, br, bl] = radiiOf(n);
			if (!tl && !tr && !br && !bl) return { closed: true, points: [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }] };
			// Each rounded corner is two points joined by a quarter curve.
			const pts: PathPoint[] = [];
			const corner = (r: number, a: Point, b: Point, ha: Point, hb: Point) => {
				if (!r) {
					pts.push({ x: a.x, y: a.y });
					return;
				}
				pts.push({ x: a.x, y: a.y, out: { x: ha.x * r * K, y: ha.y * r * K } });
				pts.push({ x: b.x, y: b.y, in: { x: hb.x * r * K, y: hb.y * r * K } });
			};
			corner(tl, { x: 0, y: tl }, { x: tl, y: 0 }, { x: 0, y: -1 }, { x: -1, y: 0 });
			corner(tr, { x: w - tr, y: 0 }, { x: w, y: tr }, { x: 1, y: 0 }, { x: 0, y: -1 });
			corner(br, { x: w, y: h - br }, { x: w - br, y: h }, { x: 0, y: 1 }, { x: 1, y: 0 });
			corner(bl, { x: bl, y: h }, { x: 0, y: h - bl }, { x: -1, y: 0 }, { x: 0, y: 1 });
			return { closed: true, points: pts };
		}
		case "ellipse": {
			const rx = w / 2;
			const ry = h / 2;
			return {
				closed: true,
				points: [
					{ x: w, y: ry, in: { x: 0, y: -ry * K }, out: { x: 0, y: ry * K } },
					{ x: rx, y: h, in: { x: rx * K, y: 0 }, out: { x: -rx * K, y: 0 } },
					{ x: 0, y: ry, in: { x: 0, y: ry * K }, out: { x: 0, y: -ry * K } },
					{ x: rx, y: 0, in: { x: -rx * K, y: 0 }, out: { x: rx * K, y: 0 } },
				],
			};
		}
		case "polygon":
			return { closed: true, points: polygonPoints(n).map((p) => ({ x: p.x, y: p.y })) };
		case "line":
			return { closed: false, points: [{ x: 0, y: 0 }, { x: w, y: 0 }] };
		default:
			return null;
	}
}

const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const add = (a: Point, v?: Point): Point => (v ? { x: a.x + v.x, y: a.y + v.y } : a);
const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const copy = (p: PathPoint): PathPoint => {
	const q: PathPoint = { x: p.x, y: p.y };
	if (p.in) q.in = { ...p.in };
	if (p.out) q.out = { ...p.out };
	return q;
};

function segmentCount(points: PathPoint[], closed: boolean): number {
	return closed ? points.length : Math.max(0, points.length - 1);
}

function cubicAt(a: Point, c1: Point, c2: Point, b: Point, t: number): Point {
	const u = 1 - t;
	return {
		x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
		y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y,
	};
}

/** The segment nearest a point: its index (from point index to the next), where along it, and how far away. */
export function nearestSegment(points: PathPoint[], closed: boolean, p: Point): { index: number; t: number; distance: number } | null {
	let best: { index: number; t: number; distance: number } | null = null;
	const n = points.length;
	for (let i = 0; i < segmentCount(points, closed); i++) {
		const a = points[i];
		const b = points[(i + 1) % n];
		const c1 = add(a, a.out);
		const c2 = add(b, b.in);
		const steps = 48;
		for (let k = 0; k <= steps; k++) {
			const t = k / steps;
			const q = cubicAt(a, c1, c2, b, t);
			const d = Math.hypot(q.x - p.x, q.y - p.y);
			if (!best || d < best.distance) best = { index: i, t, distance: d };
		}
	}
	return best;
}

/** Adds a point on segment index at t without changing the curve's shape. Returns the new points and the new point's index. */
export function insertPoint(points: PathPoint[], closed: boolean, index: number, t: number): { points: PathPoint[]; index: number } {
	const n = points.length;
	const out = points.map(copy);
	const a = out[index];
	const b = out[(index + 1) % n];
	const c1 = add(a, a.out);
	const c2 = add(b, b.in);
	const curved = !!(a.out || b.in);
	let mid: PathPoint;
	if (!curved) {
		const m = lerp(a, b, t);
		mid = { x: m.x, y: m.y };
	} else {
		// De Casteljau: the two halves keep exactly the old curve.
		const p01 = lerp(a, c1, t);
		const p12 = lerp(c1, c2, t);
		const p23 = lerp(c2, b, t);
		const p012 = lerp(p01, p12, t);
		const p123 = lerp(p12, p23, t);
		const m = lerp(p012, p123, t);
		mid = { x: m.x, y: m.y, in: sub(p012, m), out: sub(p123, m) };
		if (a.out) a.out = sub(p01, a);
		if (b.in) b.in = sub(p23, b);
	}
	out.splice(index + 1, 0, mid);
	void closed;
	return { points: out, index: index + 1 };
}

/** Switches a point between a corner and a smooth curve. */
export function toggleBend(points: PathPoint[], closed: boolean, index: number): PathPoint[] {
	const out = points.map(copy);
	const p = out[index];
	if (p.in || p.out) {
		delete p.in;
		delete p.out;
		return out;
	}
	const n = out.length;
	const prev = out[closed ? (index - 1 + n) % n : Math.max(0, index - 1)];
	const next = out[closed ? (index + 1) % n : Math.min(n - 1, index + 1)];
	const v = { x: (next.x - prev.x) / 6, y: (next.y - prev.y) / 6 };
	if (!v.x && !v.y) return out;
	p.out = v;
	p.in = { x: -v.x, y: -v.y };
	return out;
}

/**
 * Cuts the path at a point: a closed path opens there; an open path splits
 * in two there (the end points are left as they are).
 */
export function cutAtPoint(points: PathPoint[], closed: boolean, index: number): PathShape[] {
	const n = points.length;
	if (closed) {
		const ring = [...points.slice(index), ...points.slice(0, index)].map(copy);
		const end = copy(points[index]);
		// The point is now both ends: the first keeps its way out, the last its way in.
		delete ring[0].in;
		delete end.out;
		return [{ points: [...ring, end], closed: false }];
	}
	if (index <= 0 || index >= n - 1) return [{ points: points.map(copy), closed: false }];
	const first = points.slice(0, index + 1).map(copy);
	const second = points.slice(index).map(copy);
	delete first[first.length - 1].out;
	delete second[0].in;
	return [
		{ points: first, closed: false },
		{ points: second, closed: false },
	];
}

/** Removes one segment: a closed path opens there; an open path splits in two. */
export function cutSegment(points: PathPoint[], closed: boolean, index: number): PathShape[] {
	const n = points.length;
	if (closed) {
		const start = (index + 1) % n;
		const ring = [...points.slice(start), ...points.slice(0, start)].map(copy);
		delete ring[0].in;
		delete ring[ring.length - 1].out;
		return [{ points: ring, closed: false }];
	}
	const first = points.slice(0, index + 1).map(copy);
	const second = points.slice(index + 1).map(copy);
	delete first[first.length - 1].out;
	delete second[0].in;
	return [first, second].filter((p) => p.length >= 2).map((p) => ({ points: p, closed: false }));
}
