/*
 * SVG import: turns an SVG file into editable layers. Groups stay groups;
 * rectangles, circles and ellipses stay shapes when they are only moved or
 * scaled; everything else becomes paths with real points; text stays text.
 * Transforms are applied to the geometry, so what lands on the canvas is
 * plain layers with no hidden matrices.
 *
 * Not everything in SVG has a layer to become: gradients take their first
 * colour, filters, masks and clip paths are dropped, and a path whose parts
 * cut holes in each other (an "O", most icons with counters) is kept as a
 * small SVG image so it still looks right.
 */
import { makeNode } from "./document";
import { pathBox } from "./shapes";
import { DNode, PathPoint, Paint, Stroke } from "./types";

// ---------------------------------------------------------------- XML

export interface XNode {
	tag: string;
	attrs: Record<string, string>;
	children: XNode[];
	/** Text directly inside, for text, tspan and style. */
	text: string;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };
function decode(s: string): string {
	return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
		if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
		return ENTITIES[e.toLowerCase()] ?? m;
	});
}

/** A small, forgiving XML reader: elements, attributes, text and CDATA. Returns the root element. */
export function parseXml(src: string): XNode | null {
	const root: XNode = { tag: "#root", attrs: {}, children: [], text: "" };
	const stack = [root];
	let i = 0;
	while (i < src.length) {
		const lt = src.indexOf("<", i);
		const top = stack[stack.length - 1];
		if (lt < 0) {
			top.text += decode(src.slice(i));
			break;
		}
		if (lt > i) top.text += decode(src.slice(i, lt));
		if (src.startsWith("<!--", lt)) {
			const end = src.indexOf("-->", lt + 4);
			i = end < 0 ? src.length : end + 3;
		} else if (src.startsWith("<![CDATA[", lt)) {
			const end = src.indexOf("]]>", lt + 9);
			top.text += src.slice(lt + 9, end < 0 ? src.length : end);
			i = end < 0 ? src.length : end + 3;
		} else if (src[lt + 1] === "?" || src[lt + 1] === "!") {
			// Declarations and doctypes (with an internal subset in brackets).
			let depth = 0;
			let j = lt + 1;
			for (; j < src.length; j++) {
				if (src[j] === "[") depth++;
				else if (src[j] === "]") depth--;
				else if (src[j] === ">" && depth <= 0) break;
			}
			i = j + 1;
		} else if (src[lt + 1] === "/") {
			const end = src.indexOf(">", lt);
			const tag = src.slice(lt + 2, end).trim();
			// Close up to the matching element, forgiving stray tags.
			for (let k = stack.length - 1; k > 0; k--) {
				if (stack[k].tag === tag) {
					stack.length = k;
					break;
				}
			}
			i = end < 0 ? src.length : end + 1;
		} else {
			const re = /\s*([^\s=/>]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/y;
			const nameMatch = /<([^\s/>]+)/y;
			nameMatch.lastIndex = lt;
			const nm = nameMatch.exec(src);
			if (!nm) {
				top.text += "<";
				i = lt + 1;
				continue;
			}
			const el: XNode = { tag: nm[1], attrs: {}, children: [], text: "" };
			let j = nameMatch.lastIndex;
			for (;;) {
				re.lastIndex = j;
				const a = re.exec(src);
				if (!a || !a[1] || a[1].startsWith(">")) break;
				let v = a[2] ?? "";
				if (v.startsWith('"') || v.startsWith("'")) v = v.slice(1, -1);
				el.attrs[a[1]] = decode(v);
				j = re.lastIndex;
			}
			const close = src.indexOf(">", j);
			const selfClosing = src[close - 1] === "/";
			top.children.push(el);
			if (!selfClosing) stack.push(el);
			i = close < 0 ? src.length : close + 1;
		}
	}
	return root.children.find((c) => c.tag === "svg" || c.tag.endsWith(":svg")) ?? root.children[0] ?? null;
}

// ---------------------------------------------------------------- geometry

/** [a, b, c, d, e, f] as in SVG: x' = a x + c y + e, y' = b x + d y + f. */
type M = [number, number, number, number, number, number];
const I: M = [1, 0, 0, 1, 0, 0];
const mul = (m: M, n: M): M => [
	m[0] * n[0] + m[2] * n[1],
	m[1] * n[0] + m[3] * n[1],
	m[0] * n[2] + m[2] * n[3],
	m[1] * n[2] + m[3] * n[3],
	m[0] * n[4] + m[2] * n[5] + m[4],
	m[1] * n[4] + m[3] * n[5] + m[5],
];
const ap = (m: M, x: number, y: number) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
const apv = (m: M, v: { x: number; y: number }) => ({ x: m[0] * v.x + m[2] * v.y, y: m[1] * v.x + m[3] * v.y });
/** Whether the matrix only moves and scales (no turn or skew), so boxes stay boxes. */
const axisAligned = (m: M) => Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9;
const scaleOf = (m: M) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;

function nums(s: string | undefined): number[] {
	return (s ?? "").match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi)?.map(Number) ?? [];
}

export function parseTransform(s: string | undefined): M {
	let m: M = I;
	for (const t of (s ?? "").matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
		const v = nums(t[2]);
		let n: M = I;
		switch (t[1]) {
			case "matrix":
				if (v.length >= 6) n = v.slice(0, 6) as M;
				break;
			case "translate":
				n = [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0];
				break;
			case "scale":
				n = [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0];
				break;
			case "rotate": {
				const r = ((v[0] ?? 0) * Math.PI) / 180;
				const [cx, cy] = [v[1] ?? 0, v[2] ?? 0];
				n = mul(mul([1, 0, 0, 1, cx, cy], [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]), [1, 0, 0, 1, -cx, -cy]);
				break;
			}
			case "skewX":
				n = [1, 0, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
				break;
			case "skewY":
				n = [1, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
				break;
		}
		m = mul(m, n);
	}
	return m;
}

interface Sub {
	points: PathPoint[];
	closed: boolean;
}

/** SVG path data as subpaths of points with curve handles, in the path's own space. */
export function parsePathData(d: string): Sub[] {
	const subs: Sub[] = [];
	let cur: Sub | null = null;
	let x = 0;
	let y = 0;
	let sx = 0;
	let sy = 0;
	// The last control point, for S and T.
	let lastC: { x: number; y: number } | null = null;
	let lastQ: { x: number; y: number } | null = null;
	const tokens = d.match(/[a-df-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
	let k = 0;
	let cmd = "";
	const n = () => Number(tokens[k++]);
	const more = () => k < tokens.length && !/^[a-df-z]$/i.test(tokens[k]);
	const start = (px: number, py: number) => {
		cur = { points: [{ x: px, y: py }], closed: false };
		subs.push(cur);
	};
	const lineTo = (px: number, py: number) => {
		if (!cur) start(x, y);
		cur!.points.push({ x: px, y: py });
	};
	const curveTo = (c1x: number, c1y: number, c2x: number, c2y: number, px: number, py: number) => {
		if (!cur) start(x, y);
		const pts = cur!.points;
		const prev = pts[pts.length - 1];
		prev.out = { x: c1x - prev.x, y: c1y - prev.y };
		pts.push({ x: px, y: py, in: { x: c2x - px, y: c2y - py } });
	};
	while (k < tokens.length) {
		if (/^[a-df-z]$/i.test(tokens[k])) cmd = tokens[k++];
		else if (!cmd) break;
		const rel = cmd === cmd.toLowerCase();
		const C = cmd.toUpperCase();
		const ox = rel ? x : 0;
		const oy = rel ? y : 0;
		if (C === "Z") {
			if (cur) {
				const s: Sub = cur;
				s.closed = true;
				// A closing point on the start is the start.
				const a = s.points[0];
				const b = s.points[s.points.length - 1];
				if (s.points.length > 1 && Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6) {
					if (b.in) a.in = b.in;
					s.points.pop();
				}
			}
			x = sx;
			y = sy;
			cur = null;
			lastC = lastQ = null;
			continue;
		}
		if (!more()) {
			cmd = "";
			continue;
		}
		switch (C) {
			case "M":
				x = ox + n();
				y = oy + n();
				sx = x;
				sy = y;
				start(x, y);
				// Further pairs are lines.
				cmd = rel ? "l" : "L";
				lastC = lastQ = null;
				break;
			case "L":
				x = ox + n();
				y = oy + n();
				lineTo(x, y);
				lastC = lastQ = null;
				break;
			case "H":
				x = ox + n();
				lineTo(x, y);
				lastC = lastQ = null;
				break;
			case "V":
				y = oy + n();
				lineTo(x, y);
				lastC = lastQ = null;
				break;
			case "C": {
				const c1x = ox + n(), c1y = oy + n(), c2x = ox + n(), c2y = oy + n();
				x = ox + n();
				y = oy + n();
				curveTo(c1x, c1y, c2x, c2y, x, y);
				lastC = { x: c2x, y: c2y };
				lastQ = null;
				break;
			}
			case "S": {
				const c1 = lastC ? { x: 2 * x - lastC.x, y: 2 * y - lastC.y } : { x, y };
				const c2x = ox + n(), c2y = oy + n();
				x = ox + n();
				y = oy + n();
				curveTo(c1.x, c1.y, c2x, c2y, x, y);
				lastC = { x: c2x, y: c2y };
				lastQ = null;
				break;
			}
			case "Q":
			case "T": {
				const q: { x: number; y: number } = C === "Q" ? { x: ox + n(), y: oy + n() } : lastQ ? { x: 2 * x - lastQ.x, y: 2 * y - lastQ.y } : { x, y };
				const px = ox + n(), py = oy + n();
				curveTo(x + (2 / 3) * (q.x - x), y + (2 / 3) * (q.y - y), px + (2 / 3) * (q.x - px), py + (2 / 3) * (q.y - py), px, py);
				x = px;
				y = py;
				lastQ = q;
				lastC = null;
				break;
			}
			case "A": {
				const rx = n(), ry = n(), rot = n(), large = n(), sweep = n();
				const px = ox + n(), py = oy + n();
				const arc = arcToCubics(x, y, rx, ry, rot, !!large, !!sweep, px, py);
				// The last curve ends exactly on the target.
				if (arc.length) arc[arc.length - 1].splice(4, 2, px, py);
				for (const c of arc) curveTo(...c);
				if (!arc.length) lineTo(px, py);
				x = px;
				y = py;
				lastC = lastQ = null;
				break;
			}
			default:
				k++;
		}
	}
	return subs.filter((s) => s.points.length > 1 || s.closed);
}

/** An elliptical arc as cubic curves (each: c1x, c1y, c2x, c2y, x, y). */
function arcToCubics(x1: number, y1: number, rx: number, ry: number, angle: number, large: boolean, sweep: boolean, x2: number, y2: number): [number, number, number, number, number, number][] {
	if ((x1 === x2 && y1 === y2) || !rx || !ry) return [];
	rx = Math.abs(rx);
	ry = Math.abs(ry);
	const phi = (angle * Math.PI) / 180;
	const cos = Math.cos(phi);
	const sin = Math.sin(phi);
	const dx = (x1 - x2) / 2;
	const dy = (y1 - y2) / 2;
	const x1p = cos * dx + sin * dy;
	const y1p = -sin * dx + cos * dy;
	const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
	if (lam > 1) {
		rx *= Math.sqrt(lam);
		ry *= Math.sqrt(lam);
	}
	const sign = large === sweep ? -1 : 1;
	const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
	const co = sign * Math.sqrt(Math.max(0, num / (rx * rx * y1p * y1p + ry * ry * x1p * x1p)));
	const cxp = (co * rx * y1p) / ry;
	const cyp = (-co * ry * x1p) / rx;
	const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
	const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
	const ang = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
	const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
	let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
	if (!sweep && dt > 0) dt -= 2 * Math.PI;
	else if (sweep && dt < 0) dt += 2 * Math.PI;
	const parts = Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9);
	const step = dt / parts;
	const kappa = (4 / 3) * Math.tan(step / 4);
	const pt = (t: number) => ({ x: cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, y: cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos });
	const dv = (t: number) => ({ x: -rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, y: -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos });
	const out: [number, number, number, number, number, number][] = [];
	for (let i = 0; i < parts; i++) {
		const a = t1 + i * step;
		const b = a + step;
		const p1 = pt(a), p2 = pt(b), d1 = dv(a), d2 = dv(b);
		out.push([p1.x + kappa * d1.x, p1.y + kappa * d1.y, p2.x - kappa * d2.x, p2.y - kappa * d2.y, p2.x, p2.y]);
	}
	return out;
}

const K = 0.5522847498;
function ellipseSub(cx: number, cy: number, rx: number, ry: number): Sub {
	return {
		closed: true,
		points: [
			{ x: cx + rx, y: cy, in: { x: 0, y: -ry * K }, out: { x: 0, y: ry * K } },
			{ x: cx, y: cy + ry, in: { x: rx * K, y: 0 }, out: { x: -rx * K, y: 0 } },
			{ x: cx - rx, y: cy, in: { x: 0, y: ry * K }, out: { x: 0, y: -ry * K } },
			{ x: cx, y: cy - ry, in: { x: -rx * K, y: 0 }, out: { x: rx * K, y: 0 } },
		],
	};
}

function transformSub(s: Sub, m: M): Sub {
	return {
		closed: s.closed,
		points: s.points.map((p) => {
			const q: PathPoint = ap(m, p.x, p.y);
			if (p.in) q.in = apv(m, p.in);
			if (p.out) q.out = apv(m, p.out);
			return q;
		}),
	};
}

function subToD(s: Sub): string {
	const f = (v: number) => `${Math.round(v * 1000) / 1000}`;
	const p = s.points;
	let d = `M${f(p[0].x)} ${f(p[0].y)}`;
	const count = s.closed ? p.length : p.length - 1;
	for (let i = 0; i < count; i++) {
		const a = p[i];
		const b = p[(i + 1) % p.length];
		if (a.out || b.in) {
			const c1 = { x: a.x + (a.out?.x ?? 0), y: a.y + (a.out?.y ?? 0) };
			const c2 = { x: b.x + (b.in?.x ?? 0), y: b.y + (b.in?.y ?? 0) };
			d += `C${f(c1.x)} ${f(c1.y)} ${f(c2.x)} ${f(c2.y)} ${f(b.x)} ${f(b.y)}`;
		} else d += `L${f(b.x)} ${f(b.y)}`;
	}
	return s.closed ? `${d}Z` : d;
}

// ---------------------------------------------------------------- style

const NAMED: Record<string, string> = {
	black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000", blue: "#0000ff", yellow: "#ffff00",
	gray: "#808080", grey: "#808080", silver: "#c0c0c0", orange: "#ffa500", purple: "#800080", navy: "#000080",
	teal: "#008080", maroon: "#800000", lime: "#00ff00", aqua: "#00ffff", cyan: "#00ffff", fuchsia: "#ff00ff",
	magenta: "#ff00ff", olive: "#808000", pink: "#ffc0cb", brown: "#a52a2a", gold: "#ffd700", indigo: "#4b0082",
	darkgray: "#a9a9a9", lightgray: "#d3d3d3", whitesmoke: "#f5f5f5", transparent: "none",
};

/** #rrggbb and an alpha, or null for none. */
export function svgColor(v: string | undefined, gradients: Map<string, string>): { hex: string; alpha: number } | null {
	if (!v) return null;
	v = v.trim().toLowerCase();
	if (v === "none" || v === "transparent") return null;
	const url = v.match(/^url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/);
	if (url) return svgColor(gradients.get(url[1]) ?? "#888888", gradients);
	if (v === "currentcolor") return { hex: "#000000", alpha: 1 };
	if (NAMED[v]) return NAMED[v] === "none" ? null : { hex: NAMED[v], alpha: 1 };
	let m = v.match(/^#([0-9a-f]{3,8})$/);
	if (m) {
		let h = m[1];
		if (h.length <= 4) h = [...h].map((c) => c + c).join("");
		return { hex: `#${h.slice(0, 6)}`, alpha: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1 };
	}
	m = v.match(/^rgba?\(([^)]*)\)$/);
	if (m) {
		const parts = m[1].split(/[\s,/]+/).filter(Boolean);
		const c = parts.slice(0, 3).map((p) => Math.round(Math.min(255, Math.max(0, p.endsWith("%") ? (parseFloat(p) * 255) / 100 : parseFloat(p)))));
		const a = parts[3] ? (parts[3].endsWith("%") ? parseFloat(parts[3]) / 100 : parseFloat(parts[3])) : 1;
		return { hex: `#${c.map((x) => x.toString(16).padStart(2, "0")).join("")}`, alpha: a };
	}
	return null;
}

const INHERITED = ["fill", "stroke", "stroke-width", "fill-opacity", "stroke-opacity", "fill-rule", "font-family", "font-size", "font-weight", "text-anchor", "letter-spacing", "visibility", "color"];
type Style = Record<string, string>;

/** Simple stylesheet rules: tag, .class and #id selectors, comma lists. */
function parseCss(css: string): { sel: string; decl: Style }[] {
	const out: { sel: string; decl: Style }[] = [];
	for (const m of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^}]*)\}/g)) {
		const decl = declarations(m[2]);
		for (const sel of m[1].split(",")) out.push({ sel: sel.trim(), decl });
	}
	return out;
}

function declarations(s: string): Style {
	const out: Style = {};
	for (const d of s.split(";")) {
		const k = d.indexOf(":");
		if (k > 0) out[d.slice(0, k).trim().toLowerCase()] = d.slice(k + 1).replace(/!important/, "").trim();
	}
	return out;
}

// ---------------------------------------------------------------- import

export interface SvgAsset {
	/** Placeholder path used in the image fill until the file is saved. */
	key: string;
	/** SVG markup for the asset. */
	svg: string;
}

export interface SvgImport {
	/** The top frame first, then every layer below it; parents come before children. */
	nodes: DNode[];
	/** Shapes kept as small SVG images: save each and replace its key in image fills. */
	assets: SvgAsset[];
}

const SKIP = new Set(["defs", "clipPath", "mask", "pattern", "marker", "symbol", "title", "desc", "metadata", "style", "script", "filter", "linearGradient", "radialGradient", "foreignObject"]);

/** Reads an SVG file into layers: a frame the size of the drawing holding its groups and shapes. */
export function importSvg(source: string, name = "SVG"): SvgImport {
	const svg = parseXml(source);
	if (!svg || !/(^|:)svg$/.test(svg.tag)) throw new Error("This file is not an SVG drawing.");
	const byId = new Map<string, XNode>();
	const rules: { sel: string; decl: Style }[] = [];
	const gradients = new Map<string, string>();
	const walk = (el: XNode) => {
		if (el.attrs.id) byId.set(el.attrs.id, el);
		if (el.tag === "style") rules.push(...parseCss(el.text));
		for (const c of el.children) walk(c);
	};
	walk(svg);
	// Gradients become their first colour (following href chains to the stops).
	for (const [id, el] of byId) {
		if (!/Gradient$/.test(el.tag)) continue;
		let g: XNode | undefined = el;
		for (let hops = 0; g && !g.children.some((c) => c.tag === "stop") && hops < 4; hops++) g = byId.get((g.attrs.href ?? g.attrs["xlink:href"] ?? "").slice(1));
		const stop = g?.children.find((c) => c.tag === "stop");
		if (stop) gradients.set(id, stop.attrs["stop-color"] ?? declarations(stop.attrs.style ?? "")["stop-color"] ?? "#000000");
	}

	const vb = nums(svg.attrs.viewBox);
	const len = (v: string | undefined, fallback: number) => {
		const n = parseFloat(v ?? "");
		return Number.isFinite(n) && !/%$/.test(v ?? "") ? n : fallback;
	};
	const vw = vb.length === 4 ? vb[2] : len(svg.attrs.width, 300);
	const vh = vb.length === 4 ? vb[3] : len(svg.attrs.height, 150);
	const width = len(svg.attrs.width, vw);
	const height = len(svg.attrs.height, vh);
	const rootM: M = vb.length === 4 ? [width / (vb[2] || 1), 0, 0, height / (vb[3] || 1), (-vb[0] * width) / (vb[2] || 1), (-vb[1] * height) / (vb[3] || 1)] : I;

	const frame = makeNode("frame", { name: svg.attrs["aria-label"] || name, width, height, fills: [], clipsContent: true });
	const nodes: DNode[] = [frame];
	const assets: SvgAsset[] = [];
	/** Absolute (frame-space) boxes, for making positions relative at the end. */
	const abs = new Map<string, { x: number; y: number }>();
	abs.set(frame.id, { x: 0, y: 0 });
	const used = new Map<string, number>();
	const label = (el: XNode, fallback: string) => {
		const base = el.attrs["inkscape:label"] || el.attrs["data-name"] || el.attrs.id?.replace(/[_-]+/g, " ").trim() || fallback;
		const n = (used.get(base) ?? 0) + 1;
		used.set(base, n);
		return n > 1 && !el.attrs.id ? `${base} ${n}` : base;
	};

	const styleOf = (el: XNode, parent: Style): Style => {
		const own: Style = {};
		const classes = (el.attrs.class ?? "").split(/\s+/).filter(Boolean);
		for (const r of rules) {
			const s = r.sel;
			if (s === el.tag || s === "*" || (s.startsWith(".") && classes.includes(s.slice(1))) || (s.startsWith("#") && el.attrs.id === s.slice(1)) || (s.includes(".") && s.split(".")[0] === el.tag && classes.includes(s.split(".")[1]))) Object.assign(own, r.decl);
		}
		for (const k of [...INHERITED, "opacity", "display", "stroke-linecap"]) if (el.attrs[k] !== undefined) own[k] = el.attrs[k];
		Object.assign(own, declarations(el.attrs.style ?? ""));
		const out: Style = {};
		for (const k of INHERITED) if (parent[k] !== undefined) out[k] = parent[k];
		return Object.assign(out, own);
	};

	const paints = (st: Style, m: M): { fills: Paint[]; strokes: Stroke[] } => {
		const fill = svgColor(st.fill ?? "#000000", gradients);
		const stroke = svgColor(st.stroke, gradients);
		const fo = parseFloat(st["fill-opacity"] ?? "1");
		const so = parseFloat(st["stroke-opacity"] ?? "1");
		const sw = parseFloat(st["stroke-width"] ?? "1") * scaleOf(m);
		return {
			fills: fill ? [{ type: "solid", color: fill.hex, opacity: clamp(fill.alpha * fo), visible: true }] : [],
			strokes: stroke && sw > 0 ? [{ color: stroke.hex, opacity: clamp(stroke.alpha * so), width: round(sw), visible: true }] : [],
		};
	};

	const add = (n: DNode, parent: DNode, at: { x: number; y: number }) => {
		n.parent = parent.id;
		parent.children.push(n.id);
		nodes.push(n);
		abs.set(n.id, at);
	};

	/** A path layer, or (for parts that cut holes) an SVG image of it. */
	const addPath = (subs: Sub[], st: Style, m: M, parent: DNode, nm: string) => {
		const world = subs.map((s) => transformSub(s, m));
		if (!world.length) return;
		const { fills, strokes } = paints(st, m);
		const boxes = world.map((s) => pathBox(s.points, s.closed));
		const holes = fills.length > 0 && world.length > 1 && boxes.some((a, i) => boxes.some((b, j) => i !== j && b.x >= a.x - 0.01 && b.y >= a.y - 0.01 && b.x + b.width <= a.x + a.width + 0.01 && b.y + b.height <= a.y + a.height + 0.01));
		if (holes) {
			const b = union(boxes);
			const pad = (strokes[0]?.width ?? 0) / 2;
			const box = { x: b.x - pad, y: b.y - pad, width: b.width + pad * 2, height: b.height + pad * 2 };
			const fill = fills[0] as { color: string; opacity: number };
			const stroke = strokes[0];
			const markup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${r3(box.x)} ${r3(box.y)} ${r3(box.width)} ${r3(box.height)}" width="${r3(box.width)}" height="${r3(box.height)}"><path d="${world.map(subToD).join("")}" fill="${fill.color}" fill-opacity="${fill.opacity}" fill-rule="${st["fill-rule"] === "evenodd" ? "evenodd" : "nonzero"}"${stroke ? ` stroke="${stroke.color}" stroke-opacity="${stroke.opacity}" stroke-width="${stroke.width}"` : ""}/></svg>`;
			const key = `svg-asset:${assets.length}`;
			assets.push({ key, svg: markup });
			const img = makeNode("rect", { name: nm, x: box.x, y: box.y, width: Math.max(1, round(box.width)), height: Math.max(1, round(box.height)), fills: [{ type: "image", path: key, mode: "fit", opacity: 1, visible: true }] });
			add(img, parent, { x: box.x, y: box.y });
			return;
		}
		const one = (s: Sub, b: ReturnType<typeof pathBox>, nmi: string, into: DNode) => {
			// Open paths are not filled in the editor's model unless they close; SVG fills them as if closed.
			const n = makeNode("path", { name: nmi, x: b.x, y: b.y, width: Math.max(0.01, round(b.width)), height: Math.max(0.01, round(b.height)), points: s.points.map(roundPoint), closed: s.closed, fills: s.closed ? fills : [], strokes });
			if (!s.closed && !strokes.length && fills.length) {
				n.closed = true;
				n.fills = fills;
			}
			add(n, into, { x: b.x, y: b.y });
		};
		if (world.length === 1) one(world[0], boxes[0], nm, parent);
		else {
			const g = makeNode("group", { name: nm });
			add(g, parent, { x: 0, y: 0 });
			world.forEach((s, i) => one(s, boxes[i], `${nm} ${i + 1}`, g));
		}
	};

	const visit = (el: XNode, parent: DNode, pm: M, ps: Style, depth: number) => {
		const tag = el.tag.replace(/^svg:/, "");
		if (SKIP.has(tag) || depth > 64) return;
		const st = styleOf(el, ps);
		if (st.display === "none" || st.visibility === "hidden") return;
		let m = mul(pm, parseTransform(el.attrs.transform));
		const opacity = clamp(parseFloat(st.opacity ?? "1"));
		const nm = (f: string) => label(el, f);
		const num = (k: string, d = 0) => len(el.attrs[k], d);
		switch (tag) {
			case "g":
			case "a":
			case "switch":
			case "svg": {
				if (tag === "svg") m = mul(m, [1, 0, 0, 1, num("x"), num("y")]);
				const kids = el.children.filter((c) => !SKIP.has(c.tag));
				if (!kids.length) return;
				// A group of one is just that one.
				if (kids.length === 1 && opacity === 1 && !el.attrs.id) {
					visit(kids[0], parent, m, st, depth + 1);
					return;
				}
				const g = makeNode("group", { name: nm(tag === "a" ? "Link" : "Group"), opacity });
				if (tag === "a" && el.attrs.href) g.link = el.attrs.href;
				add(g, parent, { x: 0, y: 0 });
				for (const c of el.children) visit(c, g, m, st, depth + 1);
				if (!g.children.length) {
					nodes.splice(nodes.indexOf(g), 1);
					parent.children.splice(parent.children.indexOf(g.id), 1);
				}
				return;
			}
			case "use": {
				const ref = byId.get((el.attrs.href ?? el.attrs["xlink:href"] ?? "").slice(1));
				if (!ref) return;
				const inner = mul(m, [1, 0, 0, 1, num("x"), num("y")]);
				if (ref.tag === "symbol") {
					const g: XNode = { tag: "g", attrs: { ...ref.attrs, transform: "" }, children: ref.children, text: "" };
					visit(g, parent, inner, st, depth + 1);
				} else visit({ ...ref, attrs: { ...ref.attrs, id: "" } }, parent, inner, st, depth + 1);
				return;
			}
			case "rect": {
				const x = num("x"), y = num("y"), w = num("width"), h = num("height");
				if (w <= 0 || h <= 0) return;
				let rx = len(el.attrs.rx, NaN);
				let ry = len(el.attrs.ry, NaN);
				if (Number.isNaN(rx)) rx = Number.isNaN(ry) ? 0 : ry;
				if (Number.isNaN(ry)) ry = rx;
				const { fills, strokes } = paints(st, m);
				if (axisAligned(m) && m[0] > 0 && m[3] > 0) {
					const p = ap(m, x, y);
					const n = makeNode("rect", { name: nm("Rectangle"), x: p.x, y: p.y, width: round(w * m[0]), height: round(h * m[3]), cornerRadius: round(Math.min(rx * m[0], ry * m[3], (w * m[0]) / 2, (h * m[3]) / 2)), fills, strokes, opacity });
					add(n, parent, p);
					return;
				}
				const r = Math.min(rx, w / 2, h / 2);
				const d = r > 0 ? `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z` : `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
				addPath(parsePathData(d), st, m, parent, nm("Rectangle"));
				return;
			}
			case "circle":
			case "ellipse": {
				const cx = num("cx"), cy = num("cy");
				const rx = tag === "circle" ? num("r") : num("rx", num("ry"));
				const ry = tag === "circle" ? num("r") : num("ry", rx);
				if (rx <= 0 || ry <= 0) return;
				const { fills, strokes } = paints(st, m);
				if (axisAligned(m)) {
					const p = ap(m, cx - rx, cy - ry);
					const q = ap(m, cx + rx, cy + ry);
					const at = { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y) };
					add(makeNode("ellipse", { name: nm(tag === "circle" ? "Circle" : "Ellipse"), ...at, width: round(Math.abs(q.x - p.x)), height: round(Math.abs(q.y - p.y)), fills, strokes, opacity }), parent, at);
					return;
				}
				addPath([ellipseSub(cx, cy, rx, ry)], st, m, parent, nm("Ellipse"));
				return;
			}
			case "line": {
				const s: Sub = { closed: false, points: [{ x: num("x1"), y: num("y1") }, { x: num("x2"), y: num("y2") }] };
				addPath([s], { ...st, fill: "none" }, m, parent, nm("Line"));
				return;
			}
			case "polyline":
			case "polygon": {
				const v = nums(el.attrs.points);
				const points: PathPoint[] = [];
				for (let i = 0; i + 1 < v.length; i += 2) points.push({ x: v[i], y: v[i + 1] });
				if (points.length < 2) return;
				addPath([{ points, closed: tag === "polygon" }], st, m, parent, nm(tag === "polygon" ? "Polygon" : "Polyline"));
				return;
			}
			case "path": {
				addPath(parsePathData(el.attrs.d ?? ""), st, m, parent, nm("Path"));
				const last = nodes[nodes.length - 1];
				if (opacity < 1 && last && last.parent === parent.id) last.opacity = opacity;
				return;
			}
			case "text": {
				const text = textOf(el).replace(/\s+/g, " ").trim();
				if (!text) return;
				const firstSpan = el.children.find((c) => c.tag === "tspan");
				const x = num("x", firstSpan ? len(firstSpan.attrs.x, 0) : 0);
				const y = num("y", firstSpan ? len(firstSpan.attrs.y, 0) : 0);
				const size = parseFloat(st["font-size"] ?? "16") * scaleOf(m);
				const { fills } = paints(st, m);
				const weight = st["font-weight"] === "bold" ? 700 : st["font-weight"] === "normal" ? 400 : parseInt(st["font-weight"] ?? "400", 10) || 400;
				const estimate = text.length * size * 0.55;
				const anchor = st["text-anchor"];
				const p = ap(m, x, y);
				const at = { x: p.x - (anchor === "middle" ? estimate / 2 : anchor === "end" ? estimate : 0), y: p.y - size * 0.92 };
				const family = (st["font-family"] ?? "").split(",")[0].replace(/['"]/g, "").trim();
				const n = makeNode("text", {
					name: text.slice(0, 40),
					...at,
					width: Math.max(1, round(estimate)),
					height: round(size * 1.2),
					text,
					textResize: "width",
					textStyle: { fontFamily: family || "Inter", fontSize: round(size), fontWeight: weight, lineHeight: null, letterSpacing: parseFloat(st["letter-spacing"] ?? "0") || 0, align: anchor === "middle" ? "center" : anchor === "end" ? "right" : "left" },
					fills: fills.length ? fills : [{ type: "solid", color: "#000000", opacity: 1, visible: true }],
					opacity,
				});
				add(n, parent, at);
				return;
			}
			case "image": {
				const href = el.attrs.href ?? el.attrs["xlink:href"] ?? "";
				const w = num("width"), h = num("height");
				if (!href.startsWith("data:image/") || w <= 0 || h <= 0) return;
				const p = ap(m, num("x"), num("y"));
				const key = `svg-asset:${assets.length}`;
				assets.push({ key, svg: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}"><image width="${w}" height="${h}" href="${href.replace(/"/g, "&quot;")}"/></svg>` });
				add(makeNode("rect", { name: nm("Image"), ...p, width: round(w * scaleOf(m)), height: round(h * scaleOf(m)), fills: [{ type: "image", path: key, mode: "fill", opacity: 1, visible: true }], opacity }), parent, p);
				return;
			}
		}
	};

	const rootStyle = styleOf(svg, {});
	for (const c of svg.children) visit(c, frame, rootM, rootStyle, 0);

	// Groups take the box of what they hold; every position becomes relative to its parent.
	const box = (n: DNode): { x: number; y: number; width: number; height: number } => {
		if (n.type !== "group") return { ...abs.get(n.id)!, width: n.width, height: n.height };
		const kids = n.children.map((id) => box(nodes.find((x) => x.id === id)!));
		const b = union(kids);
		n.width = round(b.width);
		n.height = round(b.height);
		abs.set(n.id, { x: b.x, y: b.y });
		return b;
	};
	for (const id of frame.children) box(nodes.find((x) => x.id === id)!);
	for (const n of nodes) {
		if (n === frame) continue;
		const a = abs.get(n.id)!;
		const p = abs.get(n.parent!)!;
		n.x = round(a.x - p.x);
		n.y = round(a.y - p.y);
	}
	return { nodes, assets };
}

function textOf(el: XNode): string {
	return el.text + el.children.map((c) => (c.tag === "tspan" || c.tag === "textPath" || c.tag === "a" ? ` ${textOf(c)}` : "")).join("");
}

function union(boxes: { x: number; y: number; width: number; height: number }[]) {
	const x = Math.min(...boxes.map((b) => b.x));
	const y = Math.min(...boxes.map((b) => b.y));
	return { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) - y };
}

const clamp = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1);
const round = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
function roundPoint(p: PathPoint): PathPoint {
	const q: PathPoint = { x: r3(p.x), y: r3(p.y) };
	if (p.in) q.in = { x: r3(p.in.x), y: r3(p.in.y) };
	if (p.out) q.out = { x: r3(p.out.x), y: r3(p.out.y) };
	return q;
}
