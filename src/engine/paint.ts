import { GradientKind, GradientPaint, GradientStop, Paint, ShaderPaint } from "./types";

export function sortedStops(stops: GradientStop[]): GradientStop[] {
	return [...stops].sort((a, b) => a.offset - b.offset);
}

export function defaultGradient(kind: GradientKind = "linear", from = "#7c5cff", to = "#22d3ee"): GradientPaint {
	return {
		type: "gradient",
		kind,
		stops: [
			{ offset: 0, color: from, opacity: 1 },
			{ offset: 1, color: to, opacity: 1 },
		],
		angle: kind === "linear" ? 135 : 0,
		opacity: 1,
		visible: true,
	};
}

/**
 * Where a linear gradient starts and ends in a w × h box: it runs through the
 * centre at the angle (0 up, 90 right) and reaches the far corners, so 0 and 1
 * land exactly on the box's corners or edges.
 */
export function linearEnds(angle: number, w: number, h: number): { x0: number; y0: number; x1: number; y1: number } {
	const a = (angle * Math.PI) / 180;
	const dx = Math.sin(a);
	const dy = -Math.cos(a);
	const half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
	const cx = w / 2;
	const cy = h / 2;
	return { x0: cx - dx * half, y0: cy - dy * half, x1: cx + dx * half, y1: cy + dy * half };
}

function hexRgb(hex: string): [number, number, number] {
	const h = hex.replace("#", "");
	const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.padEnd(6, "0").slice(0, 6);
	const n = parseInt(full, 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function cssColor(hex: string, alpha: number): string {
	if (alpha >= 1) return hex;
	const [r, g, b] = hexRgb(hex);
	return `rgba(${r}, ${g}, ${b}, ${Math.round(Math.max(0, alpha) * 1000) / 1000})`;
}

function pct(v: number): string {
	return `${Math.round(v * 1000) / 10}%`;
}

/** The gradient as a CSS image, such as linear-gradient(135deg, …). */
export function gradientCss(g: GradientPaint, color: (stop: GradientStop, index: number) => string = (s) => cssColor(s.color, s.opacity * g.opacity)): string {
	const stops = sortedStops(g.stops).map((s, i) => `${color(s, i)} ${pct(s.offset)}`).join(", ");
	if (g.kind === "radial") return `radial-gradient(closest-side, ${stops})`;
	if (g.kind === "angular") return `conic-gradient(from ${Math.round(g.angle)}deg, ${stops})`;
	return `linear-gradient(${Math.round(g.angle)}deg, ${stops})`;
}

/** The colour halfway along a gradient, for places that need one colour (an icon, a text caret). */
export function representativeColor(p: Paint): string | null {
	if (p.type === "solid") return p.color;
	if (p.type === "gradient") return sortedStops(p.stops)[0]?.color ?? null;
	if (p.type === "shader") return p.colors[0] ?? null;
	return null;
}

/** A CSS stand-in for a shader: its colours as a soft gradient. */
export function shaderFallbackCss(s: ShaderPaint): string {
	const colors = s.colors.length ? s.colors : ["#7c5cff", "#22d3ee"];
	if (colors.length === 1) return `linear-gradient(${colors[0]}, ${colors[0]})`;
	return `linear-gradient(135deg, ${colors.map((c, i) => `${cssColor(c, s.opacity)} ${pct(i / (colors.length - 1))}`).join(", ")})`;
}

/** Checks and normalises a gradient an agent or a file gives, or explains what is wrong. */
export function parseGradient(value: Record<string, unknown>, hex: (v: unknown, at: string) => string, at: string): GradientPaint {
	const kind = value.kind ?? "linear";
	if (kind !== "linear" && kind !== "radial" && kind !== "angular") throw new Error(`${at}.kind: expected "linear", "radial" or "angular"`);
	const raw = value.stops;
	if (!Array.isArray(raw) || raw.length < 2) throw new Error(`${at}.stops: expected two or more stops like {"offset":0,"color":"#ff0000"}`);
	const stops = raw.map((s: Record<string, unknown>, i): GradientStop => {
		const offset = typeof s.offset === "number" && Number.isFinite(s.offset) ? Math.max(0, Math.min(1, s.offset)) : i / (raw.length - 1);
		return { offset, color: hex(s.color, `${at}.stops.${i}.color`), opacity: typeof s.opacity === "number" ? Math.max(0, Math.min(1, s.opacity)) : 1 };
	});
	const angle = typeof value.angle === "number" && Number.isFinite(value.angle) ? value.angle : kind === "linear" ? 180 : 0;
	return { type: "gradient", kind, stops: sortedStops(stops), angle, opacity: typeof value.opacity === "number" ? value.opacity : 1, visible: value.visible !== false };
}
