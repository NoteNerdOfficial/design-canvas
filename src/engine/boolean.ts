import polygonClipping, { MultiPolygon, Pair, Polygon, Ring } from "polygon-clipping";
import { Doc } from "./document";
import { Matrix, apply, multiply } from "./geometry";
import { PathSink, shapePath } from "./shapes";
import { BooleanOp, DNode } from "./types";

/** How far a flattened curve may stray from the true one, in layer units. */
const TOLERANCE = 0.08;

function stepsFor(radius: number, sweep: number): number {
	const r = Math.max(radius, 0.01);
	const step = 2 * Math.acos(Math.max(-1, 1 - TOLERANCE / r));
	return Math.max(4, Math.min(720, Math.ceil(Math.abs(sweep) / Math.max(step, 0.001))));
}

/** Records canvas path calls as rings of points, curves flattened, through a transform. */
export class PolygonRecorder implements PathSink {
	readonly rings: Pair[][] = [];
	private cur: Pair[] | null = null;
	private last: Pair = [0, 0];

	constructor(private readonly m: Matrix = [1, 0, 0, 1, 0, 0]) {}

	private push(x: number, y: number): void {
		const p = apply(this.m, { x, y });
		if (!this.cur) {
			this.cur = [];
			this.rings.push(this.cur);
		}
		this.cur.push([p.x, p.y]);
		this.last = [x, y];
	}

	beginPath(): void {
		this.cur = null;
	}
	moveTo(x: number, y: number): void {
		this.cur = null;
		this.push(x, y);
	}
	lineTo(x: number, y: number): void {
		this.push(x, y);
	}
	closePath(): void {
		this.cur = null;
	}
	bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void {
		const [x0, y0] = this.last;
		const len = Math.hypot(c1x - x0, c1y - y0) + Math.hypot(c2x - c1x, c2y - c1y) + Math.hypot(x - c2x, y - c2y);
		const steps = Math.max(4, Math.min(200, Math.ceil(Math.sqrt(len / TOLERANCE))));
		for (let k = 1; k <= steps; k++) {
			const t = k / steps;
			const u = 1 - t;
			const px = u * u * u * x0 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x;
			const py = u * u * u * y0 + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y;
			this.push(px, py);
		}
	}
	ellipse(cx: number, cy: number, rx: number, ry: number, _rotation: number, start: number, end: number, ccw = false): void {
		let sweep = end - start;
		if (!ccw && sweep < 0) sweep += Math.PI * 2;
		if (ccw && sweep > 0) sweep -= Math.PI * 2;
		const steps = stepsFor(Math.max(rx, ry), sweep);
		for (let k = 0; k <= steps; k++) {
			const a = start + (sweep * k) / steps;
			this.push(cx + rx * Math.cos(a), cy + ry * Math.sin(a));
		}
	}
	rect(x: number, y: number, w: number, h: number): void {
		this.moveTo(x, y);
		this.lineTo(x + w, y);
		this.lineTo(x + w, y + h);
		this.lineTo(x, y + h);
		this.closePath();
	}
	roundRect(x: number, y: number, w: number, h: number, radii: number | number[] = 0): void {
		const r = Array.isArray(radii) ? radii : [radii, radii, radii, radii];
		const max = Math.min(w, h) / 2;
		const [tl, tr, br, bl] = [0, 1, 2, 3].map((i) => Math.max(0, Math.min(max, r[i] ?? r[0] ?? 0)));
		this.cur = null;
		/** A quarter turn around the corner's centre, or the corner point when square. */
		const corner = (px: number, py: number, cx: number, cy: number, rad: number, a0: number) => {
			if (rad <= 0) return this.push(px, py);
			const steps = stepsFor(rad, Math.PI / 2);
			for (let k = 0; k <= steps; k++) {
				const a = a0 + ((Math.PI / 2) * k) / steps;
				this.push(cx + rad * Math.cos(a), cy + rad * Math.sin(a));
			}
		};
		corner(x, y, x + tl, y + tl, tl, Math.PI);
		corner(x + w, y, x + w - tr, y + tr, tr, -Math.PI / 2);
		corner(x + w, y + h, x + w - br, y + h - br, br, 0);
		corner(x, y + h, x + bl, y + h - bl, bl, Math.PI / 2);
		this.closePath();
	}
}

function closedRings(rings: Pair[][]): Ring[] {
	return rings.filter((r) => r.length >= 3);
}

/** A layer's filled area as polygons in the space given by m; groups give their children's. */
function areaOf(doc: Doc, n: DNode, m: Matrix): MultiPolygon {
	if (!n.visible) return [];
	if (n.type === "group" || (n.type === "frame" && !n.fills.length)) {
		if (n.booleanOp) return booleanArea(doc, n, m);
		const parts = n.children.map((id) => doc.get(id)).filter((c): c is DNode => !!c).map((c) => areaOf(doc, c, multiply(m, doc.localMatrix(c))));
		return parts.length ? polygonClipping.union([], ...parts) : [];
	}
	if (n.type === "line" || n.type === "text" || n.type === "icon") {
		// No closed outline: a text or icon box counts as its rectangle.
		if (n.type === "line") return [];
		const rec = new PolygonRecorder(m);
		rec.rect(0, 0, n.width, n.height);
		return [closedRings(rec.rings)];
	}
	const rec = new PolygonRecorder(m);
	if (!shapePath(rec, n)) return [];
	const rings = closedRings(rec.rings);
	if (!rings.length) return [];
	// Outlines that only cut where they are drawn the other way: the largest first, each adding to the shape or taking from it.
	if (n.type === "path" && !n.evenOdd && rings.length > 1) {
		const turn = (r: Ring) => r.reduce((s, [x, y], i) => s + x * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * y, 0);
		const sized = rings.map((r) => ({ r, a: turn(r) })).sort((a, b) => Math.abs(b.a) - Math.abs(a.a));
		return sized.slice(1).reduce<MultiPolygon>((area, { r, a }) => (a > 0 === sized[0].a > 0 ? polygonClipping.union(area, [r]) : polygonClipping.difference(area, [r])), [[sized[0].r]]);
	}
	// Each piece of the outline flips inside and outside, as the even-odd rule does: a ring with a hole stays a ring.
	return rings.length === 1 ? [[rings[0]]] : polygonClipping.xor([[rings[0]]], ...rings.slice(1).map((r): Polygon => [r]));
}

/** The combined area of a boolean group's children, in the space given by m (the group's own by default). */
export function booleanArea(doc: Doc, group: DNode, m: Matrix = [1, 0, 0, 1, 0, 0]): MultiPolygon {
	const parts = group.children
		.map((id) => doc.get(id))
		.filter((c): c is DNode => !!c && c.visible)
		.map((c) => areaOf(doc, c, multiply(m, doc.localMatrix(c))))
		.filter((p) => p.length);
	if (!parts.length) return [];
	const [first, ...rest] = parts;
	const op: BooleanOp = group.booleanOp ?? "union";
	try {
		switch (op) {
			case "union":
				return polygonClipping.union(first, ...rest);
			case "subtract":
				return polygonClipping.difference(first, ...rest);
			case "intersect":
				return polygonClipping.intersection(first, ...rest);
			case "exclude":
				return polygonClipping.xor(first, ...rest);
		}
	} catch {
		// Degenerate input (such as a zero-size shape) can trip the clipper: show the plain union instead of nothing.
		return parts.flat();
	}
}

const cache = new Map<string, { key: string; area: MultiPolygon }>();

/** What decides a boolean group's shape: its op and its children's geometry. */
function geometryKey(doc: Doc, group: DNode): string {
	const pick = (n: DNode): unknown => [
		n.type, n.x, n.y, n.width, n.height, n.rotation, n.visible, n.cornerRadius, n.cornerRadii, n.points, n.closed, n.contours, n.evenOdd, n.pointCount, n.innerRadius, n.arcStart, n.arcSweep, n.arcInner, n.booleanOp, n.fills.length,
		n.children.map((id) => {
			const c = doc.get(id);
			return c ? pick(c) : null;
		}),
	];
	return JSON.stringify(pick(group));
}

/** booleanArea, remembered until the group's geometry changes. */
export function cachedBooleanArea(doc: Doc, group: DNode): MultiPolygon {
	const key = geometryKey(doc, group);
	const hit = cache.get(group.id);
	if (hit && hit.key === key) return hit.area;
	const area = booleanArea(doc, group);
	if (cache.size > 500) cache.clear();
	cache.set(group.id, { key, area });
	return area;
}

/** Traces polygons as one path; fill it with the even-odd rule so holes stay open. */
export function traceArea(ctx: { beginPath(): void; moveTo(x: number, y: number): void; lineTo(x: number, y: number): void; closePath(): void }, area: MultiPolygon): void {
	ctx.beginPath();
	for (const poly of area) {
		for (const ring of poly) {
			ring.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
			ctx.closePath();
		}
	}
}

/** The polygons as SVG path data (use fill-rule="evenodd"). */
export function areaPathData(area: MultiPolygon): string {
	const f = (v: number) => String(Math.round(v * 100) / 100);
	return area
		.flatMap((poly) => poly.map((ring) => `M${ring.map(([x, y]) => `${f(x)} ${f(y)}`).join("L")}Z`))
		.join("");
}

/** The box around the polygons, or null when empty. */
export function areaBounds(area: MultiPolygon): { x: number; y: number; width: number; height: number } | null {
	let x0 = Infinity;
	let y0 = Infinity;
	let x1 = -Infinity;
	let y1 = -Infinity;
	for (const poly of area) for (const ring of poly) for (const [x, y] of ring) {
		x0 = Math.min(x0, x);
		y0 = Math.min(y0, y);
		x1 = Math.max(x1, x);
		y1 = Math.max(y1, y);
	}
	return x0 === Infinity ? null : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
