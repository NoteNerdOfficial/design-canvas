import type { Point, Rect } from "./geometry";
import type { JoinBend, JoinSide, PathPoint } from "./types";

/** Where a connector runs between two boxes: the sides it reads best by, and its corners. */

export const SIDES: JoinSide[] = ["top", "right", "bottom", "left"];
export const NORMAL: Record<JoinSide, Point> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } };
export const OPPOSITE: Record<JoinSide, JoinSide> = { top: "bottom", right: "left", bottom: "top", left: "right" };

/** How far a connector runs straight out of a side before it turns. */
export const STUB = 24;
const CORNER = 10;

export function sidePoint(r: Rect, side: JoinSide): Point {
	const n = NORMAL[side];
	return { x: r.x + (r.width * (n.x + 1)) / 2, y: r.y + (r.height * (n.y + 1)) / 2 };
}

/** The side of a box nearest a point outside it. */
export function sideFacing(r: Rect, p: Point): JoinSide {
	const dx = (p.x - (r.x + r.width / 2)) / Math.max(1, r.width);
	const dy = (p.y - (r.y + r.height / 2)) / Math.max(1, r.height);
	return Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top";
}

/** The corners of an elbow connector, ends included. bend is where an older design had its middle run. */
export function elbow(a: Rect, fromSide: JoinSide, b: Rect, toSide: JoinSide, bend?: JoinBend): Point[] {
	const s = sidePoint(a, fromSide);
	const e = sidePoint(b, toSide);
	const n = NORMAL[fromSide];
	const m = NORMAL[toSide];
	const across = n.x !== 0;
	// Written for ends that leave level: the others are the same, turned.
	if (across === (m.x !== 0)) {
		const flip = (p: Point): Point => (across ? p : { x: p.y, y: p.x });
		const box = (r: Rect): Rect => (across ? r : { x: r.y, y: r.x, width: r.height, height: r.width });
		const turned = bend && { ...bend, axis: across ? bend.axis : bend.axis === "x" ? ("y" as const) : ("x" as const) };
		return tidy([s, ...levelElbow(box(a), flip(s), flip(n).x, box(b), flip(e), flip(m).x, turned).map(flip), e]);
	}
	// One turn when both ends can simply run on to meet; otherwise round by their stubs.
	const p = { x: s.x + n.x * STUB, y: s.y + n.y * STUB };
	const q = { x: e.x + m.x * STUB, y: e.y + m.y * STUB };
	const corner = across ? { x: e.x, y: s.y } : { x: s.x, y: e.y };
	const out = (corner.x - s.x) * n.x + (corner.y - s.y) * n.y;
	const back = (corner.x - e.x) * m.x + (corner.y - e.y) * m.y;
	const mid = out >= 0 && back >= 0 ? [corner] : [p, across ? { x: p.x, y: q.y } : { x: q.x, y: p.y }, q];
	return tidy([s, ...mid, e]);
}

/** The corners between two ends that leave and arrive level, going n and m along x. */
function levelElbow(a: Rect, s: Point, n: number, b: Rect, e: Point, m: number, bend?: JoinBend): Point[] {
	// Close together, the straight part shortens so the line doesn't double back.
	const room = n === -m ? ((e.x - s.x) * n) / 2 : STUB;
	const stub = room > 0 ? Math.min(STUB, room) : STUB;
	const p = { x: s.x + n * stub, y: s.y };
	const q = { x: e.x + m * stub, y: e.y };
	const pulled = (axis: "x" | "y", auto: number, least = -Infinity, most = Infinity) => Math.min(most, Math.max(least, auto + (bend?.axis === axis ? bend.by : 0)));
	const upright = (auto: number, least: number, most: number) => {
		const x = pulled("x", auto, least, most);
		return [{ x, y: s.y }, { x, y: e.y }];
	};
	const level = (auto: number) => {
		const y = pulled("y", auto);
		return [p, { x: p.x, y }, { x: q.x, y }, q];
	};
	if (n === m) {
		const x = n > 0 ? Math.max(p.x, q.x) : Math.min(p.x, q.x);
		return upright(x, n > 0 ? x : -Infinity, n > 0 ? Infinity : x);
	}
	if ((q.x - p.x) * n >= 0) {
		if (bend?.axis === "y" && (q.x - p.x) * n > 1) return level((s.y + e.y) / 2);
		return upright((p.x + q.x) / 2, Math.min(p.x, q.x), Math.max(p.x, q.x));
	}
	// Facing away from each other: round between them, or below both when they overlap.
	const gap = s.y <= e.y ? b.y - (a.y + a.height) : a.y - (b.y + b.height);
	return level(gap > 8 ? (s.y <= e.y ? a.y + a.height + gap / 2 : b.y + b.height + gap / 2) : Math.max(a.y + a.height, b.y + b.height) + STUB);
}

/** Without repeated points or ones in the middle of a straight run. */
export function tidy(pts: Point[]): Point[] {
	const out: Point[] = [];
	for (const p of pts) {
		const last = out[out.length - 1];
		if (last && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.y - p.y) < 0.01) continue;
		const before = out[out.length - 2];
		if (last && before && ((Math.abs(before.x - last.x) < 0.01 && Math.abs(last.x - p.x) < 0.01) || (Math.abs(before.y - last.y) < 0.01 && Math.abs(last.y - p.y) < 0.01)) && (last.x - before.x) * (p.x - last.x) + (last.y - before.y) * (p.y - last.y) >= 0) out.pop();
		out.push(p);
	}
	return out;
}

export const lengthOf = (pts: Point[]) => pts.reduce((sum, p, i) => (i ? sum + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : 0), 0);

/** Whether a straight, upright or level run passes through a box, its edges left out. */
export function crosses(a: Point, b: Point, r: Rect): boolean {
	const e = 1;
	return Math.max(a.x, b.x) > r.x + e && Math.min(a.x, b.x) < r.x + r.width - e && Math.max(a.y, b.y) > r.y + e && Math.min(a.y, b.y) < r.y + r.height - e;
}

/** The sides a connector reads best between: towards each other, clear of what lies between, and short. */
export function bestSides(a: Rect, b: Rect, obstacles: Rect[] = [], from?: JoinSide, to?: JoinSide): { from: JoinSide; to: JoinSide } {
	const dx = b.x + b.width / 2 - (a.x + a.width / 2);
	const dy = b.y + b.height / 2 - (a.y + a.height / 2);
	const gapX = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
	const gapY = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height));
	// Side by side reads across; one above the other reads down.
	const first: JoinSide = gapX >= gapY ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top";
	let best = { from: from ?? first, to: to ?? OPPOSITE[from ?? first] };
	let least = Infinity;
	for (const f of from ? [from] : SIDES) {
		for (const t of to ? [to] : SIDES) {
			const pts = elbow(a, f, b, t);
			let cost = lengthOf(pts) + (pts.length - 2) * 30 + (f === first ? 0 : 60) + (t === OPPOSITE[first] ? 0 : 60);
			// Through its own ends is worst: the line would run over their words.
			for (let i = 1; i < pts.length; i++) {
				for (const r of [a, b]) if (crosses(pts[i - 1], pts[i], r)) cost += 4000;
				for (const r of obstacles) if (crosses(pts[i - 1], pts[i], r)) cost += 1200;
			}
			if (cost < least) {
				least = cost;
				best = { from: f, to: t };
			}
		}
	}
	return best;
}

/** Corners as path points, rounded where there is room. */
export function rounded(pts: Point[], radius = CORNER): PathPoint[] {
	const out: PathPoint[] = [];
	// The handle length that draws a quarter circle.
	const K = 0.5523;
	pts.forEach((p, i) => {
		const a = pts[i - 1];
		const b = pts[i + 1];
		if (!a || !b) return void out.push({ x: p.x, y: p.y });
		const la = Math.hypot(p.x - a.x, p.y - a.y);
		const lb = Math.hypot(b.x - p.x, b.y - p.y);
		const r = Math.min(radius, la / 2, lb / 2);
		if (r < 1) return void out.push({ x: p.x, y: p.y });
		const ua = { x: (p.x - a.x) / la, y: (p.y - a.y) / la };
		const ub = { x: (b.x - p.x) / lb, y: (b.y - p.y) / lb };
		out.push({ x: p.x - ua.x * r, y: p.y - ua.y * r, out: { x: ua.x * r * K, y: ua.y * r * K } }, { x: p.x + ub.x * r, y: p.y + ub.y * r, in: { x: -ub.x * r * K, y: -ub.y * r * K } });
	});
	return out;
}
