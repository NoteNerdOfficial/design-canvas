import { PolygonRecorder } from "./boolean";
import { isArc, radiiOf, shapePath } from "./shapes";
import { isOpenOutline, strokeAlign } from "./stroke";
import type { DNode, Stroke } from "./types";

/**
 * Strokes drawn as if by hand: the outline wanders by up to the stroke's
 * wobble and runs a little past where it began. It wanders by the layer's id,
 * so a layer always looks the same and two alike never do.
 */

/** Outlines already worked out, since the canvas asks again on every frame. */
const drawn = new Map<string, string>();
const KEEP = 4000;

/** Three numbers for a layer to start its waves from. */
function seeds(id: string): number[] {
	let h = 2166136261;
	for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
	return [0, 1, 2, 3, 4, 5].map((k) => ((Math.imul(h ^ (k * 7919), 2654435761) >>> 0) / 4294967296) * Math.PI * 2);
}

/** Points the same distance apart along a line, corners included as near as they fall. */
function spaced(ring: [number, number][], step: number): { points: [number, number][]; length: number } {
	const points: [number, number][] = [ring[0]];
	let length = 0;
	let next = step;
	for (let i = 1; i < ring.length; i++) {
		const [ax, ay] = ring[i - 1];
		const [bx, by] = ring[i];
		const d = Math.hypot(bx - ax, by - ay);
		while (d && next <= length + d) {
			const t = (next - length) / d;
			points.push([ax + (bx - ax) * t, ay + (by - ay) * t]);
			next += step;
		}
		length += d;
	}
	return { points, length };
}

const r2 = (v: number) => `${Math.round(v * 100) / 100}`;

function draw(n: DNode, s: Stroke, wobble: number): string | null {
	const align = strokeAlign(n, s);
	const plain = n.type === "frame" || n.type === "rect" || (n.type === "ellipse" && !isArc(n));
	// Along the middle of the stroke, a touch further out so what is filled doesn't show past it.
	const inset = plain ? Math.min((align === "inside" ? s.width / 2 : align === "outside" ? -s.width / 2 : 0) - wobble / 2, Math.min(n.width, n.height) / 2) : 0;
	const path = new PolygonRecorder([1, 0, 0, 1, inset, inset]);
	const size = { width: n.width - inset * 2, height: n.height - inset * 2 };
	const traced = plain ? { ...n, ...size, cornerRadii: radiiOf(n).map((r) => (r ? Math.max(0, r - inset) : 0)) as DNode["cornerRadii"] } : n;
	if (!shapePath(path, traced)) return null;
	const open = isOpenOutline(n);
	const waves = seeds(n.id);
	const out = path.rings.map((ring) => {
		const line = ring as [number, number][];
		if (line.length < 2) return "";
		if (!open) line.push(line[0]);
		const around = line.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) : 0), 0);
		if (!around) return "";
		const { points, length } = spaced(line, Math.max(around / 400, Math.min(7, around / 12)));
		if (open) points.push(line[line.length - 1]);
		else {
			// The pen runs past where it began.
			const over = Math.min(12, length * 0.05);
			points.push(...points.filter((_, i) => (i * length) / points.length < over));
		}
		// Small things are drawn with a steadier hand.
		const reach = wobble * Math.min(1, Math.max(0.35, (open ? length : Math.min(n.width, n.height)) / 30));
		const step = length / points.length;
		const wave = (at: number, k: number) => (Math.sin(at / 19 + waves[k]) * 0.5 + Math.sin(at / 53 + waves[k + 1]) * 0.35 + Math.sin(at / 7.3 + waves[k + 2]) * 0.15) * reach;
		const p = points.map(([x, y], i) => [x + wave(i * step, 0), y + wave(i * step, 3)]);
		let d = `M${r2(p[0][0])} ${r2(p[0][1])}`;
		for (let i = 1; i < p.length - 1; i++) d += ` Q${r2(p[i][0])} ${r2(p[i][1])} ${r2((p[i][0] + p[i + 1][0]) / 2)} ${r2((p[i][1] + p[i + 1][1]) / 2)}`;
		const end = p[p.length - 1];
		return `${d} L${r2(end[0])} ${r2(end[1])}`;
	});
	return out.join(" ").trim() || null;
}

/** The wandering line of a hand-drawn stroke, as path data to stroke at its weight; null when the stroke is a straight one. */
export function wobblyOutline(n: DNode, s: Stroke): string | null {
	if (!s.wobble || s.wobble < 0 || n.type === "group" || n.width <= 0) return null;
	const key = [n.id, n.type, n.width, n.height, radiiOf(n).join(), s.width, s.align, s.wobble, n.closed, n.arcStart, n.arcSweep, n.arcInner, n.pointCount, n.innerRadius, n.points ? JSON.stringify([n.points, n.contours]) : ""].join("|");
	const had = drawn.get(key);
	if (had !== undefined) return had;
	const d = draw(n, s, s.wobble);
	if (d === null) return null;
	if (drawn.size >= KEEP) drawn.clear();
	drawn.set(key, d);
	return d;
}
