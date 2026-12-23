import type { Doc } from "./document";
import type { DNode } from "./types";

/** The spacing scale gaps are rounded to in a suggestion. */
const SCALE = [0, 4, 8, 12, 16, 24, 32, 48, 64, 96];

const snap = (n: number) => SCALE.reduce((best, s) => (Math.abs(s - n) < Math.abs(best - n) ? s : best), SCALE[0]);

function overlaps(a: DNode, b: DNode): boolean {
	return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/**
 * Whether children sit one after another along an axis without overlapping
 * there, and if so the gap between them (the median, so one stray doesn't
 * decide it).
 */
function flow(kids: DNode[], axis: "x" | "y"): number | null {
	const size = axis === "x" ? "width" : "height";
	const sorted = [...kids].sort((a, b) => a[axis] - b[axis]);
	const gaps: number[] = [];
	for (let i = 1; i < sorted.length; i++) {
		const gap = sorted[i][axis] - (sorted[i - 1][axis] + sorted[i - 1][size]);
		if (gap < -0.5) return null;
		gaps.push(gap);
	}
	gaps.sort((a, b) => a - b);
	return gaps[Math.floor(gaps.length / 2)] ?? 0;
}

/**
 * Frames an edit touched that hold two or more layers placed by hand, side by
 * side or one under another, which auto layout would keep in step. Layers
 * that overlap are left alone: that is usually on purpose (art, a badge on a
 * card). Each hint names the frame and the layout to give it.
 */
export function layoutHints(doc: Doc, touched: string[], limit = 5): string[] {
	const frames = new Set<string>();
	for (const id of touched) {
		const n = doc.get(id);
		if (!n) continue;
		if (n.type === "frame") frames.add(n.id);
		const p = n.parent ? doc.get(n.parent) : null;
		if (p?.type === "frame") frames.add(p.id);
	}
	const hints: string[] = [];
	for (const id of frames) {
		const f = doc.must(id);
		if (f.layout || f.instanceOf || f.sourceId) continue;
		const kids = f.children.map((c) => doc.must(c)).filter((k) => k.visible && !k.absolute);
		if (kids.length < 2) continue;
		if (kids.some((a, i) => kids.slice(i + 1).some((b) => overlaps(a, b)))) continue;
		const v = flow(kids, "y");
		const h = flow(kids, "x");
		// A column if they stack without overlapping vertically; a row if side by side; both (a diagonal) reads as a column.
		const direction = v !== null ? "vertical" : h !== null ? "horizontal" : null;
		if (!direction) continue;
		const gap = snap(Math.max(0, (direction === "vertical" ? v : h) ?? 0));
		const left = Math.min(...kids.map((k) => k.x));
		const top = Math.min(...kids.map((k) => k.y));
		const padding = snap(Math.max(0, Math.min(left, top)));
		hints.push(`"${f.name}" (${f.id}) places ${kids.length} layers by x and y. Give it auto layout so spacing holds as content changes: {"op":"update","id":"${f.id}","props":{"layout":{"direction":"${direction}","gap":${gap},"padding":${padding}}}}. Leave it if the layers are meant to sit freely.`);
		if (hints.length >= limit) break;
	}
	return hints;
}
