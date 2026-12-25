import { CAPTURED_COLLECTION, captureTokens } from "./tokens";
import { variableHolder } from "../engine/variables";
import { differingKeys } from "../engine/components";
import { makeNode } from "../engine/document";
import { Editor } from "../engine/editor";
import { AutoLayout, DNode, DropShadow, LayoutAlign, LayoutJustify, TextAlign } from "../engine/types";
import type { CapturedNode, CapturedPage } from "./types";

/** An image or SVG in a captured page that needs saving to the vault. */
export interface CaptureAsset {
	key: string;
	kind: "url" | "svg";
	value: string;
	/** What the page calls it, for the file's name. */
	label?: string;
}

/** Everything in the page that becomes a file: image URLs and SVG markup, each once. */
export function collectAssets(page: CapturedPage, limit = 80): CaptureAsset[] {
	const out = new Map<string, CaptureAsset>();
	// A page opened from a file may use images beside it on disk; a web page may not reach into the computer's files.
	const usable = page.url.startsWith("file:") ? /^(https?:|data:image\/|file:)/ : /^(https?:|data:image\/)/;
	const add = (a: CaptureAsset) => {
		const had = out.get(a.key);
		if (!had) out.set(a.key, a);
		else had.label ??= a.label;
	};
	const visit = (n: CapturedNode) => {
		if (out.size >= limit) return;
		if (n.kind === "image" && n.src && usable.test(n.src)) add({ key: n.src, kind: "url", value: n.src, label: n.label });
		if (n.style.backgroundImage && usable.test(n.style.backgroundImage)) add({ key: n.style.backgroundImage, kind: "url", value: n.style.backgroundImage });
		if (n.kind === "svg" && n.svg) add({ key: svgKey(n.svg), kind: "svg", value: n.svg, label: n.label });
		n.children.forEach(visit);
	};
	visit(page.root);
	return [...out.values()];
}

function svgKey(markup: string): string {
	// A cheap stable hash so identical icons are saved once.
	let h = 0;
	for (let i = 0; i < markup.length; i++) h = (Math.imul(31, h) + markup.charCodeAt(i)) | 0;
	return `svg:${(h >>> 0).toString(36)}:${markup.length}`;
}

/** Reads rgb()/rgba() into #rrggbb and an opacity. */
export function parseColor(c: string | undefined): { hex: string; alpha: number } | null {
	if (!c) return null;
	const m = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)/i.exec(c);
	if (m) {
		const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
		if (a <= 0) return null;
		const hex = "#" + [m[1], m[2], m[3]].map((v) => Math.max(0, Math.min(255, Math.round(Number(v)))).toString(16).padStart(2, "0")).join("");
		return { hex, alpha: Math.round(a * 1000) / 1000 };
	}
	const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
	if (h) return { hex: h[1].length === 3 ? "#" + h[1].split("").map((x) => x + x).join("") : "#" + h[1].toLowerCase(), alpha: 1 };
	return null;
}

/** The first outer box-shadow, as a drop shadow. */
export function parseShadow(s: string | undefined): DropShadow | null {
	if (!s) return null;
	for (const part of s.split(/,(?![^(]*\))/)) {
		if (/inset/.test(part)) continue;
		const color = /(rgba?\([^)]+\)|#[0-9a-f]{3,6})/i.exec(part);
		const nums = part.replace(color?.[0] ?? "", "").trim().split(/\s+/).map(parseFloat).filter((n) => Number.isFinite(n));
		const c = parseColor(color?.[1]);
		if (!c || nums.length < 2) continue;
		return { type: "drop-shadow", color: c.hex, opacity: c.alpha, x: nums[0], y: nums[1], blur: nums[2] ?? 0, visible: true };
	}
	return null;
}

const FONT_ALIASES: Record<string, string> = { "-apple-system": "system-ui", BlinkMacSystemFont: "system-ui", "sans-serif": "system-ui", serif: "Georgia", monospace: "Menlo" };

function textAlign(a: string | undefined): TextAlign {
	return a === "center" ? "center" : a === "right" || a === "end" ? "right" : "left";
}

interface Built {
	node: DNode;
	children: Built[];
	/** Absolute page position, for working out positions relative to the parent. */
	ax: number;
	ay: number;
	style: CapturedNode["style"];
	kind: CapturedNode["kind"];
}

export interface ConvertOptions {
	/** Vault path of a saved asset, by key (image URL or SVG key). */
	assetPath(key: string): string | null;
	/** Name for the top frame. */
	name: string;
}

function rounded(v: number): number {
	return Math.round(v * 100) / 100;
}

function build(c: CapturedNode, opts: ConvertOptions): Built | null {
	const s = c.style;
	if (c.kind === "text") {
		if (!c.text) return null;
		const color = parseColor(s.color) ?? { hex: "#000000", alpha: 1 };
		const size = s.fontSize || 16;
		const lineHeight = s.lineHeight ?? size * 1.2;
		const oneLine = c.h < lineHeight * 1.6;
		const n = makeNode("text", {
			name: c.text.slice(0, 40),
			// The canvas measures text a little differently from the browser; slack keeps wrapped lines from breaking earlier.
			width: Math.max(1, rounded(c.w + (oneLine ? 0 : 2))),
			height: Math.max(1, rounded(c.h)),
			text: c.text,
			textStyle: {
				fontFamily: FONT_ALIASES[s.fontFamily ?? ""] ?? s.fontFamily ?? "system-ui",
				fontSize: size,
				fontWeight: s.fontWeight ?? 400,
				lineHeight: s.lineHeight ?? null,
				letterSpacing: s.letterSpacing ?? 0,
				align: textAlign(s.textAlign),
			},
			// Single lines grow to fit; longer text wraps at the captured width.
			textResize: oneLine ? "width" : "height",
			fills: [{ type: "solid", color: color.hex, opacity: color.alpha, visible: true }],
		});
		return { node: n, children: [], ax: c.x, ay: c.y, style: s, kind: c.kind };
	}
	if (c.w <= 0 || c.h <= 0) {
		// Zero-size wrappers: keep their children, positioned on the page.
		const kids = c.children.map((k) => build(k, opts)).filter((b): b is Built => !!b);
		if (kids.length === 1) return kids[0];
		if (!kids.length) return null;
		// Several: a group around them that neither clips nor draws, since on the page the wrapper had no box to do either.
		const x0 = Math.min(...kids.map((k) => k.ax));
		const y0 = Math.min(...kids.map((k) => k.ay));
		const x1 = Math.max(...kids.map((k) => k.ax + k.node.width));
		const y1 = Math.max(...kids.map((k) => k.ay + k.node.height));
		const g = makeNode("frame", { name: c.name, width: Math.max(1, rounded(x1 - x0)), height: Math.max(1, rounded(y1 - y0)), clipsContent: false, fills: [] });
		return { node: g, children: kids, ax: x0, ay: y0, style: { ...s, display: "block" }, kind: c.kind };
	}
	if (c.kind === "image" || c.kind === "svg") {
		const path = c.kind === "image" ? (c.src ? opts.assetPath(c.src) : null) : c.svg ? opts.assetPath(svgKey(c.svg)) : null;
		const n = makeNode("rect", {
			name: c.kind === "svg" ? `${c.name} (svg)` : c.name,
			width: Math.max(1, rounded(c.w)),
			height: Math.max(1, rounded(c.h)),
			cornerRadius: s.radius ?? 0,
			fills: path ? [{ type: "image", path, mode: c.kind === "svg" ? "fit" : (c.fit ?? "fill"), opacity: 1, visible: true }] : [{ type: "solid", color: "#e4e4ea", opacity: 1, visible: true }],
		});
		if (s.opacity !== undefined && s.opacity < 1) n.opacity = s.opacity;
		return { node: n, children: [], ax: c.x, ay: c.y, style: s, kind: c.kind };
	}
	const kids = c.children.map((k) => build(k, opts)).filter((b): b is Built => !!b);
	const bg = parseColor(s.background);
	const bgImage = s.backgroundImage ? opts.assetPath(s.backgroundImage) : null;
	const shadow = parseShadow(s.shadow);
	const border = s.borderWidth ? parseColor(s.borderColor) : null;
	const draws = !!(bg || bgImage || border || shadow);
	if (!draws && (s.opacity ?? 1) >= 1) {
		// Wrappers that draw nothing: gone if they hold one layer or none.
		if (kids.length === 0) return null;
		if (kids.length === 1 && !s.display?.includes("flex")) return kids[0];
	}
	const n = makeNode("frame", {
		name: c.name,
		width: Math.max(1, rounded(c.w)),
		height: Math.max(1, rounded(c.h)),
		cornerRadius: s.radius ?? 0,
		clipsContent: !!s.clip,
		fills: [],
	});
	if (bg) n.fills.push({ type: "solid", color: bg.hex, opacity: bg.alpha, visible: true });
	if (bgImage) n.fills.push({ type: "image", path: bgImage, mode: s.backgroundFit ?? "fill", ...(s.backgroundFit === "tile" && s.backgroundScale && Math.abs(s.backgroundScale - 1) > 0.01 ? { scale: s.backgroundScale } : {}), opacity: 1, visible: true });
	if (border) {
		const w = s.borderWidth ?? 1;
		// Borders sit inside the box; dotted ones are round dashes as long as they are wide.
		const dash = s.borderDash === "dotted" ? { style: "custom" as const, dash: [0, w * 2], cap: "round" as const } : s.borderDash === "dashed" ? { style: "dashed" as const, dash: [w * 3, w * 3] } : {};
		n.strokes = [{ color: border.hex, opacity: border.alpha, width: w, visible: true, align: "inside", ...dash }];
	}
	if (shadow) n.effects = [shadow];
	if (s.opacity !== undefined && s.opacity < 1) n.opacity = s.opacity;
	return { node: n, children: kids, ax: c.x, ay: c.y, style: s, kind: c.kind };
}

/** Positions (relative to the parent) and auto layout where it reproduces the captured layout exactly. */
function place(b: Built, parentAx: number, parentAy: number): void {
	b.node.x = rounded(b.ax - parentAx);
	b.node.y = rounded(b.ay - parentAy);
	for (const k of b.children) place(k, b.ax, b.ay);
	if (b.node.type === "frame" && b.style.display?.includes("flex")) tryAutoLayout(b);
}

const JUSTIFY: Record<string, LayoutJustify> = { normal: "start", "flex-start": "start", start: "start", left: "start", center: "center", "flex-end": "end", end: "end", right: "end", "space-between": "space-between", "space-around": "space-around" };
const ALIGN: Record<string, LayoutAlign> = { normal: "start", stretch: "start", "flex-start": "start", start: "start", baseline: "start", center: "center", "flex-end": "end", end: "end" };

/** Where children would sit under a layout, with their sizes fixed. */
export function stackPositions(w: number, h: number, layout: AutoLayout, sizes: { w: number; h: number }[]): { x: number; y: number }[] {
	const horizontal = layout.direction === "horizontal";
	const p = layout.padding;
	const innerMain = horizontal ? w - p.left - p.right : h - p.top - p.bottom;
	const innerCross = horizontal ? h - p.top - p.bottom : w - p.left - p.right;
	const mains = sizes.map((s) => (horizontal ? s.w : s.h));
	const used = mains.reduce((a, b) => a + b, 0);
	const between = layout.justify === "space-between" && sizes.length > 1;
	const around = layout.justify === "space-around" && sizes.length > 0 ? Math.max(0, (innerMain - used) / sizes.length) : null;
	const gap = between ? (innerMain - used) / (sizes.length - 1) : around ?? layout.gap;
	const free = innerMain - used - (between || around !== null ? 0 : layout.gap * Math.max(0, sizes.length - 1));
	let cursor = around !== null ? around / 2 : between || layout.justify === "start" ? 0 : layout.justify === "center" ? free / 2 : free;
	return sizes.map((s, i) => {
		const cross = horizontal ? s.h : s.w;
		const off = layout.align === "start" ? 0 : layout.align === "center" ? (innerCross - cross) / 2 : innerCross - cross;
		const pos = horizontal ? { x: p.left + cursor, y: p.top + off } : { x: p.left + off, y: p.top + cursor };
		cursor += mains[i] + gap;
		return pos;
	});
}

function tryAutoLayout(b: Built): void {
	const s = b.style;
	if (s.flexDirection !== "row" && s.flexDirection !== "column") return;
	const justify = JUSTIFY[s.justify ?? "normal"];
	const align = ALIGN[s.align ?? "normal"];
	if (!justify || !align) return;
	const horizontal = s.flexDirection === "row";
	const flow = b.children.filter((k) => k.style.position !== "absolute" && k.style.position !== "fixed");
	if (!flow.length) return;
	const n = b.node;
	const sizes = flow.map((k) => ({ w: k.node.width, h: k.node.height }));
	const actual = flow.map((k) => ({ x: k.node.x, y: k.node.y }));
	// Order along the axis must already match the source order.
	for (let i = 1; i < actual.length; i++) if ((horizontal ? actual[i].x : actual[i].y) < (horizontal ? actual[i - 1].x : actual[i - 1].y) - 0.5) return;
	const css = s.padding ?? [0, 0, 0, 0];
	const cssGap = (horizontal ? s.gap : s.rowGap) ?? 0;
	const gaps = actual.slice(1).map((a, i) => (horizontal ? a.x - (actual[i].x + sizes[i].w) : a.y - (actual[i].y + sizes[i].h)));
	const inferredGap = gaps.length ? Math.max(0, Math.round((gaps.reduce((x, y) => x + y, 0) / gaps.length) * 100) / 100) : 0;
	const minCross = Math.min(...actual.map((a) => (horizontal ? a.y : a.x)));
	const inferredPad = {
		top: horizontal ? (align === "start" ? minCross : css[0]) : actual[0].y,
		right: css[1],
		bottom: css[2],
		left: horizontal ? actual[0].x : align === "start" ? minCross : css[3],
	};
	const cssPad = { top: css[0], right: css[1], bottom: css[2], left: css[3] };
	const candidates: AutoLayout[] = [];
	for (const padding of [cssPad, inferredPad]) for (const gap of [cssGap, inferredGap]) candidates.push({ direction: horizontal ? "horizontal" : "vertical", gap, padding, justify, align });
	const match = candidates.find((l) => stackPositions(n.width, n.height, l, sizes).every((p, i) => Math.abs(p.x - actual[i].x) <= 1.5 && Math.abs(p.y - actual[i].y) <= 1.5));
	if (!match) return;
	n.layout = { ...match, padding: { top: rounded(match.padding.top), right: rounded(match.padding.right), bottom: rounded(match.padding.bottom), left: rounded(match.padding.left) } };
	n.sizing = { h: "fixed", v: "fixed" };
	const innerCross = horizontal ? n.height - match.padding.top - match.padding.bottom : n.width - match.padding.left - match.padding.right;
	for (const k of flow) {
		const cross = horizontal ? k.node.height : k.node.width;
		const fillCross = (s.align === "stretch" || s.align === "normal") && k.style.alignSelf !== "flex-start" && Math.abs(cross - innerCross) <= 1 && k.node.type !== "text";
		const fillMain = (k.style.flexGrow ?? 0) > 0 && k.node.type !== "text";
		if (fillCross || fillMain) {
			k.node.sizing = horizontal ? { h: fillMain ? "fill" : "fixed", v: fillCross ? "fill" : "fixed" } : { h: fillCross ? "fill" : "fixed", v: fillMain ? "fill" : "fixed" };
		}
		// Wrapped text keeps its captured box inside auto layout so lines do not shift.
		if (k.node.type === "text" && k.node.textResize === "height") k.node.textResize = "fixed";
	}
	for (const k of b.children) if (!flow.includes(k)) k.node.absolute = true;
}

/** A structural fingerprint: layers with the same one look alike apart from their content. */
function signature(b: Built): string {
	const n = b.node;
	const paint = n.fills.map((f) => (f.type === "solid" ? f.color : "img")).join("+");
	const self = n.type === "text" ? `t${n.textStyle?.fontSize}/${n.textStyle?.fontWeight}` : `${n.type}:${Math.round(n.width / 4)}x${Math.round(n.height / 4)}:${paint}:${n.cornerRadius}:${n.strokes.length}`;
	return `${self}[${b.children.map(signature).join(",")}]`;
}

function count(b: Built): number {
	return 1 + b.children.reduce((s, k) => s + count(k), 0);
}

/** Sibling groups that repeat the same structure: candidates for a component and its instances. */
function findRepeats(b: Built, out: Built[][]): void {
	const groups = new Map<string, Built[]>();
	for (const k of b.children) {
		if (k.node.type !== "frame" || count(k) < 3) continue;
		const sig = signature(k);
		groups.set(sig, [...(groups.get(sig) ?? []), k]);
	}
	const taken = new Set<Built>();
	for (const g of groups.values()) {
		if (g.length < 2) continue;
		out.push(g);
		g.forEach((k) => taken.add(k));
	}
	// Repeats inside a component's copies would make components of their own; skip those subtrees.
	for (const k of b.children) if (!taken.has(k)) findRepeats(k, out);
}

export interface ConvertedFrame {
	/** Root first, then the rest depth-first, with parent ids set. */
	nodes: DNode[];
	/** Groups of node ids with the same structure: the first becomes a component, the rest instances. */
	repeats: string[][];
}

/** Turns a captured page into a frame of layers. */
export function convertPage(page: CapturedPage, opts: ConvertOptions): ConvertedFrame {
	const root = build({ ...page.root, kind: "box", x: 0, y: 0, w: page.width, h: Math.max(page.height, page.root.h) }, opts);
	const frame = makeNode("frame", { name: opts.name, width: page.width, height: Math.max(1, rounded(page.height)), clipsContent: true });
	const bg = parseColor(page.background) ?? { hex: "#ffffff", alpha: 1 };
	frame.fills = [{ type: "solid", color: bg.hex, opacity: bg.alpha, visible: true }];
	const top: Built = { node: frame, children: root ? (root.node.type === "frame" && !root.node.fills.length && !root.node.strokes.length && !root.node.effects.length ? root.children : [root]) : [], ax: 0, ay: 0, style: {}, kind: "box" };
	for (const k of top.children) place(k, 0, 0);
	const repeats: Built[][] = [];
	findRepeats(top, repeats);
	const nodes: DNode[] = [];
	const flatten = (b: Built, parent: string | null) => {
		b.node.parent = parent;
		b.node.children = b.children.map((k) => k.node.id);
		nodes.push(b.node);
		for (const k of b.children) flatten(k, b.node.id);
	};
	flatten(top, null);
	return { nodes, repeats: repeats.map((g) => g.map((k) => k.node.id)) };
}

/**
 * Inserts captured frames on the page side by side, to the right of what is
 * there, as one undo step. Repeated structures become a component and
 * instances that keep their own content as overrides.
 */
/**
 * A readable component name from a captured element's name, such as
 * "div.pricing-card" giving "Pricing card"; plain tags give "Component".
 */
export function componentName(raw: string): string {
	const m = /[.#]([^.#\s]+)$/.exec(raw.trim());
	const words = (m ? m[1] : "").replace(/([a-z])([A-Z])/g, "$1 $2").split(/[-_\s]+/).filter(Boolean);
	if (!words.length) return "Component";
	const text = words.join(" ").toLowerCase();
	return text[0].toUpperCase() + text.slice(1);
}

export function insertCaptures(ed: Editor, frames: ConvertedFrame[]): string[] {
	const page = ed.page;
	const right = page.children.reduce((m, id) => {
		const b = ed.doc.worldBounds(id);
		return Math.max(m, b.x + b.width);
	}, -Infinity);
	let x = Number.isFinite(right) ? Math.round(right + 200) : 0;
	const roots: string[] = [];
	// Repeated colours, sizes and spacing become tokens the layers are bound to.
	const holder = variableHolder(ed.doc);
	const existing = holder?.variables?.find((c) => c.name === CAPTURED_COLLECTION) ?? null;
	const tokens = holder ? captureTokens(frames.flatMap((f) => f.nodes), existing) : null;
	const usedNames = new Set([...ed.doc.nodes.values()].filter((n) => n.isComponent).map((n) => n.name));
	ed.transact("Capture website", (tx) => {
		if (holder && tokens) {
			tx.mutate(holder.id, (n) => {
				const others = (n.variables ?? []).filter((c) => c.id !== tokens.id);
				n.variables = [...others, tokens];
			});
		}
		for (const f of frames) {
			const [root, ...rest] = f.nodes;
			root.x = x;
			root.y = 0;
			x += root.width + 120;
			const kids = new Map(f.nodes.map((n) => [n.id, n.children]));
			for (const n of f.nodes) n.children = [];
			tx.insert(root, page.id);
			for (const n of rest) tx.insert(n, n.parent as string);
			for (const n of f.nodes) if ((kids.get(n.id) ?? []).join() !== n.children.join()) tx.update(n.id, { children: kids.get(n.id) ?? [] });
			roots.push(root.id);
			for (const group of f.repeats) {
				const [mainId, ...others] = group;
				// Copies share the main's name, which is shown in the assets list.
				let name = componentName(ed.doc.must(mainId).name);
				for (let k = 2; usedNames.has(name); k++) name = `${componentName(ed.doc.must(mainId).name)} ${k}`;
				usedNames.add(name);
				tx.update(mainId, { isComponent: true, name });
				for (const id of others) tx.update(id, { name });
				const order = (id: string): string[] => [id, ...ed.doc.descendants(id).map((d) => d.id)];
				const mainOrder = order(mainId);
				for (const id of others) {
					const mine = order(id);
					if (mine.length !== mainOrder.length) continue;
					mine.forEach((nid, i) => tx.update(nid, { sourceId: mainOrder[i] }));
					tx.update(id, { instanceOf: mainId });
					for (const nid of mine) {
						const keys = differingKeys(ed.doc, ed.doc.must(nid));
						if (keys.length) tx.update(nid, { overrides: keys });
					}
				}
			}
		}
		ed.selection = roots;
	});
	return roots;
}
