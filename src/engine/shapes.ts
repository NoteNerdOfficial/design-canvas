import { Point } from "./geometry";
import { DNode } from "./types";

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
