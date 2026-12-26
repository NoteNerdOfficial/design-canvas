import type { Rect } from "./geometry";

export type Axis = "x" | "y";

const start = (r: Rect, a: Axis) => (a === "x" ? r.x : r.y);
const end = (r: Rect, a: Axis) => (a === "x" ? r.x + r.width : r.y + r.height);

/** Indexes of boxes that share a stretch of an axis, in order along it: the columns (x) or rows (y) they stand in. */
function lanes(boxes: Rect[], axis: Axis): number[][] {
	const order = boxes.map((_, i) => i).sort((a, b) => start(boxes[a], axis) - start(boxes[b], axis));
	const out: number[][] = [];
	let edge = -Infinity;
	for (const i of order) {
		// Touching isn't sharing; a hair of rounding doesn't count.
		if (out.length && start(boxes[i], axis) < edge - 0.01) out[out.length - 1].push(i);
		else out.push([i]);
		edge = Math.max(edge, end(boxes[i], axis));
	}
	return out;
}

/** What has space between it along each axis: single boxes in a row or a column, whole columns and rows in a grid. */
export function spacedGroups(boxes: Rect[]): Partial<Record<Axis, number[][]>> {
	if (boxes.length < 2) return {};
	const x = lanes(boxes, "x");
	const y = lanes(boxes, "y");
	if (x.length > 1 && y.length > 1) return { x, y };
	const each = (a: Axis) => boxes.map((_, i) => [i]).sort((p, q) => start(boxes[p[0]], a) - start(boxes[q[0]], a));
	if (x.length > 1) return { x: each("x") };
	if (y.length > 1) return { y: each("y") };
	// All overlap: along whichever way they are spread out more.
	const spread = (a: Axis) => {
		const at = boxes.map((b) => start(b, a) + end(b, a));
		return Math.max(...at) - Math.min(...at);
	};
	return spread("x") >= spread("y") ? { x: each("x") } : { y: each("y") };
}

const span = (boxes: Rect[], group: number[], a: Axis) => ({ from: Math.min(...group.map((i) => start(boxes[i], a))), to: Math.max(...group.map((i) => end(boxes[i], a))) });

/** The space between groups: one number when it is the same everywhere, null when it differs. */
export function gapOf(boxes: Rect[], groups: number[][], axis: Axis): number | null {
	const spans = groups.map((g) => span(boxes, g, axis));
	const gaps = spans.slice(1).map((s, i) => s.from - spans[i].to);
	return gaps.every((g) => Math.abs(g - gaps[0]) < 0.01) ? Math.round(gaps[0] * 100) / 100 : null;
}

/** How far each box moves for groups to be this far apart. The first group stays. */
export function gapMoves(boxes: Rect[], groups: number[][], axis: Axis, gap: number): number[] {
	const out = boxes.map(() => 0);
	let edge = span(boxes, groups[0], axis).to;
	for (const g of groups.slice(1)) {
		const s = span(boxes, g, axis);
		const by = edge + gap - s.from;
		for (const i of g) out[i] = by;
		edge = s.to + by;
	}
	return out;
}
