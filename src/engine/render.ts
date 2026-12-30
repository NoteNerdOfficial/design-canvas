import { wobblyOutline } from "./wobble";
import { newCanvas } from "./canvas-el";
import { IconShape, iconFit, iconOf, iconStrokeWidth } from "./icons";
import { Doc } from "./document";
import { FrameCache } from "./frame-cache";
import { inkBounds } from "./ink";
import { Editor } from "./editor";
import { Matrix, Point, Rect, apply, applyVector, rectCorners } from "./geometry";
import { TextMeasurer, layoutNodeText, lineLeft, paintText, textTop } from "./text";
import { ImageSource, imageRect } from "./images";
import { Measure } from "./snap";
import { swapHandles } from "./swap";
import { variantButton } from "./variant-button";
import { DNode, GradientPaint, ImagePaint, InnerShadow, Paint, PathPoint, ShaderEffect, ShaderPaint, Stroke } from "./types";
import { openStroke, type StrokePart } from "./line-ends";
import { shapePath, tracePath } from "./shapes";
import { cachedBooleanArea, traceArea } from "./boolean";
import { gradientPoints, sortedStops } from "./paint";
import { ShaderSource, effectReach, isBackdropProgram, shaderBody, shaderClock, shaderRunner } from "./shader";
import { invert, multiply } from "./geometry";
import { curvePoint, flowsOf, interactionsOf, linkCurve, liveInteractions, looseCurve, triggerLabel, triggerOf, type LinkCurve } from "./prototype";
import { findVariable } from "./variables";
import { linkHandle, screenBox, visibleLinks } from "./proto-edit";
import { SIDES, hintFor, labelOf, sidePoint } from "./flow";
import { bendHandles, dragRoute, flowPluses, joinEnds } from "./flow-edit";
import { imageFillOf } from "./crop";
import { sideLines, sideRing, sideWeights, strokeAlign, strokeCap, strokeDash, strokeJoin, type Weights } from "./stroke";
import { gradientMarks } from "./gradient-edit";
import type { PenOverlay } from "./pen";

/** Marks main components, component sets and instances. */
export const COMPONENT_COLOR = "#8b5cf6";

export interface Theme {
	canvas: string;
	accent: string;
	onAccent: string;
	guide: string;
	label: string;
	handleFill: string;
}

export const DEFAULT_THEME: Theme = {
	canvas: "#f0f0f0",
	accent: "#7c5cff",
	onAccent: "#ffffff",
	guide: "#ff3d71",
	label: "#777777",
	handleFill: "#ffffff",
};

export function rgba(hex: string, alpha: number): string {
	const h = hex.replace("#", "");
	const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.padEnd(6, "0").slice(0, 6);
	const n = parseInt(full, 16);
	const r = (n >> 16) & 255;
	const g = (n >> 8) & 255;
	const b = n & 255;
	return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

export interface DrawOptions {
	measurer: TextMeasurer;
	/** Device pixels per world unit; shadows and blur are not scaled by the canvas transform. */
	scale: number;
	/** Skip the text of a node being edited in place. */
	skipTextId?: string | null;
	/** Visible world rect, to skip offscreen layers. */
	cull?: Rect | null;
	/** Decoded images for image fills. */
	images?: ImageSource | null;
	/** Programs of shader fills that come from .glsl files. */
	shaders?: ShaderSource | null;
	/** Seconds on the shader clock; leave out to draw shaders still. */
	time?: number;
	/** Called when a moving shader was drawn, so the caller draws again soon. */
	onAnimated?: () => void;
	/** Draw a mask layer's own paints (masks are otherwise not drawn). */
	asMask?: boolean;
	/** The layer whose layer effect is being drawn: draw it plainly this once. */
	plainId?: string;
	/** How far from its place a layer is drawn, while it eases there. */
	offset?: (id: string) => Point | null;
	/** Layers left out, because they are drawn above everything afterwards. */
	lifted?: ReadonlySet<string>;
}

type Ctx = CanvasRenderingContext2D;

/** The current path's fill rule: boolean shapes, and paths that ask for it, keep their holes with even-odd. */
function ruleOf(n: DNode): CanvasFillRule {
	return (n.type === "group" && n.booleanOp) || (n.type === "path" && n.evenOdd) ? "evenodd" : "nonzero";
}

/** Draws an image fill clipped to the shape that is already the current path. */
/** Repeats an image across a box, one tile of the given size after another, from the top left. */
function drawTiles(ctx: CanvasRenderingContext2D, img: HTMLImageElement, tw: number, th: number, w: number, h: number): void {
	// Past a few thousand tiles a pattern is cheaper; below it, drawing each keeps them crisp at any zoom.
	if ((w / tw) * (h / th) > 4000) {
		const pattern = ctx.createPattern(img, "repeat");
		if (!pattern) return;
		pattern.setTransform(new DOMMatrix().scale(tw / img.naturalWidth, th / img.naturalHeight));
		ctx.fillStyle = pattern;
		ctx.fillRect(0, 0, w, h);
		return;
	}
	for (let y = 0; y < h; y += th) for (let x = 0; x < w; x += tw) ctx.drawImage(img, x, y, tw, th);
}

function drawImageFill(ctx: CanvasRenderingContext2D, n: DNode, f: ImagePaint, opts: DrawOptions): void {
	const img = opts.images?.get(f.path) ?? null;
	ctx.save();
	ctx.clip(ruleOf(n));
	if (f.opacity < 1) ctx.globalAlpha *= Math.max(0, f.opacity);
	if (img && img.naturalWidth > 0) {
		const r = imageRect(img.naturalWidth, img.naturalHeight, n.width, n.height, f.mode, f.crop, f.scale);
		if (f.mode === "tile") drawTiles(ctx, img, r.width, r.height, n.width, n.height);
		else ctx.drawImage(img, r.x, r.y, r.width, r.height);
	} else if (img && img.complete && /\.svg$/i.test(f.path)) {
		// An SVG with no size of its own (a viewBox only) loads with none; it fills the layer.
		ctx.drawImage(img, 0, 0, n.width, n.height);
	} else {
		// Placeholder while loading or when the file is missing: a soft checkerboard.
		if (opts.images && !img) void opts.images.load(f.path);
		ctx.fillStyle = "#e6e6e6";
		ctx.fillRect(0, 0, n.width, n.height);
		ctx.fillStyle = "#d4d4d4";
		const step = 12;
		for (let y = 0; y < n.height; y += step) {
			for (let x = (Math.floor(y / step) % 2) * step; x < n.width; x += step * 2) ctx.fillRect(x, y, step, step);
		}
	}
	ctx.restore();
}

/**
 * A canvas gradient for the layer's box. Radial and angular ones are made
 * around the origin at a size of 1 and the canvas is turned and stretched to
 * match, so what is filled must already be the current path.
 */
export function gradientStyle(ctx: Ctx, g: GradientPaint, w: number, h: number): CanvasGradient {
	const { start, end, side } = gradientPoints(g, w, h);
	let grad: CanvasGradient;
	if (g.kind === "linear") grad = ctx.createLinearGradient(start.x, start.y, end.x, end.y);
	else {
		ctx.transform(end.x - start.x, end.y - start.y, side.x - start.x, side.y - start.y, start.x, start.y);
		grad = g.kind === "radial" ? ctx.createRadialGradient(0, 0, 0, 0, 0, 1) : ctx.createConicGradient(0, 0, 0);
	}
	for (const s of sortedStops(g.stops)) grad.addColorStop(Math.max(0, Math.min(1, s.offset)), rgba(s.color, s.opacity * g.opacity));
	return grad;
}

/** Fills the current path with a gradient. */
function fillGradient(ctx: Ctx, n: DNode, g: GradientPaint): void {
	if (n.width <= 0 || n.height <= 0) return;
	ctx.save();
	ctx.fillStyle = gradientStyle(ctx, g, n.width, n.height);
	ctx.fill(ruleOf(n));
	ctx.restore();
}

/** Fills the current path with a shader, or its colours as a gradient where it can't run. */
function fillShader(ctx: Ctx, n: DNode, f: ShaderPaint, opts: DrawOptions, index: number): void {
	const w = n.width;
	const h = n.height;
	if (w <= 0 || h <= 0) return;
	const body = shaderBody(f, opts.shaders);
	const clock = shaderClock(`${n.id}:f${index}`, f, opts.time);
	const animated = clock.moving;
	if (animated) opts.onAnimated?.();
	if (body) {
		const cap = animated ? 1024 : 2048;
		let pw = Math.max(1, Math.ceil(w * opts.scale));
		let ph = Math.max(1, Math.ceil(h * opts.scale));
		const k = Math.min(1, cap / Math.max(pw, ph));
		pw = Math.max(1, Math.round(pw * k));
		ph = Math.max(1, Math.round(ph * k));
		const out = shaderRunner.render(body, f, pw, ph, { width: w, height: h }, clock);
		if (out) {
			ctx.save();
			ctx.clip(ruleOf(n));
			ctx.globalAlpha *= Math.max(0, f.opacity);
			ctx.drawImage(out, 0, 0, w, h);
			ctx.restore();
			return;
		}
	}
	const colors = f.colors.length ? f.colors : ["#888888"];
	fillGradient(ctx, n, { type: "gradient", kind: "linear", angle: 135, opacity: f.opacity, visible: true, stops: colors.map((c, i) => ({ offset: colors.length > 1 ? i / (colors.length - 1) : 0, color: c, opacity: 1 })) });
}

/** Fills the current path with one paint. */
function fillPaint(ctx: Ctx, n: DNode, f: Paint, opts: DrawOptions, index: number): void {
	switch (f.type) {
		case "image":
			return drawImageFill(ctx, n, f, opts);
		case "gradient":
			return fillGradient(ctx, n, f);
		case "shader":
			return fillShader(ctx, n, f, opts, index);
		default:
			ctx.fillStyle = rgba(f.color, f.opacity);
			ctx.fill(ruleOf(n));
	}
}

/** Text filled with a gradient that stretches the canvas: the words are drawn on their own, then coloured in. */
let textLayer: HTMLCanvasElement | OffscreenCanvas | null = null;
function drawGradientText(ctx: Ctx, n: DNode, g: GradientPaint, opts: DrawOptions): void {
	const W = ctx.canvas.width;
	const H = ctx.canvas.height;
	if (W < 1 || H < 1 || n.width <= 0 || n.height <= 0) return;
	const layer = fitLayer((textLayer ??= layerCanvas(W, H)), W, H);
	if (!layer) return;
	layer.save();
	layer.setTransform(ctx.getTransform());
	drawText(layer, n, opts.measurer, "#000000", opts.scale);
	layer.globalCompositeOperation = "source-in";
	layer.beginPath();
	const far = Math.max(n.width, n.height) + (n.textStyle?.fontSize ?? 16) * 4;
	layer.rect(-far, -far, n.width + far * 2, n.height + far * 2);
	layer.fillStyle = gradientStyle(layer, g, n.width, n.height);
	layer.fill();
	layer.restore();
	ctx.save();
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.drawImage(layer.canvas, 0, 0);
	ctx.restore();
}

/** A text fill's style: solids and linear gradients as they are, other paints as their first colour. */
function textStyleOf(ctx: Ctx, n: DNode, f: Paint, width: number, height: number): string | CanvasGradient | null {
	if (f.type === "solid") return rgba(f.color, f.opacity);
	if (f.type === "gradient") return gradientStyle(ctx, f, width, height);
	if (f.type === "shader") return rgba(f.colors[0] ?? "#000000", f.opacity);
	return null;
}

/** Traces a layer's outline: its shape, or a boolean group's combined area. */
function outline(ctx: Ctx, doc: Doc, n: DNode): boolean {
	if (n.type === "group" && n.booleanOp) {
		traceArea(ctx, cachedBooleanArea(doc, n));
		return true;
	}
	return shapePath(ctx, n);
}

function drawText(ctx: CanvasRenderingContext2D, n: DNode, measurer: TextMeasurer, color: string | CanvasGradient, scale: number): void {
	const layout = layoutNodeText(n, measurer);
	const style = n.textStyle;
	if (!layout || !style) return;
	const boxW = n.textResize === "width" ? layout.width : n.width;
	const top = textTop(n, layout);
	if (top) ctx.translate(0, top);
	// Text too small to read is drawn as soft bars where its lines are: much faster, and looks the same.
	if (style.fontSize * scale < 3) {
		ctx.save();
		ctx.globalAlpha *= 0.35;
		ctx.fillStyle = color;
		const barH = Math.max(style.fontSize * 0.55, 1 / scale);
		for (const line of layout.lines) ctx.fillRect(lineLeft(line, style, boxW), line.y + (layout.lineHeight - barH) / 2, Math.min(line.width, boxW), barH);
		ctx.restore();
	} else paintText(ctx, layout, style, measurer, boxW, color);
	if (top) ctx.translate(0, -top);
}

/** Icons: the drawing in the first visible solid fill's colour, scaled to fit the box. */
const iconPaths = new WeakMap<IconShape, Path2D>();
function drawIcon(ctx: CanvasRenderingContext2D, n: DNode, color: string | null): void {
	const d = iconOf(n);
	if (!d) {
		// The icon isn't in this app's library: a dashed box keeps its place.
		ctx.save();
		ctx.strokeStyle = color ?? "#999999";
		ctx.globalAlpha *= 0.6;
		ctx.lineWidth = Math.max(1, Math.min(n.width, n.height) / 24);
		ctx.setLineDash([3, 3]);
		ctx.strokeRect(0.5, 0.5, Math.max(0, n.width - 1), Math.max(0, n.height - 1));
		ctx.restore();
		return;
	}
	if (!color || typeof Path2D === "undefined") return;
	const fit = iconFit(d, n.width, n.height);
	ctx.save();
	ctx.translate(fit.x, fit.y);
	ctx.scale(fit.scale, fit.scale);
	ctx.fillStyle = color;
	ctx.strokeStyle = color;
	const k = iconStrokeWidth(n, d) / (d.strokeWidth || 1);
	ctx.lineCap = d.linecap as CanvasLineCap;
	ctx.lineJoin = d.linejoin as CanvasLineJoin;
	for (const s of d.shapes) {
		let p = iconPaths.get(s);
		if (!p) iconPaths.set(s, (p = new Path2D(s.d)));
		if (s.filled) ctx.fill(p);
		if (s.stroked) {
			ctx.lineWidth = s.width * k;
			ctx.stroke(p);
		}
	}
	ctx.restore();
}

function paintShape(ctx: CanvasRenderingContext2D, doc: Doc, n: DNode, opts: DrawOptions): void {
	if (n.type === "icon") {
		for (const s of n.effects) {
			if (!s.visible || s.type !== "drop-shadow") continue;
			ctx.save();
			ctx.shadowColor = rgba(s.color, s.opacity);
			ctx.shadowBlur = s.blur * opts.scale;
			ctx.shadowOffsetX = s.x * opts.scale;
			ctx.shadowOffsetY = s.y * opts.scale;
			drawIcon(ctx, n, rgba(s.color, s.opacity));
			ctx.restore();
		}
		const solid = n.fills.filter((f) => f.visible && f.type === "solid");
		if (!solid.length) drawIcon(ctx, n, null);
		for (const f of solid) if (f.type === "solid") drawIcon(ctx, n, rgba(f.color, f.opacity));
		return;
	}
	const isText = n.type === "text";
	const hasPath = !isText && outline(ctx, doc, n);
	const shadows = n.effects.filter((e) => e.visible && e.type === "drop-shadow");
	const fills = n.fills.filter((f) => f.visible);
	const strokes = n.strokes.filter((s) => s.visible && s.width > 0);
	const rule = ruleOf(n);

	for (const s of shadows) {
		if (s.type !== "drop-shadow") continue;
		ctx.save();
		const spread = s.spread ?? 0;
		if (s.showBehind === false && hasPath && n.type !== "line") {
			// Keep the shadow outside the shape: clip to everything but it.
			const far = Math.max(n.width, n.height) * 4 + s.blur * 4 + Math.abs(s.x) + Math.abs(s.y) + Math.abs(spread) + 1000;
			outline(ctx, doc, n);
			ctx.rect(-far, -far, n.width + far * 2, n.height + far * 2);
			ctx.clip("evenodd");
		}
		// The shape casting the shadow is drawn far off the canvas and its shadow moved back, so only
		// the shadow lands here: never the shape itself, which would show through see-through fills. How far
		// counts the shape's own size, or a large one zoomed in would still reach the canvas from there.
		const m = ctx.getTransform();
		const unit = Math.hypot(m.a, m.b) || 1;
		const reach = n.width + Math.abs(spread) * 2 + (strokes[0]?.width ?? 0) * 8;
		const away = (Math.max(ctx.canvas.width, ctx.canvas.height) * 2 + s.blur * opts.scale * 4 + 1000) / unit + reach;
		ctx.shadowColor = rgba(s.color, s.opacity);
		ctx.shadowBlur = s.blur * opts.scale;
		ctx.shadowOffsetX = s.x * opts.scale + away * m.a;
		ctx.shadowOffsetY = s.y * opts.scale + away * m.b;
		ctx.translate(-away, 0);
		const solid = rgba(s.color, s.opacity);
		if (isText) {
			if (n.id !== opts.skipTextId) drawText(ctx, n, opts.measurer, solid, opts.scale);
		} else if (hasPath) {
			if (spread < 0 && n.type !== "line") scaleAbout(ctx, n, spread); // A negative spread shrinks the shape about its centre.
			outline(ctx, doc, n);
			ctx.fillStyle = solid;
			ctx.strokeStyle = solid;
			if (n.type !== "line") ctx.fill(rule);
			if (spread > 0 && n.type !== "line") {
				// A positive spread grows it by stroking the outline.
				ctx.lineJoin = "round";
				ctx.lineWidth = spread * 2;
				ctx.stroke();
			}
			const sides = strokes.length ? sideWeights(n, strokes[0]) : null;
			if (sides) ctx.fill(new Path2D(sideRing(n, strokes[0], sides)), "evenodd");
			else if (strokes.length) {
				const grow = Math.max(0, spread) * 2;
				const parts = openStroke(n, strokes[0]);
				if (parts) drawParts(ctx, parts, strokes[0].width + grow);
				else {
					ctx.lineWidth = strokes[0].width + grow;
					ctx.stroke();
				}
			}
		}
		ctx.restore();
	}
	// The path isn't part of the saved state: trace the shape again for the fills.
	if (shadows.length && hasPath) outline(ctx, doc, n);

	if (isText) {
		if (n.id === opts.skipTextId) return;
		for (const f of fills) {
			if (f.type === "gradient" && f.kind !== "linear") {
				drawGradientText(ctx, n, f, opts);
				continue;
			}
			const style = textStyleOf(ctx, n, f, n.width, n.height);
			if (style) drawText(ctx, n, opts.measurer, style, opts.scale);
		}
		return;
	}
	if (!hasPath) return;
	if (n.type !== "line") for (const f of fills) fillPaint(ctx, n, f, opts, n.fills.indexOf(f));
	if (n.type !== "line") for (const e of n.effects) if (e.visible && e.type === "inner-shadow") innerShadow(ctx, doc, n, e, opts);
}

/** Scales the canvas about the layer's centre so its box grows by d on every side (shrinks, for d below 0). */
function scaleAbout(ctx: Ctx, n: DNode, d: number): void {
	const cx = n.width / 2;
	const cy = n.height / 2;
	const sx = n.width > 0 ? Math.max(0, (n.width + d * 2) / n.width) : 1;
	const sy = n.height > 0 ? Math.max(0, (n.height + d * 2) / n.height) : 1;
	ctx.translate(cx, cy);
	ctx.scale(sx, sy);
	ctx.translate(-cx, -cy);
}

/**
 * An inner shadow: inside the shape, fills everything outside a copy of the
 * shape (moved by the offset, shrunk by the spread) and lets its shadow fall
 * inward. Only the shadow shows; the fill itself lands outside the clip.
 */
function innerShadow(ctx: Ctx, doc: Doc, n: DNode, e: InnerShadow, opts: DrawOptions): void {
	ctx.save();
	outline(ctx, doc, n);
	ctx.clip(ruleOf(n));
	const far = Math.max(n.width, n.height) * 4 + e.blur * 4 + 1000;
	// Move the hole far off, and the shadow back by the same amount: only the shadow is drawn where the shape is.
	const m = ctx.getTransform();
	const away = far * 2;
	ctx.shadowColor = rgba(e.color, e.opacity);
	ctx.shadowBlur = e.blur * opts.scale;
	const dx = (e.x + away) * m.a + e.y * m.c;
	const dy = (e.x + away) * m.b + e.y * m.d;
	ctx.shadowOffsetX = dx;
	ctx.shadowOffsetY = dy;
	ctx.translate(-away, 0);
	ctx.save();
	scaleAbout(ctx, n, -(e.spread ?? 0));
	outline(ctx, doc, n);
	ctx.restore();
	ctx.rect(-far, -far, n.width + far * 2, n.height + far * 2);
	ctx.fillStyle = "#000000";
	ctx.fill("evenodd");
	ctx.restore();
}

/**
 * A background blur, with the canvas in the layer's own space: blurs what is
 * already drawn under the layer, inside its shape.
 */
function backgroundBlur(ctx: Ctx, doc: Doc, n: DNode, radius: number, opts: DrawOptions): void {
	if (radius <= 0 || !("canvas" in ctx)) return;
	const m = ctx.getTransform();
	const corners = [m.transformPoint(new DOMPoint(0, 0)), m.transformPoint(new DOMPoint(n.width, 0)), m.transformPoint(new DOMPoint(0, n.height)), m.transformPoint(new DOMPoint(n.width, n.height))];
	const r = radius * opts.scale;
	const W = ctx.canvas.width;
	const H = ctx.canvas.height;
	const x0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.x)) - r * 2));
	const y0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.y)) - r * 2));
	const x1 = Math.min(W, Math.ceil(Math.max(...corners.map((p) => p.x)) + r * 2));
	const y1 = Math.min(H, Math.ceil(Math.max(...corners.map((p) => p.y)) + r * 2));
	if (x1 <= x0 || y1 <= y0) return;
	ctx.save();
	outline(ctx, doc, n) || ctx.rect(0, 0, n.width, n.height);
	ctx.clip(ruleOf(n));
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.filter = `blur(${r}px)`;
	ctx.globalAlpha = 1;
	ctx.globalCompositeOperation = "source-over";
	ctx.drawImage(ctx.canvas, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
	ctx.restore();
}

/** Draws a stroke with a weight for each side. */
function strokeSides(ctx: Ctx, n: DNode, s: Stroke, sides: Weights): void {
	const ring = new Path2D(sideRing(n, s, sides));
	const dash = strokeDash(s);
	ctx.save();
	if (!dash) {
		ctx.fillStyle = rgba(s.color, s.opacity);
		ctx.fill(ring, "evenodd");
	} else {
		// Dashes run along the sides, twice as wide where only half is kept.
		ctx.clip(ring, "evenodd");
		ctx.lineJoin = strokeJoin(n, s);
		ctx.lineCap = strokeCap(n, s);
		ctx.setLineDash(dash);
		ctx.strokeStyle = rgba(s.color, s.opacity);
		for (const l of sideLines(n, sides)) {
			ctx.lineWidth = strokeAlign(n, s) === "center" ? l.width : l.width * 2;
			ctx.stroke(new Path2D(l.d));
		}
	}
	ctx.restore();
}

/** Draws a line and its heads in the canvas's stroke and fill colours. */
function drawParts(ctx: Ctx, parts: StrokePart[], width: number): void {
	for (const p of parts) {
		const path = new Path2D(p.d);
		if (p.paint === "fill") {
			ctx.fill(path);
			continue;
		}
		ctx.lineJoin = p.join;
		ctx.lineCap = p.cap;
		ctx.setLineDash(p.dash ?? []);
		ctx.lineWidth = width;
		ctx.stroke(path);
	}
}

/** Draws a line with heads, or with ends that differ. */
function strokeOpen(ctx: Ctx, s: Stroke, parts: StrokePart[]): void {
	const W = ctx.canvas.width;
	const H = ctx.canvas.height;
	// The parts overlap, so a see-through stroke is drawn solid on its own and laid down as one.
	const layer = s.opacity < 1 && parts.length > 1 ? fitLayer((textLayer ??= layerCanvas(W, H)), W, H) : null;
	const to = layer ?? ctx;
	to.save();
	if (layer) layer.setTransform(ctx.getTransform());
	to.strokeStyle = to.fillStyle = rgba(s.color, layer ? 1 : s.opacity);
	drawParts(to, parts, s.width);
	to.restore();
	if (!layer) return;
	ctx.save();
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.globalAlpha *= s.opacity;
	ctx.drawImage(layer.canvas, 0, 0);
	ctx.restore();
}

function strokeShape(ctx: CanvasRenderingContext2D, doc: Doc, n: DNode): void {
	const strokes = n.strokes.filter((s) => s.visible && s.width > 0);
	if (!strokes.length || n.type === "text" || (n.type === "group" && !n.booleanOp)) return;
	for (const s of strokes) {
		const sides = sideWeights(n, s);
		if (sides) {
			strokeSides(ctx, n, s, sides);
			continue;
		}
		const parts = openStroke(n, s);
		if (parts) {
			strokeOpen(ctx, s, parts);
			continue;
		}
		const hand = wobblyOutline(n, s);
		if (hand) {
			ctx.save();
			ctx.lineJoin = "round";
			ctx.lineCap = strokeDash(s) ? strokeCap(n, s) : "round";
			ctx.setLineDash(strokeDash(s) ?? []);
			ctx.strokeStyle = rgba(s.color, s.opacity);
			ctx.lineWidth = s.width;
			ctx.stroke(new Path2D(hand));
			ctx.restore();
			continue;
		}
		if (!outline(ctx, doc, n)) return;
		ctx.save();
		const align = strokeAlign(n, s);
		if (align !== "center") {
			// Inside or outside: draw it twice as wide, centred, and keep only the half on that side.
			if (align === "outside") {
				const far = Math.max(n.width, n.height) * 4 + s.width * 4 + 1000;
				ctx.rect(-far, -far, n.width + far * 2, n.height + far * 2);
				ctx.clip("evenodd");
			} else ctx.clip(ruleOf(n));
			outline(ctx, doc, n);
		}
		ctx.lineJoin = strokeJoin(n, s);
		ctx.lineCap = strokeCap(n, s);
		ctx.setLineDash(strokeDash(s) ?? []);
		ctx.strokeStyle = rgba(s.color, s.opacity);
		ctx.lineWidth = align === "center" ? s.width : s.width * 2;
		ctx.stroke();
		ctx.restore();
	}
}

/** Offscreen layers for masks, one pair per nesting level. */
const maskLayers: { content: HTMLCanvasElement | OffscreenCanvas; mask: HTMLCanvasElement | OffscreenCanvas }[] = [];
let maskDepth = 0;

function layerCanvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
	if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
	const c = newCanvas();
	c.width = w;
	c.height = h;
	return c;
}

function fitLayer(c: HTMLCanvasElement | OffscreenCanvas, w: number, h: number): Ctx | null {
	if (c.width !== w || c.height !== h) {
		c.width = w;
		c.height = h;
	}
	const x = c.getContext("2d") as Ctx | null;
	if (!x) return null;
	x.setTransform(1, 0, 0, 1, 0, 0);
	x.globalCompositeOperation = "source-over";
	x.globalAlpha = 1;
	x.filter = "none";
	x.clearRect(0, 0, w, h);
	return x;
}

/** Draws layers so they show only where the mask layer is opaque. */
function drawMasked(ctx: Ctx, doc: Doc, mask: DNode, ids: string[], opts: DrawOptions): void {
	if (!ids.length) return;
	const W = ctx.canvas.width;
	const H = ctx.canvas.height;
	if (W < 1 || H < 1 || maskDepth > 6) {
		for (const id of ids) drawNode(ctx, doc, id, opts);
		return;
	}
	const pair = (maskLayers[maskDepth] ??= { content: layerCanvas(W, H), mask: layerCanvas(W, H) });
	const content = fitLayer(pair.content, W, H);
	const alpha = fitLayer(pair.mask, W, H);
	if (!content || !alpha) return;
	const t = ctx.getTransform();
	maskDepth++;
	try {
		content.setTransform(t);
		for (const id of ids) drawNode(content, doc, id, opts);
		alpha.setTransform(t);
		drawNode(alpha, doc, mask.id, { ...opts, asMask: true });
	} finally {
		maskDepth--;
	}
	content.setTransform(1, 0, 0, 1, 0, 0);
	content.globalCompositeOperation = "destination-in";
	content.drawImage(pair.mask, 0, 0);
	ctx.save();
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.drawImage(pair.content, 0, 0);
	ctx.restore();
}

/** Draws children in order; a mask child masks the siblings above it, up to the next mask. */
function drawChildren(ctx: Ctx, doc: Doc, ids: string[], opts: DrawOptions): void {
	for (let i = 0; i < ids.length; i++) {
		const c = doc.get(ids[i]);
		if (c?.isMask && c.visible) {
			let j = i + 1;
			while (j < ids.length && !doc.get(ids[j])?.isMask) j++;
			drawMasked(ctx, doc, c, ids.slice(i + 1, j), opts);
			i = j - 1;
			continue;
		}
		drawNode(ctx, doc, ids[i], opts);
	}
}

/** Offscreen canvases for shader effects, one pair per nesting level. */
const effectLayers: { image: HTMLCanvasElement; backdrop: HTMLCanvasElement }[] = [];
let effectDepth = 0;

function pageCanvas(): HTMLCanvasElement {
	return newCanvas();
}

function fitCanvas(c: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D | null {
	if (c.width !== w || c.height !== h) {
		c.width = w;
		c.height = h;
	}
	const x = c.getContext("2d");
	if (!x) return null;
	x.setTransform(1, 0, 0, 1, 0, 0);
	x.globalCompositeOperation = "source-over";
	x.globalAlpha = 1;
	x.filter = "none";
	x.clearRect(0, 0, w, h);
	return x;
}

/** A layer's visible shader effects, split into the one that reworks the layer and the one that reworks its backdrop. */
function shaderEffects(n: DNode, opts: DrawOptions): { layer: [ShaderEffect, number, string] | null; backdrop: [ShaderEffect, number, string] | null } {
	let layer: [ShaderEffect, number, string] | null = null;
	let backdrop: [ShaderEffect, number, string] | null = null;
	n.effects.forEach((e, i) => {
		if (e.type !== "shader" || !e.visible) return;
		const body = shaderBody(e, opts.shaders);
		if (!body) return;
		if (isBackdropProgram(body)) backdrop ??= [e, i, body];
		else layer ??= [e, i, body];
	});
	return { layer, backdrop };
}

/** Device pixels per design pixel for a transform, and the size of a box in it, kept under a cap. */
function pixelBox(m: DOMMatrix, w: number, h: number, cap: number): { pw: number; ph: number } {
	const s = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
	let pw = Math.max(1, Math.ceil(w * s));
	let ph = Math.max(1, Math.ceil(h * s));
	const k = Math.min(1, cap / Math.max(pw, ph));
	pw = Math.max(1, Math.round(pw * k));
	ph = Math.max(1, Math.round(ph * k));
	return { pw, ph };
}

/**
 * A layer effect: draws the layer (children included) into a canvas of its
 * own box plus the effect's reach, runs the program over it, and draws the
 * result where the layer is. The canvas is in the parent's space.
 */
function drawLayerEffect(ctx: Ctx, doc: Doc, n: DNode, [e, index, body]: [ShaderEffect, number, string], opts: DrawOptions): void {
	const reach = effectReach(e);
	const W = n.width + reach * 2;
	const H = n.height + reach * 2;
	const L = doc.localMatrix(n);
	const plain = () => drawNode(ctx, doc, n.id, { ...opts, plainId: n.id });
	if (W <= 0 || H <= 0 || effectDepth > 4 || typeof document === "undefined") return plain();
	const clock = shaderClock(`${n.id}:e${index}`, e, opts.time);
	if (clock.moving) opts.onAnimated?.();
	const full = ctx.getTransform().multiply(new DOMMatrix(L));
	const { pw, ph } = pixelBox(full, W, H, clock.moving ? 1400 : 2400);
	const pair = (effectLayers[effectDepth] ??= { image: pageCanvas(), backdrop: pageCanvas() });
	const ic = fitCanvas(pair.image, pw, ph);
	if (!ic) return plain();
	const sx = pw / W;
	const sy = ph / H;
	// Local (x, y) lands at ((x + reach) × sx, (y + reach) × sy); drawNode applies the layer's own transform, so undo it first.
	const m = multiply([sx, 0, 0, sy, reach * sx, reach * sy], invert(L));
	ic.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
	effectDepth++;
	try {
		drawNode(ic, doc, n.id, { ...opts, plainId: n.id, cull: null, scale: Math.sqrt(sx * sy) });
	} finally {
		effectDepth--;
	}
	const out = shaderRunner.render(body, e, pw, ph, { width: W, height: H }, clock, { image: pair.image });
	ctx.save();
	ctx.transform(L[0], L[1], L[2], L[3], L[4], L[5]);
	if (n.blendMode && n.blendMode !== "normal") ctx.globalCompositeOperation = n.blendMode;
	ctx.drawImage(out ?? pair.image, -reach, -reach, W, H);
	ctx.restore();
}

/**
 * A backdrop effect, with the canvas in the layer's own space: reads what is
 * already drawn under the layer, runs the program over it inside the layer's
 * shape, and draws the result there, under the layer's own paint.
 */
function drawBackdropEffect(ctx: Ctx, doc: Doc, n: DNode, [e, index, body]: [ShaderEffect, number, string], opts: DrawOptions): void {
	const W = n.width;
	const H = n.height;
	if (W <= 0 || H <= 0 || typeof document === "undefined") return;
	const clock = shaderClock(`${n.id}:e${index}`, e, opts.time);
	if (clock.moving) opts.onAnimated?.();
	const M = ctx.getTransform();
	const { pw, ph } = pixelBox(M, W, H, clock.moving ? 1400 : 2400);
	const pair = (effectLayers[effectDepth] ??= { image: pageCanvas(), backdrop: pageCanvas() });
	const sil = fitCanvas(pair.image, pw, ph);
	const back = fitCanvas(pair.backdrop, pw, ph);
	if (!sil || !back) return;
	const sx = pw / W;
	const sy = ph / H;
	// The layer's shape, in white, tells the program where the layer is.
	sil.setTransform(sx, 0, 0, sy, 0, 0);
	sil.fillStyle = "#ffffff";
	if (outline(sil, doc, n)) sil.fill(ruleOf(n));
	else sil.fillRect(0, 0, W, H);
	// What is behind, mapped from the canvas's pixels into the layer's box.
	const toBox = new DOMMatrix([sx, 0, 0, sy, 0, 0]).multiply(M.inverse());
	back.setTransform(toBox);
	back.drawImage(ctx.canvas, 0, 0);
	const out = shaderRunner.render(body, e, pw, ph, { width: W, height: H }, clock, { image: pair.image, backdrop: pair.backdrop });
	if (out) ctx.drawImage(out, 0, 0, W, H);
}

/** Draws a node and its children with the canvas already in the parent's space. */
export function drawNode(ctx: CanvasRenderingContext2D, doc: Doc, id: string, opts: DrawOptions): void {
	const n = doc.get(id);
	if (!n || !n.visible || opts.lifted?.has(id)) return;
	// A mask shapes the layers above it and isn't drawn itself.
	if (n.isMask && !opts.asMask) return;
	if (opts.cull && n.type !== "page" && n.parent === doc.pageOf(id)?.id) {
		const b = inkBounds(doc, id);
		const c = opts.cull;
		if (b.x > c.x + c.width || b.y > c.y + c.height || b.x + b.width < c.x || b.y + b.height < c.y) return;
	}
	const fx = n.effects.length ? shaderEffects(n, opts) : { layer: null, backdrop: null };
	if (fx.layer && opts.plainId !== n.id) return drawLayerEffect(ctx, doc, n, fx.layer, opts);
	const inner = opts.asMask || opts.plainId ? { ...opts, asMask: false, plainId: undefined } : opts;
	ctx.save();
	if (n.type !== "page") {
		const o = opts.offset?.(id);
		if (o) ctx.translate(o.x, o.y);
		const m = doc.localMatrix(n);
		ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
	}
	if (n.opacity < 1) ctx.globalAlpha *= Math.max(0, n.opacity);
	if (n.blendMode && n.blendMode !== "normal") ctx.globalCompositeOperation = n.blendMode;
	const blur = n.effects.find((e) => e.visible && e.type === "layer-blur");
	if (blur && blur.type === "layer-blur" && blur.radius > 0) ctx.filter = `blur(${blur.radius * opts.scale}px)`;

	for (const e of n.effects) {
		if (!e.visible || e.type !== "background-blur") continue;
		ctx.save();
		ctx.filter = "none";
		backgroundBlur(ctx, doc, n, e.radius, inner);
		ctx.restore();
	}
	if (fx.backdrop) {
		ctx.save();
		ctx.filter = "none";
		drawBackdropEffect(ctx, doc, n, fx.backdrop, inner);
		ctx.restore();
	}
	paintShape(ctx, doc, n, inner);

	// A boolean group's children only lend their shapes.
	if (n.children.length && !(n.type === "group" && n.booleanOp)) {
		ctx.save();
		if (n.type === "frame" && n.clipsContent) {
			shapePath(ctx, n);
			ctx.clip();
		}
		drawChildren(ctx, doc, n.children, inner);
		ctx.restore();
	}
	strokeShape(ctx, doc, n);
	ctx.restore();
}

export type HandleKind = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "end0" | "end1";

export interface Handle {
	kind: HandleKind;
	/** Screen position. */
	p: Point;
	/** Direction in the box's own axes: -1, 0 or 1. */
	hx: number;
	hy: number;
}

/** The selection box in screen space: a rotated box for one node, else the union. */
export interface SelectionBox {
	corners: Point[];
	/** World rotation in degrees. */
	rotation: number;
	single: DNode | null;
	isLine: boolean;
}

/** A layer's world matrix where it is drawn: its own, or on the way there while it eases into place. */
function drawnMatrix(editor: Editor, id: string): Matrix {
	const m = editor.doc.worldMatrix(id);
	const o = editor.motion.offset(id);
	const parent = o ? editor.doc.get(id)?.parent : null;
	if (!o || !parent) return m;
	const v = applyVector(editor.doc.worldMatrix(parent), o);
	return [m[0], m[1], m[2], m[3], m[4] + v.x, m[5] + v.y];
}

export function selectionBox(editor: Editor): SelectionBox | null {
	const ids = editor.topSelection();
	if (!ids.length) return null;
	if (ids.length === 1) {
		const n = editor.doc.must(ids[0]);
		// A connector runs between what it joins: it has ends to move, not a size.
		if (n.join) return null;
		const m = drawnMatrix(editor, n.id);
		if (n.type === "line") {
			const a = editor.worldToScreen(apply(m, { x: 0, y: 0 }));
			const b = editor.worldToScreen(apply(m, { x: n.width, y: 0 }));
			return { corners: [a, b, b, a], rotation: (Math.atan2(m[1], m[0]) * 180) / Math.PI, single: n, isLine: true };
		}
		const corners = rectCorners({ x: 0, y: 0, width: n.width, height: n.height }).map((p) => editor.worldToScreen(apply(m, p)));
		return { corners, rotation: (Math.atan2(m[1], m[0]) * 180) / Math.PI, single: n, isLine: false };
	}
	const b = editor.selectionBounds();
	if (!b) return null;
	return { corners: rectCorners(b).map((p) => editor.worldToScreen(p)), rotation: 0, single: null, isLine: false };
}

export function selectionHandles(box: SelectionBox): Handle[] {
	const [tl, tr, br, bl] = box.corners;
	if (box.isLine) {
		return [
			{ kind: "end0", p: tl, hx: -1, hy: 0 },
			{ kind: "end1", p: tr, hx: 1, hy: 0 },
		];
	}
	const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
	const w = Math.hypot(tr.x - tl.x, tr.y - tl.y);
	const h = Math.hypot(bl.x - tl.x, bl.y - tl.y);
	const handles: Handle[] = [
		{ kind: "nw", p: tl, hx: -1, hy: -1 },
		{ kind: "ne", p: tr, hx: 1, hy: -1 },
		{ kind: "se", p: br, hx: 1, hy: 1 },
		{ kind: "sw", p: bl, hx: -1, hy: 1 },
	];
	// Edge handles crowd small boxes; their edges stay draggable anyway.
	if (w > 24) handles.push({ kind: "n", p: mid(tl, tr), hx: 0, hy: -1 }, { kind: "s", p: mid(bl, br), hx: 0, hy: 1 });
	if (h > 24) handles.push({ kind: "e", p: mid(tr, br), hx: 1, hy: 0 }, { kind: "w", p: mid(tl, bl), hx: -1, hy: 0 });
	return handles;
}

/** The marks after frame names. */
const MARK_FONT = "600 10px system-ui, -apple-system, sans-serif";
const NOTE = "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z M14 2v4a2 2 0 0 0 2 2h4 M16 13H8 M16 17H8";
const SCALES = "M16 16l3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z M2 16l3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z M7 21h10 M12 3v18 M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2";

export class Renderer {
	readonly ctx: CanvasRenderingContext2D;
	theme: Theme = DEFAULT_THEME;
	/** Top-level frames with decision notes, and how many: a small mark after the frame's name. */
	frameBadges = new Map<string, number>();
	/** How many notes are behind each top-level layer. */
	frameLinks = new Map<string, number>();
	/** Told when the marks on the canvas come or go. */
	onMarks: (() => void) | null = null;
	private marksDrawn = "";
	private dpr = 1;
	private frame = 0;
	readonly cache = new FrameCache();
	/** When the camera last moved; bitmaps from another zoom are stretched until it settles. */
	private cameraKey = "";
	private cameraMoved = 0;
	private settleTimer = 0;
	private animTimer = 0;

	constructor(readonly canvas: HTMLCanvasElement, readonly editor: Editor) {
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("Canvas 2D is not available");
		this.ctx = ctx;
	}

	resize(width: number, height: number, dpr: number): void {
		this.dpr = dpr;
		this.canvas.width = Math.max(1, Math.round(width * dpr));
		this.canvas.height = Math.max(1, Math.round(height * dpr));
		this.editor.viewport = { width, height };
		this.draw();
	}

	/** Something other than a moving shader asked for the next drawing, and when that last was so. */
	private asked = false;
	private askedAt = 0;

	/** Draws on the next animation frame, at most once per frame. */
	schedule(motionOnly = false): void {
		if (!motionOnly) this.asked = true;
		if (this.frame) return;
		this.frame = window.requestAnimationFrame(() => {
			this.frame = 0;
			this.draw();
		});
	}

	dispose(): void {
		if (this.frame) window.cancelAnimationFrame(this.frame);
		window.clearTimeout(this.settleTimer);
		window.clearTimeout(this.animTimer);
		this.cache.clear();
	}

	draw(): void {
		const { ctx, editor, dpr } = this;
		const cam = editor.camera;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.fillStyle = editor.canvasColor();
		ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

		ctx.setTransform(dpr * cam.zoom, 0, 0, dpr * cam.zoom, dpr * cam.x, dpr * cam.y);
		const tl = editor.screenToWorld({ x: 0, y: 0 });
		const cull = { x: tl.x, y: tl.y, width: editor.viewport.width / cam.zoom, height: editor.viewport.height / cam.zoom };
		this.drawPage(cull);

		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		if (editor.grid.show) this.drawLayoutGrid();
		if (editor.showPixelGrid) this.drawPixelGrid();
		this.drawOverlay();
	}

	/**
	 * Draws the page's layers with the canvas in world space: top-level frames
	 * from cached bitmaps where possible, the rest directly.
	 */
	private drawPage(cull: Rect): void {
		const { ctx, editor, dpr } = this;
		const doc = editor.doc;
		const cam = editor.camera;
		const scale = dpr * cam.zoom;
		if (doc.allDirty) {
			this.cache.clear();
			doc.allDirty = false;
		} else if (doc.dirty.size) {
			// Held layers aren't in their frame's bitmap, so moving one leaves it as it is.
			const lifted = editor.motion.lifted;
			const apart = (id: string) => lifted.size > 0 && [id, ...doc.ancestors(id).map((a) => a.id)].some((a) => lifted.has(a) && doc.get(a)?.parent !== editor.pageId);
			this.cache.invalidate(doc, [...doc.dirty].filter((id) => !doc.get(id) || !apart(id)));
		}
		doc.dirty.clear();
		const motion = editor.motion;
		const restack = motion.step();
		if (restack.length) this.cache.invalidate(doc, restack);
		const gliding = motion.active;
		const key = `${cam.zoom}`;
		const now = performance.now();
		if (key !== this.cameraKey) {
			this.cameraKey = key;
			this.cameraMoved = now;
		}
		const zooming = now - this.cameraMoved < 180;
		if (this.asked) this.askedAt = now;
		this.asked = false;
		const busy = now - this.askedAt < 250;
		let animated = false;
		const opts: DrawOptions = {
			measurer: editor.measurer,
			scale,
			skipTextId: editor.editingTextId,
			cull,
			images: editor.images,
			shaders: editor.shaders,
			time: editor.animateShaders ? now / 1000 : undefined,
			onAnimated: () => (animated = true),
			...(gliding ? { offset: (id: string) => motion.offset(id) } : {}),
			...(motion.lifted.size ? { lifted: motion.lifted } : {}),
		};
		const editingTop = editor.editingTextId ? doc.ancestors(editor.editingTextId).find((a) => a.parent === editor.pageId)?.id ?? editor.editingTextId : null;
		let stale = false;
		const page = doc.must(editor.pageId);
		const drawTop = (id: string, opts: DrawOptions, whole: boolean): void => {
			const n = doc.get(id);
			if (!n || !n.visible || opts.lifted?.has(id) || editor.flowHidden(n)) return;
			// A frame with layers on the move changes every frame, so a bitmap of it would be wasted.
			const cacheable = whole && id !== editingTop && this.cache.cacheable(doc, n);
			const b = cacheable ? this.cache.bounds(doc, n) : inkBounds(doc, id);
			if (b.x > cull.x + cull.width || b.y > cull.y + cull.height || b.x + b.width < cull.x || b.y + b.height < cull.y) return;
			if (cacheable) {
				// The bitmap holds the layer as drawn alone; its blend mode applies when it lands on the page.
				const blend = n.blendMode && n.blendMode !== "normal" ? n.blendMode : null;
				if (blend) {
					ctx.save();
					ctx.globalCompositeOperation = blend;
				}
				const r = this.cache.draw(ctx, doc, n, scale, opts, !zooming, busy);
				if (blend) ctx.restore();
				if (r === "stale") stale = true;
				if (r !== "direct") return;
			}
			drawNode(ctx, doc, id, opts);
		};
		const moving = new Set(gliding ? page.children.filter((id) => motion.moving(doc, id)) : []);
		for (const id of page.children) drawTop(id, opts, !moving.has(id));
		if (motion.lifted.size) this.drawLifted(opts, (id, o) => drawTop(id, o, true));
		if (gliding) this.schedule();
		// Moving shaders: draw again on the next frame, about 30 times a second.
		if (animated && this.canvas.offsetParent !== null) {
			window.clearTimeout(this.animTimer);
			this.animTimer = window.setTimeout(() => this.schedule(true), 33);
		}
		// Once zooming stops, draw again with sharp bitmaps.
		if (stale) {
			window.clearTimeout(this.settleTimer);
			this.settleTimer = window.setTimeout(() => this.schedule(), 200);
		}
	}

	/** The place kept open for the layers being dragged, then the layers themselves above everything. */
	private drawLifted(opts: DrawOptions, drawTop: (id: string, opts: DrawOptions) => void): void {
		const { ctx, editor, theme } = this;
		const doc = editor.doc;
		const slot = editor.slot;
		const frame = slot ? doc.get(slot.frame) : undefined;
		if (slot?.at && frame) {
			const m = doc.worldMatrix(frame.id);
			const { x, y, width, height } = slot.at;
			ctx.save();
			ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
			ctx.beginPath();
			ctx.roundRect(x, y, width, height, Math.min(doc.get([...editor.motion.lifted][0])?.cornerRadius ?? 0, width / 2, height / 2));
			ctx.fillStyle = theme.accent;
			ctx.globalAlpha = 0.12;
			ctx.fill();
			ctx.restore();
		}
		const above = { ...opts, lifted: undefined };
		const order = editor.inPaintOrder([...editor.motion.lifted].filter((id) => doc.get(id)));
		for (const id of order) {
			const parent = doc.must(id).parent;
			if (parent === editor.pageId) {
				drawTop(id, above);
				continue;
			}
			const m = doc.worldMatrix(parent as string);
			ctx.save();
			ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
			drawNode(ctx, doc, id, above);
			ctx.restore();
		}
	}

	/** The layout grid: a line every grid step, and a stronger one every eight; hidden when too dense to read. */
	private drawLayoutGrid(): void {
		const { ctx, editor } = this;
		const size = Math.max(1, editor.grid.size);
		const z = editor.camera.zoom;
		let step = size;
		while (step * z < 6) step *= 2;
		const tl = editor.screenToWorld({ x: 0, y: 0 });
		const br = editor.screenToWorld({ x: editor.viewport.width, y: editor.viewport.height });
		const major = size * 8;
		const lines = (strong: boolean) => {
			ctx.beginPath();
			for (let x = Math.floor(tl.x / step) * step; x <= br.x; x += step) {
				if ((Math.abs(x % major) < 1e-6) !== strong) continue;
				const sx = Math.round(editor.worldToScreen({ x, y: 0 }).x) + 0.5;
				ctx.moveTo(sx, 0);
				ctx.lineTo(sx, editor.viewport.height);
			}
			for (let y = Math.floor(tl.y / step) * step; y <= br.y; y += step) {
				if ((Math.abs(y % major) < 1e-6) !== strong) continue;
				const sy = Math.round(editor.worldToScreen({ x: 0, y }).y) + 0.5;
				ctx.moveTo(0, sy);
				ctx.lineTo(editor.viewport.width, sy);
			}
			ctx.stroke();
		};
		ctx.save();
		ctx.lineWidth = 1;
		ctx.strokeStyle = "rgba(128, 128, 128, 0.14)";
		lines(false);
		ctx.strokeStyle = "rgba(128, 128, 128, 0.28)";
		lines(true);
		ctx.restore();
	}

	private drawPixelGrid(): void {
		const { ctx, editor } = this;
		const z = editor.camera.zoom;
		if (z < 8) return;
		const tl = editor.screenToWorld({ x: 0, y: 0 });
		const br = editor.screenToWorld({ x: editor.viewport.width, y: editor.viewport.height });
		ctx.save();
		ctx.strokeStyle = "rgba(128, 128, 128, 0.18)";
		ctx.lineWidth = 1;
		ctx.beginPath();
		for (let x = Math.floor(tl.x); x <= br.x; x++) {
			const sx = Math.round(editor.worldToScreen({ x, y: 0 }).x) + 0.5;
			ctx.moveTo(sx, 0);
			ctx.lineTo(sx, editor.viewport.height);
		}
		for (let y = Math.floor(tl.y); y <= br.y; y++) {
			const sy = Math.round(editor.worldToScreen({ x: 0, y }).y) + 0.5;
			ctx.moveTo(0, sy);
			ctx.lineTo(editor.viewport.width, sy);
		}
		ctx.stroke();
		ctx.restore();
	}

	private polygon(points: Point[]): void {
		const { ctx } = this;
		ctx.beginPath();
		points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
		ctx.closePath();
	}

	/** The pen's path, its points and the active point's handles, in screen space. */
	private drawPen(pen: PenOverlay): void {
		const { ctx, editor, theme } = this;
		const s = (p: Point) => editor.worldToScreen(p);
		const toScreen = (p: PathPoint) => {
			const q: PathPoint = s(p);
			for (const side of ["in", "out"] as const) {
				const h = p[side];
				if (!h) continue;
				const t = s({ x: p.x + h.x, y: p.y + h.y });
				q[side] = { x: t.x - q.x, y: t.y - q.y };
			}
			return q;
		};
		const pts = pen.points.map(toScreen);
		ctx.strokeStyle = theme.accent;
		ctx.lineWidth = 1.5;
		if (pts.length) {
			ctx.beginPath();
			tracePath(ctx, pts, pen.closed);
			if (pen.cursor && !pen.closed) {
				const last = pts[pts.length - 1];
				const c = s(pen.closing ? pen.points[0] : pen.cursor);
				if (last.out) ctx.bezierCurveTo(last.x + last.out.x, last.y + last.out.y, c.x, c.y, c.x, c.y);
				else ctx.lineTo(c.x, c.y);
			}
			ctx.stroke();
		}
		// The shape's other outlines, such as its holes: clicking one of their points edits that one.
		for (const contour of pen.others ?? []) {
			const other = contour.map(toScreen);
			ctx.beginPath();
			tracePath(ctx, other, true);
			ctx.stroke();
			ctx.fillStyle = theme.handleFill;
			for (const p of other) {
				ctx.beginPath();
				ctx.rect(p.x - 2.5, p.y - 2.5, 5, 5);
				ctx.fill();
				ctx.stroke();
			}
		}
		// Handles of the active point.
		const a = pen.active !== null ? pts[pen.active] : undefined;
		if (a) {
			ctx.lineWidth = 1;
			for (const side of ["in", "out"] as const) {
				const h = a[side];
				if (!h) continue;
				ctx.beginPath();
				ctx.moveTo(a.x, a.y);
				ctx.lineTo(a.x + h.x, a.y + h.y);
				ctx.stroke();
				ctx.beginPath();
				ctx.arc(a.x + h.x, a.y + h.y, 3.5, 0, Math.PI * 2);
				ctx.fillStyle = theme.handleFill;
				ctx.fill();
				ctx.stroke();
			}
		}
		pts.forEach((p, i) => {
			const active = i === pen.active;
			const big = i === 0 && pen.closing;
			ctx.beginPath();
			ctx.rect(p.x - (big ? 5 : 3.5), p.y - (big ? 5 : 3.5), big ? 10 : 7, big ? 10 : 7);
			ctx.fillStyle = active ? theme.accent : theme.handleFill;
			ctx.fill();
			ctx.lineWidth = 1;
			ctx.stroke();
		});
	}

	/**
	 * How a hovered auto layout frame is arranged: its padding and the gaps
	 * between children tinted, each child outlined. Drawn in the frame's own
	 * space, so it follows rotation.
	 */
	private drawLayoutPreview(id: string, labels = false): void {
		const { ctx, editor, theme } = this;
		const n = editor.doc.must(id);
		const lay = n.layout;
		if (!lay) return;
		const kids = n.children.map((c) => editor.doc.nodes.get(c)).filter((c): c is DNode => !!c && c.visible !== false && !c.absolute);
		const m = editor.doc.worldMatrix(id);
		const shape = (r: Rect) => this.polygon(rectCorners(r).map((p) => editor.worldToScreen(apply(m, p))));
		const { top, right, bottom, left } = lay.padding;
		const inner = { x: left, y: top, width: Math.max(0, n.width - left - right), height: Math.max(0, n.height - top - bottom) };
		const bands: { r: Rect; size: number; path: string }[] = [];
		const add = (r: Rect, size: number, path: string) => bands.push({ r, size, path });
		if (top > 0) add({ x: 0, y: 0, width: n.width, height: top }, top, "layout.padding.top");
		if (bottom > 0) add({ x: 0, y: n.height - bottom, width: n.width, height: bottom }, bottom, "layout.padding.bottom");
		if (left > 0) add({ x: 0, y: inner.y, width: left, height: inner.height }, left, "layout.padding.left");
		if (right > 0) add({ x: n.width - right, y: inner.y, width: right, height: inner.height }, right, "layout.padding.right");
		// Gaps: the space between one child's end and the next one's start, across the content box.
		if (lay.direction !== "grid") {
			const v = lay.direction === "vertical";
			const sorted = [...kids].sort((a, b) => (v ? a.y - b.y : a.x - b.x));
			for (let i = 1; i < sorted.length; i++) {
				const a = sorted[i - 1];
				const b = sorted[i];
				const from = v ? a.y + a.height : a.x + a.width;
				const to = v ? b.y : b.x;
				if (to - from < 0.5) continue;
				add(v ? { x: inner.x, y: from, width: inner.width, height: to - from } : { x: from, y: inner.y, width: to - from, height: inner.height }, to - from, "layout.gap");
			}
		}
		ctx.save();
		ctx.globalAlpha = 0.14;
		ctx.fillStyle = theme.accent;
		for (const { r } of bands) {
			shape(r);
			ctx.fill();
		}
		ctx.globalAlpha = 0.7;
		ctx.strokeStyle = theme.accent;
		ctx.lineWidth = 1;
		ctx.setLineDash([3, 3]);
		for (const c of kids) {
			this.polygon(this.nodeOutline(c.id));
			ctx.stroke();
		}
		ctx.restore();
		// Zoomed out, the labels would cover the frame they measure.
		if (!labels || Math.min(n.width, n.height) * editor.camera.zoom < 60) return;
		for (const b of bands) {
			const token = n.bindings?.[b.path];
			// The gap's token only names gaps that are the size it sets: spread-out children leave their own.
			const name = token && (b.path !== "layout.gap" || Math.abs(b.size - lay.gap) < 0.5) ? findVariable(editor.doc, token)?.variable.name : undefined;
			const size = String(Math.round(b.size * 100) / 100);
			const mid = editor.worldToScreen(apply(m, { x: b.r.x + b.r.width / 2, y: b.r.y + b.r.height / 2 }));
			this.drawTag(mid.x, mid.y, name ? `${size} ${name}` : size);
		}
	}

	/** A small label centred on a point, in the accent colour. */
	private drawTag(x: number, y: number, text: string): void {
		const { ctx, theme } = this;
		ctx.save();
		ctx.font = `500 10px system-ui, -apple-system, sans-serif`;
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		const w = ctx.measureText(text).width + 8;
		ctx.fillStyle = theme.accent;
		ctx.beginPath();
		ctx.roundRect(Math.round(x - w / 2), Math.round(y - 7), Math.round(w), 14, 4);
		ctx.fill();
		ctx.fillStyle = theme.onAccent;
		ctx.fillText(text, Math.round(x), Math.round(y) + 0.5);
		ctx.restore();
	}

	/** The dots that swap two selected layers and, while one is dragged, where its layer has got to. */
	/** The + that adds a variant, under the component or its set. */
	private drawVariantButton(): void {
		const { ctx, editor, theme } = this;
		const p = variantButton(editor);
		if (!p) return;
		ctx.save();
		ctx.beginPath();
		ctx.arc(p.x, p.y, editor.variantHover ? 10 : 9, 0, Math.PI * 2);
		ctx.fillStyle = COMPONENT_COLOR;
		ctx.fill();
		ctx.strokeStyle = theme.handleFill;
		ctx.lineWidth = 1.5;
		ctx.lineCap = "round";
		ctx.beginPath();
		ctx.moveTo(p.x - 4, p.y);
		ctx.lineTo(p.x + 4, p.y);
		ctx.moveTo(p.x, p.y - 4);
		ctx.lineTo(p.x, p.y + 4);
		ctx.stroke();
		ctx.restore();
	}

	/** What a layer is outlined in: components, their sets and instances have a colour of their own. */
	private outlineColor(id: string): string {
		const n = this.editor.doc.get(id);
		return n && (n.isComponent || n.isComponentSet || n.instanceOf) ? COMPONENT_COLOR : this.theme.accent;
	}

	/** Traces a connector as it runs on screen. */
	private traceJoin(n: DNode): void {
		const { ctx, editor } = this;
		const o = editor.doc.worldBounds(n.id);
		const z = editor.camera.zoom;
		const by = (p?: Point) => (p ? { x: p.x * z, y: p.y * z } : undefined);
		const pts = (n.points ?? []).map((p): PathPoint => ({ ...editor.worldToScreen({ x: o.x + p.x, y: o.y + p.y }), in: by(p.in), out: by(p.out) }));
		ctx.beginPath();
		tracePath(ctx, pts, false);
	}

	/** Flow: the pluses round the selection, a picked connector's ends, and the connector being drawn. */
	private drawFlowKit(): void {
		const { ctx, editor, theme } = this;
		ctx.save();
		ctx.lineCap = ctx.lineJoin = "round";
		const d = editor.flowDrag;
		const line = dragRoute(editor);
		if (d && line) {
			if (d.over) {
				const b = screenBox(editor, d.over);
				ctx.strokeStyle = ctx.fillStyle = theme.accent;
				ctx.lineWidth = 2;
				ctx.beginPath();
				ctx.roundRect(b.x - 3, b.y - 3, b.width + 6, b.height + 6, 8);
				ctx.stroke();
				ctx.globalAlpha = 0.06;
				ctx.fill();
				ctx.globalAlpha = 1;
			}
			ctx.strokeStyle = ctx.fillStyle = theme.accent;
			ctx.lineWidth = 2;
			ctx.beginPath();
			tracePath(ctx, line.points, false);
			ctx.stroke();
			const tip = d.join?.end === "from" ? line.points[0] : line.points[line.points.length - 1];
			ctx.beginPath();
			ctx.arc(tip.x, tip.y, 4.5, 0, Math.PI * 2);
			ctx.fill();
			// The sides it can be let go at.
			if (d.over) {
				const b = screenBox(editor, d.over);
				for (const side of SIDES) {
					const p = sidePoint(b, side);
					const on = d.overSide === side;
					ctx.beginPath();
					ctx.arc(p.x, p.y, on ? 7 : 5, 0, Math.PI * 2);
					ctx.fillStyle = on ? theme.accent : theme.handleFill;
					ctx.fill();
					ctx.stroke();
				}
			}
		}
		for (const h of bendHandles(editor)) {
			ctx.beginPath();
			if (h.kind === "bar") {
				// A bar along the run, so it reads as something to slide and not as an end.
				const [w, tall] = h.level ? [18, 6] : [6, 18];
				ctx.roundRect(h.p.x - w / 2, h.p.y - tall / 2, w, tall, 3);
			} else ctx.arc(h.p.x, h.p.y, h.kind === "pin" ? 6 : 3.5, 0, Math.PI * 2);
			ctx.fillStyle = h.kind === "pin" ? theme.accent : theme.handleFill;
			ctx.strokeStyle = h.kind === "pin" ? theme.handleFill : theme.accent;
			ctx.lineWidth = h.kind === "dot" ? 1.5 : 2;
			ctx.fill();
			ctx.stroke();
		}
		for (const h of joinEnds(editor)) {
			ctx.beginPath();
			ctx.arc(h.p.x, h.p.y, 5, 0, Math.PI * 2);
			ctx.fillStyle = theme.handleFill;
			ctx.strokeStyle = theme.accent;
			ctx.lineWidth = 2;
			ctx.fill();
			ctx.stroke();
		}
		for (const { side, p } of flowPluses(editor)) {
			const on = editor.flowHover === side;
			ctx.beginPath();
			ctx.arc(p.x, p.y, on ? 10 : 8, 0, Math.PI * 2);
			ctx.fillStyle = theme.accent;
			ctx.fill();
			ctx.strokeStyle = theme.onAccent;
			ctx.lineWidth = 1.75;
			ctx.beginPath();
			ctx.moveTo(p.x - 3.5, p.y);
			ctx.lineTo(p.x + 3.5, p.y);
			ctx.moveTo(p.x, p.y - 3.5);
			ctx.lineTo(p.x, p.y + 3.5);
			ctx.stroke();
		}
		// Where a piece still has nothing written, once there is room to read it.
		if (editor.flowMode && editor.camera.zoom > 0.4) {
			for (const top of editor.page.children) {
				const piece = editor.doc.must(top);
				if (!piece.kit || !piece.visible || piece.type !== "frame") continue;
				for (const n of editor.doc.descendants(top)) {
					if (n.type !== "text" || !n.kitPart || n.text || n.id === editor.editingTextId || !n.visible || editor.doc.ancestors(n.id).some((a) => !a.visible)) continue;
					const b = screenBox(editor, n.id);
					ctx.font = `italic 400 ${(n.textStyle?.fontSize ?? 14) * editor.camera.zoom}px Inter, system-ui, sans-serif`;
					ctx.textAlign = "left";
					ctx.textBaseline = "middle";
					ctx.fillStyle = "#8a8f98";
					ctx.fillText(hintFor(editor.doc, n), b.x, b.y + b.height / 2, Math.max(1, b.width));
				}
			}
		}
		ctx.restore();
	}

	private drawSwap(): void {
		const { ctx, editor, theme } = this;
		const d = editor.swapDrag;
		const z = editor.camera.zoom;
		ctx.save();
		ctx.strokeStyle = theme.accent;
		if (d) {
			ctx.fillStyle = theme.accent;
			if (d.over) {
				this.polygon(this.nodeOutline(d.other));
				ctx.globalAlpha = 0.18;
				ctx.fill();
				ctx.globalAlpha = 1;
				ctx.lineWidth = 2;
				ctx.stroke();
			}
			this.polygon(this.nodeOutline(d.id).map((p) => ({ x: p.x + d.by.x * z, y: p.y + d.by.y * z })));
			ctx.globalAlpha = 0.18;
			ctx.fill();
			ctx.globalAlpha = 1;
			ctx.lineWidth = 1;
			ctx.stroke();
		}
		for (const h of swapHandles(editor)) {
			const held = d?.id === h.id;
			const on = held || editor.swapHover === h.id;
			ctx.beginPath();
			ctx.arc(h.p.x + (held ? d.by.x * z : 0), h.p.y + (held ? d.by.y * z : 0), on ? 6 : 5, 0, Math.PI * 2);
			ctx.fillStyle = on ? theme.accent : theme.handleFill;
			ctx.strokeStyle = on ? theme.handleFill : theme.accent;
			ctx.lineWidth = 1.5;
			ctx.fill();
			ctx.stroke();
		}
		ctx.restore();
	}

	private nodeOutline(id: string): Point[] {
		const { editor } = this;
		const n = editor.doc.must(id);
		const m = drawnMatrix(editor, id);
		if (n.type === "line") {
			return [editor.worldToScreen(apply(m, { x: 0, y: 0 })), editor.worldToScreen(apply(m, { x: n.width, y: 0 }))];
		}
		return rectCorners({ x: 0, y: 0, width: n.width, height: n.height }).map((p) => editor.worldToScreen(apply(m, p)));
	}

	/** How wide a frame mark is, before drawing it. */
	private frameMarkWidth(count: string): number {
		const { ctx } = this;
		ctx.save();
		ctx.font = MARK_FONT;
		const w = ctx.measureText(count).width + 22;
		ctx.restore();
		return w;
	}

	/** The note mark of a sheet or anything else with no name above it: outside its top-right corner, where the note button is once it is selected. */
	private drawCornerMark(id: string): void {
		const { editor } = this;
		const count = this.frameLinks.get(id);
		const n = editor.doc.must(id);
		if (!count || !n.visible || n.join || editor.flowHidden(n) || editor.selection.includes(id)) return;
		const b = editor.doc.worldBounds(id);
		// Too small to read, it would only be clutter.
		if (b.width * editor.camera.zoom < 90) return;
		const at = editor.worldToScreen({ x: b.x + b.width, y: b.y });
		const key = `${id}|links`;
		editor.frameMarks.set(key, this.drawFrameMark(at.x + 8, at.y + 8, "links", String(count), this.theme.label, editor.hoverFrameMark === key));
	}

	/** A scales or a note with a count: decisions about a frame, or the notes behind it. In the accent colour when the frame is selected. Returns where it was drawn, in screen space. */
	private drawFrameMark(x: number, y: number, kind: string, count: string, color: string, hot: boolean, on = false): Rect {
		const { ctx } = this;
		const w = this.frameMarkWidth(count);
		ctx.save();
		ctx.font = MARK_FONT;
		ctx.fillStyle = on ? this.theme.accent : color;
		ctx.globalAlpha = on ? 1 : hot ? 0.3 : 0.16;
		// The pin's shape: a sharp corner at the frame's name.
		ctx.beginPath();
		ctx.roundRect(x, y - 8, w, 16, [5, 5, 5, 1]);
		ctx.fill();
		ctx.globalAlpha = 1;
		ctx.fillStyle = ctx.strokeStyle = on ? "#ffffff" : color;
		ctx.textBaseline = "middle";
		ctx.fillText(count, x + 17, y + 0.5);
		// Icons are drawn on a 24 grid, shown at 11.
		ctx.translate(x + 4, y - 5.5);
		ctx.scale(11 / 24, 11 / 24);
		ctx.lineWidth = 2.4;
		ctx.lineCap = ctx.lineJoin = "round";
		ctx.stroke(new Path2D(kind === "decisions" ? SCALES : NOTE));
		ctx.restore();
		return { x, y: y - 8, width: w, height: 16 };
	}

	/** While a gradient is being edited: the line it runs along, its ends, and a swatch for each colour stop. */
	private drawGradient(): void {
		const { ctx, editor, theme } = this;
		const marks = gradientMarks(editor);
		if (!marks) return;
		const { start, end, side, ring, stops, kind } = marks;
		// White over a dark edge, so it shows on any colour.
		const stroke = (draw: () => void, width: number) => {
			for (const [color, w] of [["rgba(0, 0, 0, 0.45)", width + 2], ["#ffffff", width]] as const) {
				ctx.strokeStyle = color;
				ctx.lineWidth = w;
				ctx.beginPath();
				draw();
				ctx.stroke();
			}
		};
		ctx.save();
		ctx.lineJoin = "round";
		if (kind !== "linear") {
			ctx.globalAlpha = kind === "radial" ? 0.7 : 1;
			stroke(() => ring.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))), 1);
			ctx.globalAlpha = 1;
		}
		stroke(() => {
			ctx.moveTo(start.x, start.y);
			ctx.lineTo(end.x, end.y);
		}, 1.5);
		for (const s of stops) {
			stroke(() => {
				ctx.moveTo(s.on.x, s.on.y);
				ctx.lineTo(s.at.x, s.at.y);
			}, 1);
		}
		for (const p of kind === "linear" ? [start, end] : [start, end, side]) {
			ctx.beginPath();
			ctx.arc(p.x, p.y, p === side ? 4 : 5.5, 0, Math.PI * 2);
			ctx.fillStyle = "#ffffff";
			ctx.strokeStyle = "rgba(0, 0, 0, 0.45)";
			ctx.lineWidth = 1;
			ctx.fill();
			ctx.stroke();
		}
		// The stop being edited is drawn last, over any it sits on.
		for (const s of [...stops].sort((a, b) => Number(a.picked) - Number(b.picked))) {
			const r = s.picked ? 9 : 7.5;
			ctx.beginPath();
			ctx.roundRect(s.at.x - r, s.at.y - r, r * 2, r * 2, 4);
			ctx.fillStyle = "#ffffff";
			ctx.strokeStyle = s.picked ? theme.accent : "rgba(0, 0, 0, 0.45)";
			ctx.lineWidth = s.picked ? 2 : 1;
			ctx.fill();
			ctx.stroke();
			ctx.beginPath();
			ctx.roundRect(s.at.x - r + 2.5, s.at.y - r + 2.5, r * 2 - 5, r * 2 - 5, 2);
			ctx.fillStyle = s.color;
			ctx.fill();
		}
		ctx.restore();
	}

	/** While cropping: the whole image faintly around the layer, with corner handles to scale it. */
	private drawCrop(): void {
		const { ctx, editor, theme } = this;
		const n = editor.cropId ? editor.doc.get(editor.cropId) : undefined;
		const found = imageFillOf(n);
		if (!n || !found?.fill.crop) return;
		const img = editor.images?.get(found.fill.path);
		const m = editor.doc.worldMatrix(n.id);
		const c = found.fill.crop;
		const toScreen = (x: number, y: number) => editor.worldToScreen(apply(m, { x, y }));
		const corners = [toScreen(c.x * n.width, c.y * n.height), toScreen((c.x + c.width) * n.width, c.y * n.height), toScreen((c.x + c.width) * n.width, (c.y + c.height) * n.height), toScreen(c.x * n.width, (c.y + c.height) * n.height)];
		ctx.save();
		if (img && img.naturalWidth > 0) {
			// The image outside the shape, faint, so you can see what the crop leaves out.
			ctx.beginPath();
			ctx.rect(0, 0, editor.viewport.width, editor.viewport.height);
			const edge = [toScreen(0, 0), toScreen(n.width, 0), toScreen(n.width, n.height), toScreen(0, n.height)];
			edge.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
			ctx.closePath();
			ctx.clip("evenodd");
			const o = corners[0];
			const ux = { x: (corners[1].x - o.x) / img.naturalWidth, y: (corners[1].y - o.y) / img.naturalWidth };
			const uy = { x: (corners[3].x - o.x) / img.naturalHeight, y: (corners[3].y - o.y) / img.naturalHeight };
			ctx.globalAlpha = 0.35;
			ctx.setTransform(this.dpr * ux.x, this.dpr * ux.y, this.dpr * uy.x, this.dpr * uy.y, this.dpr * o.x, this.dpr * o.y);
			ctx.drawImage(img, 0, 0);
			ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
			ctx.globalAlpha = 1;
		}
		ctx.restore();
		ctx.save();
		ctx.strokeStyle = theme.accent;
		ctx.lineWidth = 1;
		ctx.setLineDash([4, 3]);
		this.polygon(corners);
		ctx.stroke();
		ctx.setLineDash([]);
		ctx.fillStyle = theme.handleFill;
		for (const p of corners) {
			ctx.beginPath();
			ctx.rect(p.x - 4, p.y - 4, 8, 8);
			ctx.fill();
			ctx.stroke();
		}
		ctx.restore();
	}

	/**
	 * Prototype links: arrows from layers to the frames they lead to. All of
	 * the page's while editing prototypes or showing links, else the
	 * selection's. Overlays are dashed; the picked link is drawn heavier with
	 * a handle on its end; the selected layer gets a handle to drag a new link
	 * from; a link being drawn follows the pointer.
	 */
	private drawFlows(): void {
		const { ctx, editor, theme } = this;
		if (editor.activeDrag === "move") return;
		// Layers that already do something, so it's clear what is left to link.
		if (editor.protoMode) {
			ctx.save();
			ctx.strokeStyle = theme.accent;
			ctx.fillStyle = theme.accent;
			ctx.lineWidth = 1;
			for (const top of editor.page.children) {
				for (const n of [editor.doc.must(top), ...editor.doc.descendants(top)]) {
					if (!n.visible || !liveInteractions(editor.doc, n).length) continue;
					this.polygon(this.nodeOutline(n.id));
					// A whole screen is outlined only: a tint would colour the design.
					if (n.id !== top) {
						ctx.globalAlpha = 0.1;
						ctx.fill();
					}
					ctx.globalAlpha = 0.6;
					ctx.stroke();
				}
			}
			ctx.restore();
		}
		const links = visibleLinks(editor);
		const drag = editor.protoDrag;
		const picked = editor.protoLink;
		// With every link showing, the selection's stay at full strength and the rest step back; with nothing selected, all are full.
		const fade = (editor.protoMode || editor.showLinks) && editor.selection.length > 0;
		ctx.save();
		const head = (c: LinkCurve) => {
			ctx.beginPath();
			ctx.moveTo(c.end.x, c.end.y);
			ctx.lineTo(c.end.x - 8 * c.dir, c.end.y - 5);
			ctx.lineTo(c.end.x - 8 * c.dir, c.end.y + 5);
			ctx.closePath();
			ctx.fill();
		};
		const path = (c: LinkCurve) => {
			ctx.beginPath();
			ctx.moveTo(c.start.x, c.start.y);
			ctx.bezierCurveTo(c.c1.x, c.c1.y, c.c2.x, c.c2.y, c.end.x - 6 * c.dir, c.end.y);
		};
		// A canvas-coloured outline under each arrow keeps it readable over any layer, accent-coloured buttons included.
		const line = (c: LinkCurve, dashed: boolean) => {
			const width = ctx.lineWidth;
			const colour = ctx.strokeStyle;
			ctx.setLineDash([]);
			ctx.strokeStyle = theme.canvas;
			ctx.lineWidth = width + 3;
			path(c);
			ctx.stroke();
			ctx.strokeStyle = colour;
			ctx.lineWidth = width;
			ctx.setLineDash(dashed ? [6, 4] : []);
			path(c);
			ctx.stroke();
			ctx.setLineDash([]);
		};
		for (const l of links) {
			const isPicked = picked?.from === l.from && picked.index === l.index;
			const isMoving = drag && drag.index !== null && drag.from === l.from && drag.index === l.index;
			if (isMoving) continue;
			const related = editor.selection.includes(l.from) || editor.selection.some((s) => editor.doc.isAncestor(s, l.from));
			ctx.globalAlpha = !fade || related || isPicked ? 1 : 0.4;
			ctx.strokeStyle = theme.accent;
			ctx.fillStyle = theme.accent;
			ctx.lineWidth = isPicked ? 2.75 : 2;
			line(l.curve, l.action !== "navigate");
			ctx.beginPath();
			ctx.arc(l.curve.start.x, l.curve.start.y, 5, 0, Math.PI * 2);
			ctx.fillStyle = theme.canvas;
			ctx.fill();
			ctx.beginPath();
			ctx.arc(l.curve.start.x, l.curve.start.y, 3.5, 0, Math.PI * 2);
			ctx.fillStyle = theme.accent;
			ctx.fill();
			head(l.curve);
			if (isPicked) {
				ctx.globalAlpha = 1;
				ctx.fillStyle = theme.handleFill;
				ctx.lineWidth = 2;
				ctx.beginPath();
				ctx.arc(l.curve.end.x, l.curve.end.y, 5, 0, Math.PI * 2);
				ctx.fill();
				ctx.stroke();
			}
			// What sets it off, where it isn't the usual click; the picked link always says.
			const i = interactionsOf(editor.doc.get(l.from))[l.index];
			const far = Math.hypot(l.curve.end.x - l.curve.start.x, l.curve.end.y - l.curve.start.y) > 90;
			if (i && far && (isPicked || triggerOf(i) !== "click")) {
				const mid = curvePoint(l.curve, 0.5);
				this.drawTag(mid.x, mid.y, triggerLabel(i));
			}
		}
		ctx.globalAlpha = 1;
		// The frame a link would land on.
		if (drag?.over) {
			const b = screenBox(editor, drag.over);
			ctx.strokeStyle = theme.accent;
			ctx.lineWidth = 2;
			ctx.strokeRect(b.x - 1, b.y - 1, b.width + 2, b.height + 2);
			ctx.fillStyle = theme.accent;
			ctx.globalAlpha = 0.06;
			ctx.fillRect(b.x, b.y, b.width, b.height);
			ctx.globalAlpha = 1;
		}
		if (drag) {
			const from = screenBox(editor, drag.from);
			const start = { x: from.x + from.width, y: from.y + from.height / 2 };
			const c = drag.over ? linkCurve(from, screenBox(editor, drag.over)) : looseCurve(start, drag.at);
			ctx.strokeStyle = theme.accent;
			ctx.fillStyle = theme.accent;
			ctx.lineWidth = 2;
			line(c, false);
			ctx.beginPath();
			ctx.arc(c.start.x, c.start.y, 3.5, 0, Math.PI * 2);
			ctx.fill();
			head(c);
		}
		// The handle to drag a new link from.
		const h = linkHandle(editor);
		if (h) {
			// A short stem ties the handle to the layer's edge.
			ctx.strokeStyle = theme.accent;
			ctx.lineWidth = 1.5;
			ctx.beginPath();
			ctx.moveTo(h.x - 18, h.y);
			ctx.lineTo(h.x - 8, h.y);
			ctx.stroke();
			ctx.fillStyle = theme.accent;
			ctx.beginPath();
			ctx.arc(h.x, h.y, 8, 0, Math.PI * 2);
			ctx.fill();
			ctx.strokeStyle = theme.handleFill;
			ctx.lineWidth = 1.75;
			ctx.beginPath();
			ctx.moveTo(h.x - 3.5, h.y);
			ctx.lineTo(h.x + 3.5, h.y);
			ctx.moveTo(h.x, h.y - 3.5);
			ctx.lineTo(h.x, h.y + 3.5);
			ctx.stroke();
		}
		// Where each flow starts, while editing prototypes.
		editor.flowMarks.clear();
		if (editor.protoMode) {
			ctx.font = `600 10.5px system-ui, -apple-system, sans-serif`;
			ctx.textBaseline = "middle";
			for (const f of flowsOf(editor.doc, editor.pageId)) {
				const b = screenBox(editor, f.frame);
				const label = f.name;
				const w = ctx.measureText(label).width + 26;
				const x = b.x;
				const y = b.y - 40;
				editor.flowMarks.set(f.frame, { x, y, width: w, height: 18 });
				ctx.fillStyle = theme.accent;
				ctx.beginPath();
				ctx.roundRect(x, y, w, 18, 9);
				ctx.fill();
				ctx.fillStyle = theme.handleFill;
				ctx.beginPath();
				ctx.moveTo(x + 8, y + 5);
				ctx.lineTo(x + 14, y + 9);
				ctx.lineTo(x + 8, y + 13);
				ctx.closePath();
				ctx.fill();
				ctx.fillText(label, x + 18, y + 9.5);
			}
		}
		ctx.restore();
	}

	private drawOverlay(): void {
		const { ctx, editor, theme } = this;
		ctx.save();
		ctx.lineJoin = "miter";

		// Frame name labels above top-level frames.
		ctx.font = `500 11px system-ui, -apple-system, sans-serif`;
		ctx.letterSpacing = "0px";
		ctx.textBaseline = "alphabetic";
		ctx.textAlign = "left";
		editor.frameMarks.clear();
		for (const id of editor.page.children) {
			const r = editor.frameLabelRect(id);
			if (!r) {
				this.drawCornerMark(id);
				continue;
			}
			const n = editor.doc.must(id);
			const selected = editor.selection.includes(id);
			const hovered = editor.hover === id || editor.hoverLabel === id;
			const marks: [kind: string, count: string][] = [];
			const decided = this.frameBadges.get(id);
			if (decided) marks.push(["decisions", String(decided)]);
			const linked = this.frameLinks.get(id);
			if (linked) marks.push(["links", String(linked)]);
			// Zoomed out they may hang a little past the frame, and a long name gives way to them, so what has notes always shows.
			const right = r.x + Math.max(r.width, n.width * editor.camera.zoom) + 20;
			const room = right - r.x - marks.reduce((w, [, count]) => w + this.frameMarkWidth(count) + 4, 2);
			const nameWidth = marks.length && room >= 24 ? Math.min(r.width, room) : r.width;
			const isComponentish = n.isComponent || n.isComponentSet || !!n.instanceOf;
			ctx.fillStyle = isComponentish ? COMPONENT_COLOR : selected || hovered ? theme.accent : theme.label;
			ctx.save();
			ctx.beginPath();
			ctx.rect(r.x, r.y - 2, nameWidth, r.height + 4);
			ctx.clip();
			ctx.fillText(n.name, r.x, r.y + 12);
			ctx.restore();
			let mx = r.x + nameWidth + 6;
			for (const [kind, count] of marks) {
				if (mx + this.frameMarkWidth(count) > right) break;
				const key = `${id}|${kind}`;
				const rect = this.drawFrameMark(mx, r.y + 8, kind, count, theme.label, editor.hoverFrameMark === key, selected);
				editor.frameMarks.set(key, rect);
				mx += rect.width + 4;
			}
		}
		const drawn = [...editor.frameMarks.keys()].join();
		if (drawn !== this.marksDrawn) {
			this.marksDrawn = drawn;
			this.onMarks?.();
		}

		// Hover outline.
		const hover = editor.hover;
		const inspected = (editor.inspectMode || (editor.measuring && !editor.activeDrag)) && editor.selection.length === 1 && editor.doc.nodes.has(editor.selection[0]) ? editor.selection[0] : null;
		if (inspected) this.drawLayoutPreview(inspected, true);
		if (hover && hover !== inspected && editor.doc.nodes.has(hover) && !editor.marquee) this.drawLayoutPreview(hover);
		if (hover && !editor.selection.includes(hover) && editor.doc.nodes.has(hover) && !editor.marquee) {
			ctx.strokeStyle = this.outlineColor(hover);
			ctx.lineWidth = 1.5;
			const over = editor.doc.must(hover);
			if (over.join) this.traceJoin(over);
			else this.polygon(this.nodeOutline(hover));
			ctx.stroke();
		}

		this.drawFlows();
		this.drawCrop();
		this.drawGradient();

		// Outlines of each selected layer.
		ctx.strokeStyle = theme.accent;
		ctx.lineWidth = 1;
		for (const id of editor.selection) {
			if (!editor.doc.nodes.has(id)) continue;
			ctx.strokeStyle = this.outlineColor(id);
			const n = editor.doc.must(id);
			const label = n.join && labelOf(editor.doc, id);
			ctx.save();
			if (label) {
				// The line runs behind its label, not through the words.
				const b = screenBox(editor, label.id);
				ctx.beginPath();
				ctx.rect(0, 0, editor.viewport.width, editor.viewport.height);
				ctx.rect(b.x, b.y, b.width, b.height);
				ctx.clip("evenodd");
			}
			if (n.join) this.traceJoin(n);
			else this.polygon(this.nodeOutline(id));
			ctx.stroke();
			ctx.restore();
		}
		this.drawFlowKit();
		// Around several, and on the handles, the colour they share.
		const outlines = new Set(editor.selection.map((id) => this.outlineColor(id)));
		const outline = outlines.size === 1 ? [...outlines][0] : theme.accent;
		ctx.strokeStyle = outline;

		if (editor.pen) {
			this.drawPen(editor.pen);
			ctx.restore();
			return;
		}

		const box = selectionBox(editor);
		// A gradient's own handles take the place of the ones that resize the layer.
		const marks = gradientMarks(editor);
		if (box && !editor.editingTextId && !editor.cropId && !marks) {
			if (!box.isLine) {
				this.polygon(box.corners);
				ctx.lineWidth = 1;
				ctx.stroke();
			}
			const locked = editor.selectedNodes().some((n) => n.locked);
			if (!locked && editor.canEdit && editor.activeDrag !== "move" && !editor.swapDrag) {
				for (const h of selectionHandles(box)) {
					ctx.save();
					ctx.translate(h.p.x, h.p.y);
					ctx.rotate((box.rotation * Math.PI) / 180);
					ctx.fillStyle = theme.handleFill;
					ctx.strokeStyle = outline;
					ctx.lineWidth = 1;
					if (h.kind === "end0" || h.kind === "end1") {
						ctx.beginPath();
						ctx.arc(0, 0, 4, 0, Math.PI * 2);
					} else {
						ctx.beginPath();
						ctx.rect(-3.5, -3.5, 7, 7);
					}
					ctx.fill();
					ctx.stroke();
					ctx.restore();
				}
			}
			// In Flow the plus below has that place, until a size is being changed.
			if (!editor.flowMode || editor.activeDrag === "resize") this.drawSizeBadge(box);
			if (!editor.activeDrag || editor.swapDrag) this.drawSwap();
			this.drawVariantButton();
		}

		// Smart guides.
		if (editor.guides.length) {
			ctx.strokeStyle = theme.guide;
			ctx.fillStyle = theme.guide;
			ctx.lineWidth = 1;
			for (const g of editor.guides) {
				ctx.beginPath();
				if (g.axis === "x") {
					const a = editor.worldToScreen({ x: g.pos, y: g.from });
					const b = editor.worldToScreen({ x: g.pos, y: g.to });
					const x = Math.round(a.x) + 0.5;
					ctx.moveTo(x, a.y);
					ctx.lineTo(x, b.y);
					ctx.stroke();
					this.cross(x, a.y);
					this.cross(x, b.y);
				} else {
					const a = editor.worldToScreen({ x: g.from, y: g.pos });
					const b = editor.worldToScreen({ x: g.to, y: g.pos });
					const y = Math.round(a.y) + 0.5;
					ctx.moveTo(a.x, y);
					ctx.lineTo(b.x, y);
					ctx.stroke();
					this.cross(a.x, y);
					this.cross(b.x, y);
				}
			}
		}

		// Distances: equal gaps while moving, Alt-hover measurements.
		if (editor.measureTarget && editor.doc.nodes.has(editor.measureTarget)) {
			const pts = this.nodeOutline(editor.measureTarget);
			ctx.strokeStyle = theme.guide;
			ctx.lineWidth = 1;
			ctx.setLineDash([4, 3]);
			ctx.beginPath();
			pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
			ctx.closePath();
			ctx.stroke();
			ctx.setLineDash([]);
		}
		for (const m of editor.measures) this.drawMeasure(m);

		// The note chip beside a linked layer under the pointer: a page with two lines of text.
		const chip = editor.hover ? editor.linkBadgeRect(editor.hover) : null;
		if (chip) {
			ctx.fillStyle = theme.accent;
			ctx.beginPath();
			ctx.roundRect(chip.x, chip.y, chip.width, chip.height, 6);
			ctx.fill();
			ctx.strokeStyle = "#ffffff";
			ctx.lineWidth = 1.4;
			ctx.lineCap = "round";
			ctx.lineJoin = "round";
			ctx.beginPath();
			ctx.roundRect(chip.x + 5.5, chip.y + 4.5, 9, 11, 1.5);
			ctx.moveTo(chip.x + 8, chip.y + 8.5);
			ctx.lineTo(chip.x + 12, chip.y + 8.5);
			ctx.moveTo(chip.x + 8, chip.y + 11.5);
			ctx.lineTo(chip.x + 12, chip.y + 11.5);
			ctx.stroke();
			ctx.lineCap = "butt";
			ctx.lineJoin = "miter";
		}

		// Marquee.
		const mq = editor.marquee;
		if (mq) {
			const a = editor.worldToScreen({ x: mq.x, y: mq.y });
			const b = editor.worldToScreen({ x: mq.x + mq.width, y: mq.y + mq.height });
			// Theme colours can be any CSS colour, so tint with alpha instead of parsing them.
			ctx.save();
			ctx.globalAlpha = 0.08;
			ctx.fillStyle = theme.accent;
			ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
			ctx.restore();
			ctx.strokeStyle = theme.accent;
			ctx.lineWidth = 1;
			ctx.strokeRect(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5, Math.round(b.x - a.x), Math.round(b.y - a.y));
		}
		ctx.restore();
	}

	/** A span with end ticks and its length in a label. */
	private drawMeasure(m: Measure): void {
		const { ctx, editor, theme } = this;
		const pt = (along: number, across: number) => editor.worldToScreen(m.axis === "x" ? { x: along, y: across } : { x: across, y: along });
		const a = pt(m.from, m.at);
		const b = pt(m.to, m.at);
		ctx.strokeStyle = theme.guide;
		ctx.lineWidth = 1;
		if (m.reach) {
			const r0 = pt(m.reach.pos, m.reach.from);
			const r1 = pt(m.reach.pos, m.reach.to);
			ctx.setLineDash([3, 3]);
			ctx.beginPath();
			ctx.moveTo(Math.round(r0.x) + 0.5, Math.round(r0.y) + 0.5);
			ctx.lineTo(Math.round(r1.x) + 0.5, Math.round(r1.y) + 0.5);
			ctx.stroke();
			ctx.setLineDash([]);
		}
		const horizontal = m.axis === "x";
		const snap = (v: number) => Math.round(v) + 0.5;
		ctx.beginPath();
		if (horizontal) {
			const y = snap(a.y);
			ctx.moveTo(a.x, y);
			ctx.lineTo(b.x, y);
			ctx.moveTo(snap(a.x), y - 4);
			ctx.lineTo(snap(a.x), y + 4);
			ctx.moveTo(snap(b.x), y - 4);
			ctx.lineTo(snap(b.x), y + 4);
		} else {
			const x = snap(a.x);
			ctx.moveTo(x, a.y);
			ctx.lineTo(x, b.y);
			ctx.moveTo(x - 4, snap(a.y));
			ctx.lineTo(x + 4, snap(a.y));
			ctx.moveTo(x - 4, snap(b.y));
			ctx.lineTo(x + 4, snap(b.y));
		}
		ctx.stroke();
		const len = Math.abs(m.to - m.from);
		const label = Math.abs(len - Math.round(len)) < 0.005 ? String(Math.round(len)) : len.toFixed(1);
		ctx.font = `500 11px system-ui, -apple-system, sans-serif`;
		const w = ctx.measureText(label).width + 8;
		const cx = (a.x + b.x) / 2;
		const cy = (a.y + b.y) / 2;
		// The label sits on the span, or beside it when the span is too short to hold it.
		const fits = horizontal ? Math.abs(b.x - a.x) > w + 6 : Math.abs(b.y - a.y) > 22;
		const lx = horizontal ? cx - w / 2 : fits ? cx - w / 2 : cx + 6;
		const ly = horizontal ? (fits ? cy - 8 : cy + 6) : cy - 8;
		ctx.fillStyle = theme.guide;
		ctx.beginPath();
		ctx.roundRect(Math.round(lx), Math.round(ly), Math.round(w), 16, 3);
		ctx.fill();
		ctx.fillStyle = "#ffffff";
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.fillText(label, Math.round(lx + w / 2), Math.round(ly + 8));
		ctx.textAlign = "start";
		ctx.textBaseline = "alphabetic";
	}

	private cross(x: number, y: number): void {
		const { ctx } = this;
		ctx.beginPath();
		ctx.moveTo(x - 3, y - 3);
		ctx.lineTo(x + 3, y + 3);
		ctx.moveTo(x + 3, y - 3);
		ctx.lineTo(x - 3, y + 3);
		ctx.stroke();
	}

	private drawSizeBadge(box: SelectionBox): void {
		const { ctx, editor, theme } = this;
		let w: number;
		let h: number;
		if (box.single) {
			w = box.single.width;
			h = box.single.height;
		} else {
			const b = editor.selectionBounds();
			if (!b) return;
			w = b.width;
			h = b.height;
		}
		const fmt = (v: number) => (Math.abs(v - Math.round(v)) < 0.005 ? String(Math.round(v)) : v.toFixed(2).replace(/0+$/, "").replace(/\.$/, ""));
		const label = box.isLine ? fmt(w) : `${fmt(w)} × ${fmt(h)}`;
		const ys = box.corners.map((p) => p.y);
		const xs = box.corners.map((p) => p.x);
		const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
		const y = Math.max(...ys) + 8;
		ctx.font = `500 11px system-ui, -apple-system, sans-serif`;
		const tw = ctx.measureText(label).width;
		const pw = tw + 10;
		ctx.fillStyle = theme.accent;
		ctx.beginPath();
		ctx.roundRect(Math.round(cx - pw / 2), Math.round(y), Math.round(pw), 18, 3);
		ctx.fill();
		ctx.fillStyle = theme.onAccent;
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.fillText(label, cx, y + 9.5);
	}
}

