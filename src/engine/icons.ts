import { parseXml, XNode } from "./svg-import";
import { DNode } from "./types";

/**
 * Icon layers draw a named icon from an icon set. The drawings come from the
 * host (the plugin reads them from the app's icon library), so this module
 * only turns SVG markup into shapes the canvas and exports can draw.
 */

export interface IconShape {
	/** SVG path data in the drawing's own units. */
	d: string;
	filled: boolean;
	stroked: boolean;
	/** This shape's stroke width, in the drawing's units. */
	width: number;
}

export interface IconDrawing {
	/** The drawing's viewBox: x, y, width, height. */
	box: [number, number, number, number];
	shapes: IconShape[];
	/** Stroke width in the drawing's units, as the set draws it. */
	strokeWidth: number;
	linecap: string;
	linejoin: string;
}

/** The icon set every design can count on. */
export const DEFAULT_ICON_SET = "lucide";
export const DEFAULT_ICON = "heart";

/** Gives the SVG markup of an icon, or null when the set doesn't have it. */
export type IconProvider = (set: string, name: string) => string | null;

let provider: IconProvider | null = null;
const cache = new Map<string, IconDrawing | null>();

/** Sets where icon drawings come from, and forgets the ones read before. */
export function setIconProvider(p: IconProvider | null): void {
	provider = p;
	cache.clear();
}

/** The drawing for an icon layer, or null when its icon can't be found. */
export function iconDrawing(set: string, name: string): IconDrawing | null {
	const key = `${set}:${name}`;
	if (cache.has(key)) return cache.get(key) ?? null;
	let drawing: IconDrawing | null = null;
	const svg = provider?.(set, name);
	if (svg) {
		try {
			drawing = parseIconSvg(svg);
		} catch {
			drawing = null;
		}
	}
	cache.set(key, drawing);
	return drawing;
}

export function iconOf(n: DNode): IconDrawing | null {
	return iconDrawing(n.iconSet ?? DEFAULT_ICON_SET, n.icon ?? DEFAULT_ICON);
}

const num = (v: string | undefined, d = 0): number => {
	const x = parseFloat(v ?? "");
	return Number.isFinite(x) ? x : d;
};
const r = (v: number) => Math.round(v * 1000) / 1000;

function shapeData(el: XNode): string | null {
	const a = el.attrs;
	switch (el.tag) {
		case "path":
			return a.d ?? null;
		case "circle":
		case "ellipse": {
			const cx = num(a.cx), cy = num(a.cy);
			const rx = el.tag === "circle" ? num(a.r) : num(a.rx), ry = el.tag === "circle" ? num(a.r) : num(a.ry);
			if (rx <= 0 || ry <= 0) return null;
			return `M${r(cx - rx)} ${r(cy)}A${r(rx)} ${r(ry)} 0 1 0 ${r(cx + rx)} ${r(cy)}A${r(rx)} ${r(ry)} 0 1 0 ${r(cx - rx)} ${r(cy)}Z`;
		}
		case "rect": {
			const x = num(a.x), y = num(a.y), w = num(a.width), h = num(a.height);
			if (w <= 0 || h <= 0) return null;
			let rx = num(a.rx, NaN), ry = num(a.ry, NaN);
			if (Number.isNaN(rx)) rx = Number.isNaN(ry) ? 0 : ry;
			if (Number.isNaN(ry)) ry = rx;
			rx = Math.min(rx, w / 2);
			ry = Math.min(ry, h / 2);
			if (!rx || !ry) return `M${r(x)} ${r(y)}H${r(x + w)}V${r(y + h)}H${r(x)}Z`;
			return `M${r(x + rx)} ${r(y)}H${r(x + w - rx)}A${r(rx)} ${r(ry)} 0 0 1 ${r(x + w)} ${r(y + ry)}V${r(y + h - ry)}A${r(rx)} ${r(ry)} 0 0 1 ${r(x + w - rx)} ${r(y + h)}H${r(x + rx)}A${r(rx)} ${r(ry)} 0 0 1 ${r(x)} ${r(y + h - ry)}V${r(y + ry)}A${r(rx)} ${r(ry)} 0 0 1 ${r(x + rx)} ${r(y)}Z`;
		}
		case "line":
			return `M${num(a.x1)} ${num(a.y1)}L${num(a.x2)} ${num(a.y2)}`;
		case "polyline":
		case "polygon": {
			const p = (a.points ?? "").trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
			if (p.length < 4) return null;
			let d = `M${p[0]} ${p[1]}`;
			for (let i = 2; i + 1 < p.length; i += 2) d += `L${p[i]} ${p[i + 1]}`;
			return el.tag === "polygon" ? d + "Z" : d;
		}
		default:
			return null;
	}
}

const paints = (v: string | undefined, inherited: boolean): boolean => (v === undefined ? inherited : v !== "none" && v !== "transparent");

/** Reads an icon's SVG into shapes. Colours are ignored: icons draw in the layer's colour. */
export function parseIconSvg(source: string): IconDrawing {
	const svg = parseXml(source);
	if (!svg || !/(^|:)svg$/.test(svg.tag)) throw new Error("Not an SVG icon");
	const vb = (svg.attrs.viewBox ?? "").split(/[\s,]+/).map(Number);
	const box: [number, number, number, number] =
		vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0 ? [vb[0], vb[1], vb[2], vb[3]] : [0, 0, num(svg.attrs.width, 24), num(svg.attrs.height, 24)];
	const shapes: IconShape[] = [];
	// Stroke settings may sit on the svg, a group or each shape; inner ones win.
	let linecap: string | null = svg.attrs["stroke-linecap"] ?? null;
	let linejoin: string | null = svg.attrs["stroke-linejoin"] ?? null;
	const walk = (el: XNode, fill: boolean, stroke: boolean, width: number) => {
		const f = paints(el.attrs.fill, fill);
		const s = paints(el.attrs.stroke, stroke);
		const w = num(el.attrs["stroke-width"], width);
		const d = shapeData(el);
		if (d && (f || s)) {
			shapes.push({ d, filled: f, stroked: s, width: w });
			if (s) {
				linecap ??= el.attrs["stroke-linecap"] ?? null;
				linejoin ??= el.attrs["stroke-linejoin"] ?? null;
			}
		}
		if (el.tag === "svg" || el.tag === "g") {
			if (el.tag === "g" && s) {
				linecap ??= el.attrs["stroke-linecap"] ?? null;
				linejoin ??= el.attrs["stroke-linejoin"] ?? null;
			}
			for (const c of el.children) walk(c, f, s, w);
		}
	};
	// An SVG with no fill attribute fills its shapes in black, as browsers do; strokes are 1 wide unless set.
	walk(svg, true, false, 1);
	const firstStroked = shapes.find((s) => s.stroked);
	return {
		box,
		shapes,
		strokeWidth: firstStroked?.width ?? num(svg.attrs["stroke-width"], 2),
		linecap: linecap ?? "round",
		linejoin: linejoin ?? "round",
	};
}

/** Where the drawing sits in the layer's box: scaled to fit, centred. */
export function iconFit(d: IconDrawing, width: number, height: number): { scale: number; x: number; y: number } {
	const [bx, by, bw, bh] = d.box;
	const scale = Math.min(width / bw, height / bh);
	return { scale, x: (width - bw * scale) / 2 - bx * scale, y: (height - bh * scale) / 2 - by * scale };
}

/** The stroke width the layer asks for, in the drawing's own units. */
export function iconStrokeWidth(n: DNode, d: IconDrawing): number {
	return n.iconStroke ?? d.strokeWidth;
}

/** The icon as SVG elements in the layer's box, drawn in one colour. */
export function iconSvgBody(n: DNode, color: string, opacity = 1): string {
	const d = iconOf(n);
	if (!d) return "";
	const fit = iconFit(d, n.width, n.height);
	const k = iconStrokeWidth(n, d) / (d.strokeWidth || 1);
	const op = opacity < 1 ? ` opacity="${r(opacity)}"` : "";
	const paths = d.shapes
		.map(
			(s) =>
				`<path d="${s.d}" fill="${s.filled ? color : "none"}"${s.stroked ? ` stroke="${color}" stroke-width="${r(s.width * k)}" stroke-linecap="${d.linecap}" stroke-linejoin="${d.linejoin}"` : ""}/>`,
		)
		.join("");
	return `<g transform="translate(${r(fit.x)} ${r(fit.y)}) scale(${r(fit.scale)})"${op}>${paths}</g>`;
}
