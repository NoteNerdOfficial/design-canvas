import { Point } from "./geometry";
import { DNode, PathPoint } from "./types";

/** Corners of a polygon or star layer, in its own space, fitted to its box with the first point at the top. */
export function polygonPoints(n: Pick<DNode, "width" | "height" | "pointCount" | "innerRadius">): Point[] {
	const count = Math.max(3, Math.min(60, Math.round(n.pointCount ?? 3)));
	const inner = Math.max(0, Math.min(1, n.innerRadius ?? 0));
	const star = inner > 0;
	const steps = star ? count * 2 : count;
	const rx = n.width / 2;
	const ry = n.height / 2;
	const raw: Point[] = [];
	for (let i = 0; i < steps; i++) {
		const a = -Math.PI / 2 + (i * Math.PI * 2) / steps;
		const r = star && i % 2 === 1 ? inner : 1;
		raw.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
	}
	// Stretch the points to fill the box, so a triangle drawn 100 × 100 is 100 × 100.
	const xs = raw.map((p) => p.x);
	const ys = raw.map((p) => p.y);
	const minX = Math.min(...xs);
	const minY = Math.min(...ys);
	const w = Math.max(...xs) - minX || 1;
	const h = Math.max(...ys) - minY || 1;
	return raw.map((p) => ({ x: ((p.x - minX) / w) * rx * 2, y: ((p.y - minY) / h) * ry * 2 }));
}

/** Whether a point is inside a closed polygon (even-odd rule). */
export function pointInPolygon(p: Point, pts: Point[]): boolean {
	let inside = false;
	for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
		const a = pts[i];
		const b = pts[j];
		if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
	}
	return inside;
}

/**
 * The two strokes of an open arrowhead at a line's end (or start), in the
 * line's own space, where the line runs from (0, 0) to (width, 0).
 */
export function arrowHead(n: Pick<DNode, "width" | "strokes">, end: "start" | "end"): [Point, Point, Point] {
	const sw = n.strokes.find((s) => s.visible)?.width ?? 1;
	const len = Math.min(Math.max(8, sw * 4), Math.max(4, n.width / 2));
	const spread = len * 0.6;
	const tip = end === "end" ? { x: n.width, y: 0 } : { x: 0, y: 0 };
	const back = end === "end" ? n.width - len : len;
	return [{ x: back, y: -spread }, tip, { x: back, y: spread }];
}

/** The SVG path data of a layer drawn as a path: polygons, stars and lines with arrowheads. */
export function pathData(n: DNode): string | null {
	const f = (v: number) => `${Math.round(v * 100) / 100}`;
	if (n.type === "polygon") {
		const pts = polygonPoints(n);
		return `M${pts.map((p) => `${f(p.x)} ${f(p.y)}`).join(" L")} Z`;
	}
	if (n.type === "path") {
		let d = "";
		tracePath(
			{
				moveTo: (x, y) => (d += `M${f(x)} ${f(y)}`),
				lineTo: (x, y) => (d += ` L${f(x)} ${f(y)}`),
				bezierCurveTo: (a, b, c, e, x, y) => (d += ` C${f(a)} ${f(b)} ${f(c)} ${f(e)} ${f(x)} ${f(y)}`),
				closePath: () => (d += " Z"),
			},
			fittedPoints(n),
			!!n.closed,
		);
		return d || null;
	}
	if (n.type === "line") {
		let d = `M0 0 L${f(n.width)} 0`;
		for (const end of ["start", "end"] as const) {
			if ((end === "end" ? n.lineEnd : n.lineStart) !== "arrow") continue;
			const [a, tip, b] = arrowHead(n, end);
			d += ` M${f(a.x)} ${f(a.y)} L${f(tip.x)} ${f(tip.y)} L${f(b.x)} ${f(b.y)}`;
		}
		return d;
	}
	return null;
}

// ------------------------------------------------------------------ paths

type Pt = { x: number; y: number };

const add = (a: Pt, b: Pt | undefined): Pt => (b ? { x: a.x + b.x, y: a.y + b.y } : a);

function cubic(a: Pt, c1: Pt, c2: Pt, b: Pt, t: number): Pt {
	const u = 1 - t;
	return {
		x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
		y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y,
	};
}

/** The path's segments as start, controls and end; straight segments have controls on their ends. */
function segments(points: PathPoint[], closed: boolean): [Pt, Pt, Pt, Pt][] {
	const out: [Pt, Pt, Pt, Pt][] = [];
	const count = closed ? points.length : points.length - 1;
	for (let i = 0; i < count; i++) {
		const a = points[i];
		const b = points[(i + 1) % points.length];
		out.push([a, add(a, a.out), add(b, b.in), b]);
	}
	return out;
}

/** The path as a polyline, with curves split into short straight pieces. */
export function flattenPath(points: PathPoint[], closed: boolean, steps = 16): Pt[] {
	if (!points.length) return [];
	const out: Pt[] = [{ x: points[0].x, y: points[0].y }];
	for (const [a, c1, c2, b] of segments(points, closed)) {
		const curved = c1 !== a || c2 !== b;
		if (!curved) out.push({ x: b.x, y: b.y });
		else for (let k = 1; k <= steps; k++) out.push(cubic(a, c1, c2, b, k / steps));
	}
	return out;
}

/** The box around the drawn path (curves included). */
export function pathBox(points: PathPoint[], closed: boolean): { x: number; y: number; width: number; height: number } {
	const pts = flattenPath(points, closed, 24);
	if (!pts.length) return { x: 0, y: 0, width: 0, height: 0 };
	const xs = pts.map((p) => p.x);
	const ys = pts.map((p) => p.y);
	const x = Math.min(...xs);
	const y = Math.min(...ys);
	return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** A path's points as drawn: stretched from their own box to the layer's size. */
export function fittedPoints(n: Pick<DNode, "points" | "closed" | "width" | "height">): PathPoint[] {
	const points = n.points ?? [];
	const b = pathBox(points, !!n.closed);
	const sx = b.width > 0.001 ? n.width / b.width : 1;
	const sy = b.height > 0.001 ? n.height / b.height : 1;
	const scale = (v: Pt | undefined) => (v ? { x: v.x * sx, y: v.y * sy } : undefined);
	return points.map((p) => {
		const q: PathPoint = { x: (p.x - b.x) * sx, y: (p.y - b.y) * sy };
		if (p.in) q.in = scale(p.in);
		if (p.out) q.out = scale(p.out);
		return q;
	});
}

/** Draws a path onto anything with canvas-style path methods. */
export function tracePath(ctx: { moveTo(x: number, y: number): void; lineTo(x: number, y: number): void; bezierCurveTo(a: number, b: number, c: number, d: number, e: number, f: number): void; closePath(): void }, points: PathPoint[], closed: boolean): void {
	if (!points.length) return;
	ctx.moveTo(points[0].x, points[0].y);
	for (const [a, c1, c2, b] of segments(points, closed)) {
		if (c1 === a && c2 === b) ctx.lineTo(b.x, b.y);
		else ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, b.x, b.y);
	}
	if (closed) ctx.closePath();
}

/** Distance from a point to a polyline. */
export function distanceToPolyline(p: Pt, pts: Pt[]): number {
	let best = Infinity;
	for (let i = 0; i < pts.length - 1; i++) {
		const a = pts[i];
		const b = pts[i + 1];
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const len = dx * dx + dy * dy;
		const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
		best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
	}
	return pts.length === 1 ? Math.hypot(p.x - pts[0].x, p.y - pts[0].y) : best;
}
