/*
 * SVG import: turns an SVG file into editable layers. Groups stay groups;
 * rectangles, circles and ellipses stay shapes when they are only moved or
 * scaled; everything else becomes paths with real points; text stays text.
 * Transforms are applied to the geometry, so what lands on the canvas is
 * plain layers with no hidden matrices.
 *
 * A path whose parts cut holes in each other (an "O", most icons with
 * counters) is one path with several outlines, and a filled outline that is
 * really an expanded stroke becomes a line again. Not everything in SVG has a
 * layer to become: gradients take their first colour, filters, masks and clip
 * paths are dropped, and pictures inside the drawing are kept as images.
 */
import { makeNode } from "./document";
import { flattenPath, insideOutlines, pathBox } from "./shapes";
import { lineFromOutline, outlinedText } from "./svg-shapes";
import { DNode, LayoutAlign, PathPoint, Paint, Stroke, TextStyle } from "./types";
import { lineHeightOf, type TextMeasurer } from "./text";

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
	/** Pictures inside the drawing: save each and replace its key in image fills. */
	assets: SvgAsset[];
	report: SvgReport;
}

/** What an import made of the drawing, for telling the person or agent who asked. */
export interface SvgReport {
	/** Layers made, the frame around them included. */
	layers: number;
	/** Pictures in the drawing that came in as images: the only parts that aren't editable shapes. */
	images: number;
	/** Shapes that look like text turned into outlines, so their words can't be edited. */
	outlinedText: number;
	/** Filled outlines turned back into lines. */
	lines: number;
}

/** The report in a sentence or two. */
export function describeImport(name: string, r: SvgReport): string {
	const many = (n: number, one: string, more: string) => (n === 1 ? `1 ${one}` : `${n} ${more}`);
	const out = [`Imported ${name}: ${many(r.layers, "layer", "layers")}.`];
	if (r.images) out.push(`${many(r.images, "picture", "pictures")} came in as ${r.images === 1 ? "an image" : "images"}.`);
	if (r.outlinedText) out.push(`${many(r.outlinedText, "shape looks", "shapes look")} like outlined text: retype ${r.outlinedText === 1 ? "it" : "them"} to edit the words.`);
	if (r.lines) out.push(`${many(r.lines, "filled outline is a line", "filled outlines are lines")} again.`);
	return out.join(" ");
}

const SKIP = new Set(["defs", "clipPath", "mask", "pattern", "marker", "symbol", "title", "desc", "metadata", "style", "script", "filter", "linearGradient", "radialGradient", "foreignObject"]);

/**
 * Reads an SVG file into layers: a frame the size of the drawing holding its groups and shapes.
 * With a measurer, text gets its real width and sits on the drawing's baseline,
 * and rows that hold text can get auto layout too.
 */
export function importSvg(source: string, name = "SVG", measurer: TextMeasurer | null = null): SvgImport {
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

	/** A path layer: one with several outlines when its parts cut holes, a group of paths when they are only drawn together. */
	const addPath = (subs: Sub[], st: Style, m: M, parent: DNode, nm: string) => {
		const world = subs.map((s) => transformSub(s, m));
		if (!world.length) return;
		const { fills, strokes } = paints(st, m);
		const boxes = world.map((s) => pathBox(s.points, s.closed));
		const holes = fills.length > 0 && world.length > 1 && boxes.some((a, i) => boxes.some((b, j) => i !== j && b.x >= a.x - 0.01 && b.y >= a.y - 0.01 && b.x + b.width <= a.x + a.width + 0.01 && b.y + b.height <= a.y + a.height + 0.01));
		if (holes) {
			const outlines = visibleOutlines(world.filter((s) => s.points.length > 1).map((s) => s.points), st["fill-rule"] === "evenodd", strokes.length > 0);
			const [points, ...contours] = outlines.list;
			// SVG fills an open part as if it were closed but strokes it as it is, so those strokes are paths of their own.
			const open = strokes.length ? world.filter((s) => !s.closed) : [];
			const b = pathBox(points, true, contours);
			const n = makeNode("path", { name: nm, x: b.x, y: b.y, width: Math.max(0.01, round(b.width)), height: Math.max(0.01, round(b.height)), points: points.map(roundPoint), closed: true, fills, strokes: open.length ? [] : strokes });
			if (contours.length) n.contours = contours.map((c) => c.map(roundPoint));
			if (contours.length && outlines.evenOdd) n.evenOdd = true;
			if (!open.length) {
				add(n, parent, { x: b.x, y: b.y });
				return;
			}
			const g = makeNode("group", { name: nm });
			add(g, parent, { x: 0, y: 0 });
			add(n, g, { x: b.x, y: b.y });
			world.forEach((s, i) => {
				const at = { x: boxes[i].x, y: boxes[i].y };
				add(makeNode("path", { name: `${nm} ${i + 1}`, ...at, width: Math.max(0.01, round(boxes[i].width)), height: Math.max(0.01, round(boxes[i].height)), points: s.points.map(roundPoint), closed: s.closed, fills: [], strokes }), g, at);
			});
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
				const anchor = st["text-anchor"];
				const family = (st["font-family"] ?? "").split(",")[0].replace(/['"]/g, "").trim();
				const style: TextStyle = { fontFamily: family || "Inter", fontSize: round(size), fontWeight: weight, lineHeight: null, letterSpacing: parseFloat(st["letter-spacing"] ?? "0") || 0, align: anchor === "middle" ? "center" : anchor === "end" ? "right" : "left" };
				const width = measurer ? measurer.measure(text, style) : text.length * size * 0.55;
				const lineHeight = lineHeightOf(style);
				// The drawing gives the baseline; a text layer is drawn about the middle of its line.
				const below = measurer?.baseline?.(style) ?? size * 0.3;
				const p = ap(m, x, y);
				const at = { x: p.x - (anchor === "middle" ? width / 2 : anchor === "end" ? width : 0), y: p.y - below - lineHeight / 2 };
				const n = makeNode("text", {
					name: text.slice(0, 40),
					...at,
					width: Math.max(1, round(width)),
					height: round(lineHeight),
					text,
					textResize: "width",
					textStyle: style,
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

	// Text first: an outlined "l" or "-" is a letter, not a line.
	const all = new Map(nodes.map((n) => [n.id, n]));
	const letters = outlinedText(frame, (id) => all.get(id), (id) => {
		const n = all.get(id)!;
		// Points keep their place in the drawing until the layer is moved.
		const b = pathBox(n.points ?? [], !!n.closed, n.contours);
		const p = abs.get(id)!;
		return { x: p.x - b.x, y: p.y - b.y };
	});
	let lines = 0;
	for (const n of nodes) {
		if (n.type !== "path" || !n.closed || n.contours || n.strokes.length || letters.has(n.id)) continue;
		const fill = n.fills.length === 1 ? n.fills[0] : undefined;
		const line = fill?.type === "solid" ? lineFromOutline(n.points ?? []) : null;
		if (!line || fill?.type !== "solid") continue;
		const was = pathBox(n.points ?? [], true);
		const now = pathBox(line.points, false);
		const p = abs.get(n.id)!;
		abs.set(n.id, { x: p.x + now.x - was.x, y: p.y + now.y - was.y });
		n.points = line.points.map(roundPoint);
		n.closed = false;
		n.width = Math.max(0.01, round(now.width));
		n.height = Math.max(0.01, round(now.height));
		n.strokes = [{ color: fill.color, opacity: fill.opacity, width: round(line.width), visible: true, cap: line.cap, join: line.join }];
		n.fills = [];
		lines++;
	}

	nestInBackgrounds(frame, nodes, abs, !!measurer);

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
	const get = new Map(nodes.map((n) => [n.id, n]));
	for (const n of nodes) if (n.type === "frame") inferLayout(n, get, !!measurer);
	shareIcons(frame, nodes);
	const images = nodes.filter((n) => n.fills.some((f) => f.type === "image")).length;
	return { nodes, assets, report: { layers: nodes.length, images, outlinedText: letters.size, lines } };
}

/**
 * Outlines that decide what is filled. One drawn the same way inside another
 * changes nothing under the non-zero rule, so it is left out unless it is
 * stroked; what remains can often be said with the even-odd rule, which
 * doesn't depend on which way each outline runs.
 */
function visibleOutlines(list: PathPoint[][], evenOdd: boolean, stroked: boolean): { list: PathPoint[][]; evenOdd: boolean } {
	if (evenOdd || list.length < 2) return { list, evenOdd };
	const flat = list.map((o) => flattenPath(o, true, 12));
	/** Whether crossing an outline goes between filled and empty, looked at just either side of its longest piece. */
	const flips = (i: number, others: number[], rule: boolean): boolean => {
		const o = flat[i];
		let k = 0;
		for (let j = 0; j + 1 < o.length; j++) if (Math.hypot(o[j + 1].x - o[j].x, o[j + 1].y - o[j].y) > Math.hypot(o[k + 1].x - o[k].x, o[k + 1].y - o[k].y)) k = j;
		const len = Math.hypot(o[k + 1].x - o[k].x, o[k + 1].y - o[k].y) || 1;
		const n = { x: (-(o[k + 1].y - o[k].y) / len) * len * 0.001, y: ((o[k + 1].x - o[k].x) / len) * len * 0.001 };
		const c = { x: (o[k].x + o[k + 1].x) / 2, y: (o[k].y + o[k + 1].y) / 2 };
		const shown = others.map((x) => flat[x]);
		return insideOutlines({ x: c.x + n.x, y: c.y + n.y }, shown, rule) !== insideOutlines({ x: c.x - n.x, y: c.y - n.y }, shown, rule);
	};
	const all = list.map((_, i) => i);
	const crosses = all.some((i) => all.some((j) => i !== j && polylinesCross(flat[i], flat[j])));
	if (crosses) return { list, evenOdd };
	const keep = stroked ? all : all.filter((i) => flips(i, all, false));
	return { list: keep.map((i) => list[i]), evenOdd: keep.every((i) => flips(i, all, false)) };
}

function polylinesCross(a: { x: number; y: number }[], b: { x: number; y: number }[]): boolean {
	const side = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
	for (let i = 0; i + 1 < a.length; i++) {
		for (let j = 0; j + 1 < b.length; j++) {
			if (side(a[i], a[i + 1], b[j]) * side(a[i], a[i + 1], b[j + 1]) < 0 && side(b[j], b[j + 1], a[i]) * side(b[j], b[j + 1], a[i + 1]) < 0) return true;
		}
	}
	return false;
}

// ---------------------------------------------------------------- structure
//
// Design apps export a screen as a flat list of shapes, drawn in layer order:
// a frame's background, then everything in it, then the next frame. These
// passes rebuild what they can of the structure: frames, auto layout and
// shared icons. Each only changes what it can reproduce exactly.

type Box = { x: number; y: number; width: number; height: number };
const TOL = 0.75;

/** A rectangle followed by layers it encloses becomes a frame that holds them. */
function nestInBackgrounds(root: DNode, nodes: DNode[], abs: Map<string, { x: number; y: number }>, measured: boolean): void {
	const get = new Map(nodes.map((n) => [n.id, n]));
	const boxOf = (n: DNode): Box => {
		if (n.type !== "group") return { ...abs.get(n.id)!, width: n.width, height: n.height };
		const kids = n.children.map((id) => boxOf(get.get(id)!));
		return kids.length ? union(kids) : { ...abs.get(n.id)!, width: 0, height: 0 };
	};
	const inside = (n: DNode, b: Box) => {
		const k = boxOf(n);
		const yIn = k.y >= b.y - TOL && k.y + k.height <= b.y + b.height + TOL;
		const xIn = (x: number) => x >= b.x - TOL && x <= b.x + b.width + TOL;
		// Estimated text widths can run over: its start or middle inside is enough.
		if (n.type === "text" && !measured) return yIn && (xIn(k.x) || xIn(k.x + k.width / 2)) && xIn(Math.min(k.x + k.width, b.x + b.width));
		return yIn && xIn(k.x) && xIn(k.x + k.width);
	};
	const remove = (n: DNode) => {
		nodes.splice(nodes.indexOf(n), 1);
		get.delete(n.id);
	};
	const nest = (parent: DNode) => {
		const kids = parent.children.map((id) => get.get(id)!);
		const out: string[] = [];
		for (let i = 0; i < kids.length; i++) {
			const c = kids[i];
			const paints = c.fills.length + c.strokes.length > 0 && c.fills.every((f) => f.type !== "image");
			if (c.type === "rect" && paints) {
				const b = boxOf(c);
				let j = i;
				while (j + 1 < kids.length && inside(kids[j + 1], b)) j++;
				if (j > i) {
					c.type = "frame";
					c.clipsContent = false;
					if (/^Rectangle( \d+)?$/.test(c.name)) c.name = "Frame";
					c.children = kids.slice(i + 1, j + 1).map((k) => {
						k.parent = c.id;
						return k.id;
					});
					nest(c);
					out.push(c.id);
					i = j;
					continue;
				}
			}
			if (c.type === "group" || c.type === "frame") nest(c);
			// A group around one frame is that frame, named after the group.
			if (c.type === "group" && c.children.length === 1 && c.opacity === 1) {
				const only = get.get(c.children[0])!;
				if (only.type === "frame") {
					if (only.name === "Frame" && !/^Group( \d+)?$/.test(c.name)) only.name = c.name;
					only.parent = parent.id;
					remove(c);
					out.push(only.id);
					continue;
				}
			}
			out.push(c.id);
		}
		parent.children = out;
	};
	nest(root);
	// A background the size of the whole drawing is the drawing's own fill.
	const first = get.get(root.children[0]);
	if (root.children.length === 1 && first?.type === "frame" && !first.link) {
		const b = boxOf(first);
		if (Math.abs(b.x) < TOL && Math.abs(b.y) < TOL && Math.abs(b.width - root.width) < TOL && Math.abs(b.height - root.height) < TOL) {
			root.fills = first.fills;
			root.strokes = first.strokes;
			root.cornerRadius = first.cornerRadius;
			root.opacity = first.opacity;
			root.children = first.children;
			for (const id of root.children) get.get(id)!.parent = root.id;
			remove(first);
		}
	}
}

/** Gives a frame auto layout when its children sit in one row or column with equal gaps and one alignment. */
function inferLayout(f: DNode, get: Map<string, DNode>, measured: boolean): void {
	const kids = f.children.map((id) => get.get(id)!);
	if (kids.length < 2 || f.layout || kids.some((k) => k.rotation || k.type === "group")) return;
	for (const direction of ["vertical", "horizontal"] as const) {
		const v = direction === "vertical";
		const pos = (k: DNode) => (v ? k.y : k.x);
		const len = (k: DNode) => (v ? k.height : k.width);
		const cpos = (k: DNode) => (v ? k.x : k.y);
		const clen = (k: DNode) => (v ? k.width : k.height);
		// Estimated text widths can't place text along a row; measured ones can.
		const guessed = !measured && kids.some((k) => k.type === "text");
		if (!v && guessed) continue;
		const sorted = [...kids].sort((a, b) => pos(a) - pos(b));
		const gaps = sorted.slice(1).map((k, i) => pos(k) - (pos(sorted[i]) + len(sorted[i])));
		if (gaps.some((g) => g < -TOL || Math.abs(g - gaps[0]) > 1)) continue;
		const main = v ? f.height : f.width;
		const cross = v ? f.width : f.height;
		const startPad = pos(sorted[0]);
		const endPad = main - (pos(sorted.at(-1)!) + len(sorted.at(-1)!));
		if (startPad < -TOL || endPad < -TOL) continue;
		const lo = Math.min(...kids.map(cpos));
		const hi = Math.max(...kids.map((k) => cpos(k) + clen(k)));
		const same = (fn: (k: DNode) => number) => kids.every((k) => Math.abs(fn(k) - fn(kids[0])) <= 1);
		let align: LayoutAlign;
		let a: number, b: number;
		if (same(cpos)) [align, a, b] = ["start", lo, Math.max(0, cross - hi)];
		else if (same((k) => cpos(k) + clen(k)) && !guessed) [align, a, b] = ["end", Math.max(0, lo), cross - hi];
		else if (same((k) => cpos(k) + clen(k) / 2)) {
			const c = cpos(kids[0]) + clen(kids[0]) / 2;
			[align, a, b] = ["center", Math.max(0, 2 * c - cross), Math.max(0, cross - 2 * c)];
		} else continue;
		if (b < -TOL) continue;
		const gap = round(gaps.reduce((s, g) => s + g, 0) / gaps.length);
		// Ends held near both sides with far more space between, like a label and its chevron:
		// spread them out, so the row still reads right when the frame is resized.
		const spread = !v && gap > 2 * Math.max(startPad, endPad, 4);
		f.layout = {
			direction,
			gap: spread ? 0 : gap,
			padding: v ? { top: round(startPad), bottom: round(Math.max(0, endPad)), left: round(a), right: round(b) } : { left: round(startPad), right: round(Math.max(0, endPad)), top: round(a), bottom: round(b) },
			justify: spread ? "space-between" : "start",
			align,
		};
		f.children = sorted.map((k) => k.id);
		return;
	}
}

/** Icons drawn more than once become one main component, with the repeats as its instances. */
function shareIcons(root: DNode, nodes: DNode[]): void {
	const get = new Map(nodes.map((n) => [n.id, n]));
	const sigs = new Map<string, string>();
	const sig = (n: DNode): string => {
		let s = sigs.get(n.id);
		if (s !== undefined) return s;
		// Points are drawn from their own box, so compare them from its corner.
		const pb = n.points ? pathBox(n.points, !!n.closed, n.contours) : null;
		const pts = n.points ? [n.points, ...(n.contours ?? [])].map((o) => o.map((q) => [round(q.x - pb!.x), round(q.y - pb!.y), q.in ?? null, q.out ?? null])) : null;
		s = JSON.stringify([n.type, round(n.width), round(n.height), pts, n.closed ?? null, n.evenOdd ?? null, n.cornerRadius, n.fills, n.strokes, n.opacity, n.children.map((id) => {
			const c = get.get(id)!;
			return [round(c.x), round(c.y), sig(c)];
		})]);
		sigs.set(n.id, s);
		return s;
	};
	const drawn = (n: DNode) => n.type === "path";
	const hasPath = (n: DNode): boolean => drawn(n) || n.children.some((id) => hasPath(get.get(id)!));
	const hasText = (n: DNode): boolean => n.type === "text" || n.children.some((id) => hasText(get.get(id)!));
	const groups = new Map<string, DNode[]>();
	for (const n of nodes) {
		if (n === root || (n.type !== "group" && !drawn(n))) continue;
		if (n.width < 4 || n.height < 4 || n.width > 64 || n.height > 64 || !hasPath(n) || hasText(n)) continue;
		const s = sig(n);
		groups.set(s, [...(groups.get(s) ?? []), n]);
	}
	const taken = new Set<string>();
	const mark = (n: DNode) => {
		taken.add(n.id);
		for (const id of n.children) mark(get.get(id)!);
	};
	/** The layer as a frame: groups change type, a lone shape gets a frame around it. */
	const asFrame = (n: DNode): DNode => {
		if (n.type === "group") {
			n.type = "frame";
			n.clipsContent = false;
			return n;
		}
		const w = makeNode("frame", { name: n.name, x: n.x, y: n.y, width: n.width, height: n.height, fills: [], clipsContent: false });
		const parent = get.get(n.parent!)!;
		w.parent = parent.id;
		parent.children[parent.children.indexOf(n.id)] = w.id;
		w.children = [n.id];
		n.parent = w.id;
		n.x = 0;
		n.y = 0;
		nodes.splice(nodes.indexOf(n), 0, w);
		get.set(w.id, w);
		return w;
	};
	const link = (main: DNode, inst: DNode) => {
		inst.name = main.name;
		main.children.forEach((id, i) => {
			const m = get.get(id)!;
			const c = get.get(inst.children[i])!;
			c.sourceId = m.id;
			link(m, c);
		});
	};
	let count = 0;
	const found = [...groups.values()].filter((g) => g.length > 1).sort((a, b) => b[0].width * b[0].height - a[0].width * a[0].height);
	for (const list of found) {
		const free = list.filter((n) => !taken.has(n.id));
		if (free.length < 2) continue;
		free.forEach(mark);
		const main = asFrame(free[0]);
		main.isComponent = true;
		if (/^(Group|Path)( \d+)?$/.test(main.name)) main.name = `Icon ${++count}`;
		for (const other of free.slice(1)) {
			const inst = asFrame(other);
			inst.instanceOf = main.id;
			inst.sourceId = main.id;
			link(main, inst);
		}
	}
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
