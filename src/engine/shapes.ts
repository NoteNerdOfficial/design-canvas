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
	if (isArc(n)) return arcPathData(n);
	if (n.type === "polygon") {
		const pts = polygonPoints(n);
		return `M${pts.map((p) => `${f(p.x)} ${f(p.y)}`).join(" L")} Z`;
	}
	if (n.type === "path") {
		let d = "";
		const [main, ...more] = fittedContours(n);
		const sink = {
			moveTo: (x: number, y: number) => (d += `${d ? " " : ""}M${f(x)} ${f(y)}`),
			lineTo: (x: number, y: number) => (d += ` L${f(x)} ${f(y)}`),
			bezierCurveTo: (a: number, b: number, c: number, e: number, x: number, y: number) => (d += ` C${f(a)} ${f(b)} ${f(c)} ${f(e)} ${f(x)} ${f(y)}`),
			closePath: () => (d += " Z"),
		};
		tracePath(
			sink,
			main,
			!!n.closed,
		);
		for (const c of more) tracePath(sink, c, true);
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

/** The box around the drawn path (curves and further outlines included). */
export function pathBox(points: PathPoint[], closed: boolean, contours: PathPoint[][] = []): { x: number; y: number; width: number; height: number } {
	let x0 = Infinity;
	let y0 = Infinity;
	let x1 = -Infinity;
	let y1 = -Infinity;
	for (const pts of [flattenPath(points, closed, 24), ...contours.map((c) => flattenPath(c, true, 24))]) {
		for (const p of pts) {
			x0 = Math.min(x0, p.x);
			y0 = Math.min(y0, p.y);
			x1 = Math.max(x1, p.x);
			y1 = Math.max(y1, p.y);
		}
	}
	return x0 === Infinity ? { x: 0, y: 0, width: 0, height: 0 } : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

type PathShape = Pick<DNode, "points" | "closed" | "contours" | "evenOdd" | "width" | "height">;

/** The outlines of a path as drawn, the main one first: stretched together from their own box to the layer's size. */
export function fittedContours(n: PathShape): PathPoint[][] {
	const points = n.points ?? [];
	const more = n.contours ?? [];
	const b = pathBox(points, !!n.closed, more);
	const sx = b.width > 0.001 ? n.width / b.width : 1;
	const sy = b.height > 0.001 ? n.height / b.height : 1;
	const scale = (v: Pt | undefined) => (v ? { x: v.x * sx, y: v.y * sy } : undefined);
	return [points, ...more].map((list) =>
		list.map((p) => {
			const q: PathPoint = { x: (p.x - b.x) * sx, y: (p.y - b.y) * sy };
			if (p.in) q.in = scale(p.in);
			if (p.out) q.out = scale(p.out);
			return q;
		}),
	);
}

/** A path's main outline as drawn. */
export function fittedPoints(n: PathShape): PathPoint[] {
	return fittedContours(n)[0];
}

/** How many times an outline goes round a point, clockwise counted up. */
function winding(p: Pt, pts: Pt[]): number {
	let w = 0;
	for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
		const a = pts[j];
		const b = pts[i];
		if (a.y > p.y === b.y > p.y) continue;
		if (p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) w += b.y > a.y ? 1 : -1;
	}
	return w;
}

/** Whether a point falls on the filled part of several outlines, holes left out. */
export function insideOutlines(p: Pt, outlines: Pt[][], evenOdd: boolean): boolean {
	if (evenOdd) return outlines.filter((o) => pointInPolygon(p, o)).length % 2 === 1;
	return outlines.reduce((w, o) => w + winding(p, o), 0) !== 0;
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

// --------------------------------------------------------- corners and arcs

/** Corner radii as top-left, top-right, bottom-right, bottom-left, each fitted to the box. */
export function radiiOf(n: Pick<DNode, "cornerRadius" | "cornerRadii" | "width" | "height">): [number, number, number, number] {
	const max = Math.max(0, Math.min(n.width / 2, n.height / 2));
	const r = n.cornerRadii ?? [n.cornerRadius, n.cornerRadius, n.cornerRadius, n.cornerRadius];
	return r.map((v) => Math.max(0, Math.min(v || 0, max))) as [number, number, number, number];
}

/** True when the corners differ, so a single radius can't describe them. */
export function mixedRadii(n: Pick<DNode, "cornerRadius" | "cornerRadii" | "width" | "height">): boolean {
	const r = radiiOf(n);
	return r.some((v) => v !== r[0]);
}

/** SVG path data for a rectangle with its own radius at each corner. */
export function roundRectPath(w: number, h: number, [tl, tr, br, bl]: [number, number, number, number]): string {
	const f = (v: number) => `${Math.round(v * 100) / 100}`;
	return [
		`M${f(tl)} 0`,
		`L${f(w - tr)} 0`,
		tr ? `A${f(tr)} ${f(tr)} 0 0 1 ${f(w)} ${f(tr)}` : "",
		`L${f(w)} ${f(h - br)}`,
		br ? `A${f(br)} ${f(br)} 0 0 1 ${f(w - br)} ${f(h)}` : "",
		`L${f(bl)} ${f(h)}`,
		bl ? `A${f(bl)} ${f(bl)} 0 0 1 0 ${f(h - bl)}` : "",
		`L0 ${f(tl)}`,
		tl ? `A${f(tl)} ${f(tl)} 0 0 1 ${f(tl)} 0` : "",
		"Z",
	]
		.filter(Boolean)
		.join(" ");
}

/** An ellipse that is only part of a ring or a pie slice. */
export function isArc(n: Pick<DNode, "type" | "arcStart" | "arcSweep" | "arcInner">): boolean {
	return n.type === "ellipse" && ((n.arcSweep ?? 360) < 360 || (n.arcInner ?? 0) > 0);
}

interface ArcPathLike {
	moveTo(x: number, y: number): void;
	lineTo(x: number, y: number): void;
	ellipse(x: number, y: number, rx: number, ry: number, rotation: number, start: number, end: number, ccw?: boolean): void;
	closePath(): void;
}

/** Draws an ellipse arc: the outer edge from start through the sweep, then back along the hole (or to the centre). */
export function traceArc(ctx: ArcPathLike, n: Pick<DNode, "width" | "height" | "arcStart" | "arcSweep" | "arcInner">): void {
	const cx = n.width / 2;
	const cy = n.height / 2;
	const rx = Math.max(0, cx);
	const ry = Math.max(0, cy);
	const sweep = Math.max(0, Math.min(360, n.arcSweep ?? 360));
	const inner = Math.max(0, Math.min(0.999, n.arcInner ?? 0));
	const a0 = ((n.arcStart ?? 0) * Math.PI) / 180;
	const a1 = a0 + (sweep * Math.PI) / 180;
	if (sweep >= 360) {
		ctx.moveTo(cx + rx * Math.cos(a0), cy + ry * Math.sin(a0));
		ctx.ellipse(cx, cy, rx, ry, 0, a0, a0 + Math.PI * 2);
		ctx.closePath();
		if (inner > 0) {
			// The hole runs the other way, so it stays empty under the non-zero fill rule.
			ctx.moveTo(cx + rx * inner * Math.cos(a0), cy + ry * inner * Math.sin(a0));
			ctx.ellipse(cx, cy, rx * inner, ry * inner, 0, a0, a0 - Math.PI * 2, true);
			ctx.closePath();
		}
		return;
	}
	ctx.moveTo(cx + rx * Math.cos(a0), cy + ry * Math.sin(a0));
	ctx.ellipse(cx, cy, rx, ry, 0, a0, a1);
	if (inner > 0) {
		ctx.lineTo(cx + rx * inner * Math.cos(a1), cy + ry * inner * Math.sin(a1));
		ctx.ellipse(cx, cy, rx * inner, ry * inner, 0, a1, a0, true);
	} else {
		ctx.lineTo(cx, cy);
	}
	ctx.closePath();
}

/** The same arc as SVG path data. */
export function arcPathData(n: Pick<DNode, "width" | "height" | "arcStart" | "arcSweep" | "arcInner">): string {
	const f = (v: number) => `${Math.round(v * 100) / 100}`;
	let d = "";
	const at = (x: number, y: number) => `${f(x)} ${f(y)}`;
	let cur = { x: 0, y: 0 };
	traceArc(
		{
			moveTo: (x, y) => {
				d += `${d ? " " : ""}M${at(x, y)}`;
				cur = { x, y };
			},
			lineTo: (x, y) => {
				d += ` L${at(x, y)}`;
				cur = { x, y };
			},
			ellipse: (cx, cy, rx, ry, _rot, s, e, ccw) => {
				// SVG arcs can't draw a whole ellipse in one go, so they go in halves.
				const total = ccw ? s - e : e - s;
				const steps = Math.max(1, Math.ceil(Math.abs(total) / Math.PI - 1e-9));
				for (let k = 1; k <= steps; k++) {
					const a = s + ((ccw ? -1 : 1) * total * k) / steps;
					const x = cx + rx * Math.cos(a);
					const y = cy + ry * Math.sin(a);
					const large = Math.abs(total / steps) > Math.PI ? 1 : 0;
					d += ` A${f(rx)} ${f(ry)} 0 ${large} ${ccw ? 0 : 1} ${at(x, y)}`;
					cur = { x, y };
				}
			},
			closePath: () => (d += " Z"),
		},
		n,
	);
	void cur;
	return d;
}

/** Whether a point in the layer's space is on an arc's filled part. */
export function pointInArc(p: Point, n: Pick<DNode, "width" | "height" | "arcStart" | "arcSweep" | "arcInner">): boolean {
	const rx = n.width / 2;
	const ry = n.height / 2;
	if (rx <= 0 || ry <= 0) return false;
	const dx = (p.x - rx) / rx;
	const dy = (p.y - ry) / ry;
	const r = Math.hypot(dx, dy);
	if (r > 1 || r < Math.max(0, n.arcInner ?? 0)) return false;
	const sweep = n.arcSweep ?? 360;
	if (sweep >= 360) return true;
	const angle = (((Math.atan2(dy, dx) * 180) / Math.PI - (n.arcStart ?? 0)) % 360 + 360) % 360;
	return angle <= sweep;
}

/** Canvas-style path methods, so shapes can be traced onto a canvas or recorded as polygons. */
export interface PathSink {
	beginPath(): void;
	moveTo(x: number, y: number): void;
	lineTo(x: number, y: number): void;
	bezierCurveTo(a: number, b: number, c: number, d: number, e: number, f: number): void;
	ellipse(x: number, y: number, rx: number, ry: number, rotation: number, start: number, end: number, ccw?: boolean): void;
	roundRect(x: number, y: number, w: number, h: number, radii?: number | number[]): void;
	rect(x: number, y: number, w: number, h: number): void;
	closePath(): void;
}

/** Traces a layer's own outline as the current path; false when it has none (text, groups, icons). */
export function shapePath(ctx: PathSink, n: DNode): boolean {
	ctx.beginPath();
	switch (n.type) {
		case "ellipse":
			if (isArc(n)) {
				traceArc(ctx, n);
				return true;
			}
			ctx.ellipse(n.width / 2, n.height / 2, Math.max(0, n.width / 2), Math.max(0, n.height / 2), 0, 0, Math.PI * 2);
			return true;
		case "line":
			ctx.moveTo(0, 0);
			ctx.lineTo(n.width, 0);
			for (const end of ["start", "end"] as const) {
				if ((end === "end" ? n.lineEnd : n.lineStart) !== "arrow") continue;
				const [a, tip, b] = arrowHead(n, end);
				ctx.moveTo(a.x, a.y);
				ctx.lineTo(tip.x, tip.y);
				ctx.lineTo(b.x, b.y);
			}
			return true;
		case "path":
			if ((n.points?.length ?? 0) < 2) return false;
			fittedContours(n).forEach((c, i) => tracePath(ctx, c, i > 0 || !!n.closed));
			return true;
		case "polygon": {
			const pts = polygonPoints(n);
			ctx.moveTo(pts[0].x, pts[0].y);
			for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
			ctx.closePath();
			return true;
		}
		case "rect":
		case "frame": {
			if (mixedRadii(n)) {
				ctx.roundRect(0, 0, n.width, n.height, radiiOf(n));
				return true;
			}
			const r = radiiOf(n)[0];
			if (r > 0) ctx.roundRect(0, 0, n.width, n.height, r);
			else ctx.rect(0, 0, n.width, n.height);
			return true;
		}
		default:
			return false;
	}
}
