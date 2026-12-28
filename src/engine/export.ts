import { wobblyOutline } from "./wobble";
import { newCanvas } from "./canvas-el";
import { iconSvgBody } from "./icons";
import { PdfPage, buildPdf, deflate, splitRgba } from "./pdf";
import { Doc } from "./document";
import { Rect, multiply } from "./geometry";
import { ImageSource, imagePathsIn, imageRect } from "./images";
import { drawNode, gradientStyle } from "./render";
import { TextMeasurer, layoutNodeText, lineHeightOf, lineLeft, markerGap, textTop } from "./text";
import { axesCss, featureCss } from "./text-options";
import { DNode, GradientPaint, Paint, ShaderPaint, Stroke } from "./types";
import { sideLines, sideRing, sideWeights, strokeAlign, strokeCap, strokeDash, strokeJoin, strokeReach } from "./stroke";
import { areaPathData, cachedBooleanArea } from "./boolean";
import { gradientPoints, sortedStops } from "./paint";
import { ShaderSource, effectReach, shaderBody, shaderClock, shaderRunner } from "./shader";
import { headReach, openStroke, strokePartsSvg } from "./line-ends";
import { arcPathData, isArc, mixedRadii, pathData, radiiOf, roundRectPath } from "./shapes";

function esc(s: string): string {
	return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function num(v: number): string {
	return String(Math.round(v * 1000) / 1000);
}

/** Bounds of nodes in world space, including shadows and blur roughly. */
export function exportBounds(doc: Doc, ids: string[]): Rect {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const id of ids) {
		const b = doc.visualBounds(id);
		const n = doc.must(id);
		let pad = 0;
		for (const e of n.effects) {
			if (!e.visible) continue;
			if (e.type === "drop-shadow") pad = Math.max(pad, e.blur + Math.max(0, e.spread ?? 0) + Math.max(Math.abs(e.x), Math.abs(e.y)));
			else if (e.type === "layer-blur") pad = Math.max(pad, e.radius * 2);
			else if (e.type === "shader") pad = Math.max(pad, effectReach(e));
		}
		const sw = Math.max(0, ...n.strokes.filter((s) => s.visible).map((s) => strokeReach(n, s)));
		pad += Math.max(sw, headReach(n));
		minX = Math.min(minX, b.x - pad);
		minY = Math.min(minY, b.y - pad);
		maxX = Math.max(maxX, b.x + b.width + pad);
		maxY = Math.max(maxY, b.y + b.height + pad);
	}
	return { x: Math.floor(minX), y: Math.floor(minY), width: Math.ceil(maxX - Math.floor(minX)), height: Math.ceil(maxY - Math.floor(minY)) };
}

/** Nodes and everything inside them. */
function subtree(doc: Doc, ids: string[]): DNode[] {
	return ids.flatMap((id) => [doc.must(id), ...doc.descendants(id)]);
}

/** Renders nodes to a PNG at the given scale, after their images have loaded. */
export type RasterType = "image/png" | "image/jpeg" | "image/webp";

export async function exportPng(doc: Doc, ids: string[], measurer: TextMeasurer, scale = 2, images: ImageSource | null = null, type: RasterType = "image/png", shaders: ShaderSource | null = null): Promise<ArrayBuffer> {
	const canvas = await renderToCanvas(doc, ids, measurer, scale, images, type === "image/jpeg", shaders);
	// WebP at high quality: close to lossless, a fraction of the PNG's size.
	const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, type === "image/webp" ? 0.95 : 0.92));
	if (!blob || (type !== "image/png" && blob.type !== type)) throw new Error(`Could not encode the image as ${type.split("/")[1].toUpperCase()}`);
	return blob.arrayBuffer();
}

/**
 * A PDF with one page per layer, each the layer's own size (1 px = 1 pt,
 * as on screen), drawn at the given scale for sharpness.
 */
export async function exportPdf(doc: Doc, ids: string[], measurer: TextMeasurer, scale = 2, images: ImageSource | null = null, shaders: ShaderSource | null = null, title = ""): Promise<ArrayBuffer> {
	const pages: PdfPage[] = [];
	for (const id of ids) {
		const b = exportBounds(doc, [id]);
		const canvas = await renderToCanvas(doc, [id], measurer, scale, images, false, shaders);
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("Canvas 2D is not available");
		const px = splitRgba(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
		pages.push({
			width: Math.max(1, b.width),
			height: Math.max(1, b.height),
			pixelWidth: canvas.width,
			pixelHeight: canvas.height,
			rgb: await deflate(px.rgb),
			alpha: px.alpha ? await deflate(px.alpha) : undefined,
		});
	}
	const bytes = buildPdf(pages, { title });
	return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** Draws layers onto a fresh canvas the size of their bounds times the scale. */
async function renderToCanvas(doc: Doc, ids: string[], measurer: TextMeasurer, scale: number, images: ImageSource | null, opaque: boolean, shaders: ShaderSource | null): Promise<HTMLCanvasElement> {
	if (images) await Promise.all(imagePathsIn(subtree(doc, ids)).map((p) => images.load(p)));
	if (shaders) await loadShaders(doc, ids, shaders);
	const b = exportBounds(doc, ids);
	const canvas = newCanvas();
	canvas.width = Math.max(1, Math.round(b.width * scale));
	canvas.height = Math.max(1, Math.round(b.height * scale));
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Canvas 2D is not available");
	// JPEG has no transparency: what isn't drawn is white, not black.
	if (opaque) {
		ctx.fillStyle = "#ffffff";
		ctx.fillRect(0, 0, canvas.width, canvas.height);
	}
	for (const id of ids) {
		const pm = doc.parentMatrix(id);
		const m = multiply([scale, 0, 0, scale, -b.x * scale, -b.y * scale], pm);
		ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
		drawNode(ctx, doc, id, { measurer, scale, images, shaders });
	}
	return canvas;
}

function paintAttr(color: string, opacity: number, kind: "fill" | "stroke"): string {
	return opacity < 1 ? `${kind}="${color}" ${kind}-opacity="${num(opacity)}"` : `${kind}="${color}"`;
}

/** Data URLs for the images these nodes use, for exportSvg. */
export async function svgImageData(doc: Doc, ids: string[], images: ImageSource | null): Promise<Map<string, { url: string; w: number; h: number }>> {
	const out = new Map<string, { url: string; w: number; h: number }>();
	if (!images) return out;
	for (const path of imagePathsIn(subtree(doc, ids))) {
		const [url, img] = await Promise.all([images.dataUrl(path), images.load(path)]);
		if (url && img) out.set(path, { url, w: img.naturalWidth, h: img.naturalHeight });
	}
	return out;
}

/** Loads the .glsl files that shader fills in these layers use. */
export async function loadShaders(doc: Doc, ids: string[], shaders: ShaderSource): Promise<void> {
	const paths = new Set<string>();
	for (const n of subtree(doc, ids)) for (const f of [...n.fills, ...n.effects]) if (f.type === "shader" && shaderBody(f, null) === null) paths.add(f.shader);
	await Promise.all([...paths].map((p) => shaders.load(p)));
}

/** A paint SVG can't express drawn as a PNG data URL the size of the layer, or null without a canvas. */
function rasterPaint(n: DNode, paint: GradientPaint | ShaderPaint, shaders: ShaderSource | null): string | null {
	if (typeof document === "undefined" || n.width <= 0 || n.height <= 0) return null;
	const scale = Math.min(2, 2048 / Math.max(n.width, n.height));
	const w = Math.max(1, Math.round(n.width * scale));
	const h = Math.max(1, Math.round(n.height * scale));
	const canvas = newCanvas();
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext("2d");
	if (!ctx) return null;
	if (paint.type === "shader") {
		const body = shaderBody(paint, shaders);
		const out = body ? shaderRunner.render(body, paint, w, h, { width: n.width, height: n.height }, shaderClock(`${n.id}:raster`, paint, undefined)) : null;
		if (!out) return null;
		ctx.drawImage(out, 0, 0);
	} else {
		ctx.rect(0, 0, w, h);
		// The fill's own opacity goes on the picture.
		ctx.fillStyle = gradientStyle(ctx, { ...paint, opacity: 1 }, w, h);
		ctx.fill();
	}
	return canvas.toDataURL("image/png");
}

export interface SvgOptions {
	shaders?: ShaderSource | null;
}

/** Builds an SVG of nodes, keeping layers as groups so it opens editable elsewhere. */
export function exportSvg(doc: Doc, ids: string[], measurer: TextMeasurer, imageData: Map<string, { url: string; w: number; h: number }> = new Map(), svgOpts: SvgOptions = {}): string {
	const b = exportBounds(doc, ids);
	const defs: string[] = [];
	let uid = 0;

	const shape = (n: DNode, attrs: string): string => {
		if (n.type === "group" && n.booleanOp) return `<path d="${areaPathData(cachedBooleanArea(doc, n))}" fill-rule="evenodd" clip-rule="evenodd" ${attrs}/>`;
		switch (n.type) {
			case "ellipse":
				if (isArc(n)) return `<path d="${arcPathData(n)}" ${attrs}/>`;
				return `<ellipse cx="${num(n.width / 2)}" cy="${num(n.height / 2)}" rx="${num(n.width / 2)}" ry="${num(n.height / 2)}" ${attrs}/>`;
			case "line":
				return `<line x1="0" y1="0" x2="${num(n.width)}" y2="0" ${attrs}/>`;
			case "polygon":
				return `<path d="${pathData(n)}" ${attrs}/>`;
			case "path":
				return `<path d="${pathData(n) ?? ""}"${n.evenOdd ? ` fill-rule="evenodd" clip-rule="evenodd"` : ""} ${attrs}/>`;
			default: {
				if (mixedRadii(n)) return `<path d="${roundRectPath(n.width, n.height, radiiOf(n))}" ${attrs}/>`;
				const r = radiiOf(n)[0];
				return `<rect width="${num(n.width)}" height="${num(n.height)}"${r > 0 ? ` rx="${num(r)}"` : ""} ${attrs}/>`;
			}
		}
	};

	/** A gradient as an SVG paint server, returning its fill attribute. */
	const gradientFill = (n: DNode, g: GradientPaint): string => {
		const gid = `g${uid++}`;
		const stops = sortedStops(g.stops)
			.map((st) => `<stop offset="${num(st.offset)}" stop-color="${st.color}"${st.opacity < 1 ? ` stop-opacity="${num(st.opacity)}"` : ""}/>`)
			.join("");
		if (g.kind === "radial" && g.handles) {
			const p = gradientPoints(g, n.width, n.height);
			const m = [p.end.x - p.start.x, p.end.y - p.start.y, p.side.x - p.start.x, p.side.y - p.start.y, p.start.x, p.start.y].map(num).join(" ");
			defs.push(`<radialGradient id="${gid}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="matrix(${m})">${stops}</radialGradient>`);
		} else if (g.kind === "radial") defs.push(`<radialGradient id="${gid}" cx="0.5" cy="0.5" r="0.5">${stops}</radialGradient>`);
		else {
			const { start, end } = gradientPoints(g, n.width, n.height);
			defs.push(`<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="${num(start.x)}" y1="${num(start.y)}" x2="${num(end.x)}" y2="${num(end.y)}">${stops}</linearGradient>`);
		}
		return `fill="url(#${gid})"${g.opacity < 1 ? ` fill-opacity="${num(g.opacity)}"` : ""}`;
	};

	/** One fill of a shape as SVG. */
	const fillPart = (n: DNode, f: Paint): string => {
		if (f.type === "solid") return shape(n, paintAttr(f.color, f.opacity, "fill"));
		if (f.type === "gradient" && f.kind !== "angular") return shape(n, gradientFill(n, f));
		const clipped = (inner: string) => {
			const cid = `c${uid++}`;
			defs.push(`<clipPath id="${cid}">${shape(n, "")}</clipPath>`);
			return `<g clip-path="url(#${cid})">${inner}</g>`;
		};
		if (f.type === "gradient" || f.type === "shader") {
			const url = rasterPaint(n, f, svgOpts.shaders ?? null);
			if (!url) {
				const first = f.type === "shader" ? f.colors[0] : sortedStops(f.stops)[0]?.color;
				return first ? shape(n, paintAttr(first, f.opacity, "fill")) : "";
			}
			const op = f.opacity < 1 ? ` opacity="${num(f.opacity)}"` : "";
			return clipped(`<image href="${url}" width="${num(n.width)}" height="${num(n.height)}" preserveAspectRatio="none"${op}/>`);
		}
		const data = imageData.get(f.path);
		if (!data) return "";
		const r = imageRect(data.w, data.h, n.width, n.height, f.mode, f.crop, f.scale);
		const op = f.opacity < 1 ? ` opacity="${num(f.opacity)}"` : "";
		if (f.mode === "tile") {
			const pid = `p${uid++}`;
			defs.push(`<pattern id="${pid}" patternUnits="userSpaceOnUse" width="${num(r.width)}" height="${num(r.height)}"><image href="${data.url}" width="${num(r.width)}" height="${num(r.height)}" preserveAspectRatio="none"/></pattern>`);
			return shape(n, `fill="url(#${pid})"${op}`);
		}
		return clipped(`<image href="${data.url}" x="${num(r.x)}" y="${num(r.y)}" width="${num(r.width)}" height="${num(r.height)}" preserveAspectRatio="none"${op}/>`);
	};

	/** One stroke as SVG: inside and outside strokes are drawn twice as wide and clipped or masked to their side. */
	const strokePart = (n: DNode, s: Stroke): string => {
		const align = strokeAlign(n, s);
		const dash = strokeDash(s);
		const width = align === "center" ? s.width : s.width * 2;
		const join = strokeJoin(n, s);
		const cap = strokeCap(n, s);
		const sides = sideWeights(n, s);
		if (sides) {
			const ring = sideRing(n, s, sides);
			if (!dash) return `<path d="${ring}" fill-rule="evenodd" ${paintAttr(s.color, s.opacity, "fill")}/>`;
			const cid = `s${uid++}`;
			defs.push(`<clipPath id="${cid}"><path d="${ring}" clip-rule="evenodd"/></clipPath>`);
			const looks = `fill="none" ${paintAttr(s.color, s.opacity, "stroke")} stroke-dasharray="${dash.map(num).join(" ")}"${join !== "miter" ? ` stroke-linejoin="${join}"` : ""}${cap !== "butt" ? ` stroke-linecap="${cap}"` : ""}`;
			return `<g clip-path="url(#${cid})">${sideLines(n, sides).map((l) => `<path d="${l.d}" ${looks} stroke-width="${num(align === "center" ? l.width : l.width * 2)}"/>`).join("")}</g>`;
		}
		const parts = openStroke(n, s);
		if (parts) {
			// The parts overlap, so a see-through stroke is faded as a whole.
			const whole = s.opacity < 1 && parts.length > 1;
			const drawn = strokePartsSvg(parts, s.width, (kind) => paintAttr(s.color, whole ? 1 : s.opacity, kind)).join("");
			return whole ? `<g opacity="${num(s.opacity)}">${drawn}</g>` : drawn;
		}
		const hand = wobblyOutline(n, s);
		if (hand) return `<path d="${hand}" fill="none" ${paintAttr(s.color, s.opacity, "stroke")} stroke-width="${num(s.width)}" stroke-linejoin="round" stroke-linecap="${dash ? cap : "round"}"${dash ? ` stroke-dasharray="${dash.map(num).join(" ")}"` : ""}/>`;
		const attrs = [
			'fill="none"',
			paintAttr(s.color, s.opacity, "stroke"),
			`stroke-width="${num(width)}"`,
			...(join !== "miter" ? [`stroke-linejoin="${join}"`] : []),
			...(cap !== "butt" ? [`stroke-linecap="${cap}"`] : []),
			...(dash ? [`stroke-dasharray="${dash.map(num).join(" ")}"`] : []),
		].join(" ");
		const drawn = shape(n, attrs);
		if (align === "center") return drawn;
		const id = `s${uid++}`;
		if (align === "inside") {
			defs.push(`<clipPath id="${id}">${shape(n, "")}</clipPath>`);
			return `<g clip-path="url(#${id})">${drawn}</g>`;
		}
		const far = Math.max(n.width, n.height) + s.width * 4 + 10;
		defs.push(`<mask id="${id}" maskUnits="userSpaceOnUse" x="${num(-far)}" y="${num(-far)}" width="${num(n.width + far * 2)}" height="${num(n.height + far * 2)}"><rect x="${num(-far)}" y="${num(-far)}" width="${num(n.width + far * 2)}" height="${num(n.height + far * 2)}" fill="#fff"/>${shape(n, 'fill="#000"')}</mask>`);
		return `<g mask="url(#${id})">${drawn}</g>`;
	};

	/** Children in order, the layers above a mask wrapped in an SVG mask of it. */
	const visitChildren = (kids: string[]): string => {
		let out = "";
		for (let i = 0; i < kids.length; i++) {
			const c = doc.get(kids[i]);
			if (c?.isMask && c.visible) {
				let j = i + 1;
				while (j < kids.length && !doc.get(kids[j])?.isMask) j++;
				const mid = `m${uid++}`;
				defs.push(`<mask id="${mid}" maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000" style="mask-type:alpha">${visit(c.id, null, true)}</mask>`);
				out += `<g mask="url(#${mid})">${kids.slice(i + 1, j).map((k) => visit(k, null)).join("")}</g>`;
				i = j - 1;
				continue;
			}
			out += visit(kids[i], null);
		}
		return out;
	};

	const visit = (id: string, m: number[] | null, asMask = false): string => {
		const n = doc.get(id);
		if (!n || !n.visible || (n.isMask && !asMask)) return "";
		const t = m ? `matrix(${m.map(num).join(" ")})` : `translate(${num(n.x)} ${num(n.y)})${n.rotation ? ` rotate(${num(n.rotation)})` : ""}`;
		const parts: string[] = [];
		let filter = "";
		const fx = n.effects.filter((e) => e.visible && (e.type === "drop-shadow" || e.type === "layer-blur" || e.type === "inner-shadow"));
		if (fx.length) {
			const fid = `f${uid++}`;
			// Each step builds on the result so far (r0, r1, …): shadows go under it, inner shadows over it, a blur over all.
			const prims = [`<feMerge result="r0"><feMergeNode in="SourceGraphic"/></feMerge>`];
			fx.forEach((e, i) => {
				const prev = `r${i}`;
				const next = `r${i + 1}`;
				const spread = e.type === "drop-shadow" || e.type === "inner-shadow" ? (e.spread ?? 0) : 0;
				if (e.type === "drop-shadow") {
					const alpha = spread ? `${next}a` : "SourceAlpha";
					if (spread) prims.push(`<feMorphology in="SourceAlpha" operator="${spread > 0 ? "dilate" : "erode"}" radius="${num(Math.abs(spread))}" result="${alpha}"/>`);
					prims.push(
						`<feGaussianBlur in="${alpha}" stdDeviation="${num(e.blur / 2)}"/>`,
						`<feOffset dx="${num(e.x)}" dy="${num(e.y)}" result="${next}s"/>`,
						`<feFlood flood-color="${e.color}" flood-opacity="${num(e.opacity)}"/>`,
						`<feComposite operator="in" in2="${next}s"/>`,
						// Cut away under the shape when the shadow shouldn't show through see-through fills.
						...(e.showBehind === false ? [`<feComposite operator="out" in2="SourceAlpha"/>`] : []),
						`<feMerge result="${next}"><feMergeNode/><feMergeNode in="${prev}"/></feMerge>`,
					);
				} else if (e.type === "inner-shadow") {
					const alpha = spread > 0 ? `${next}a` : "SourceAlpha";
					if (spread > 0) prims.push(`<feMorphology in="SourceAlpha" operator="erode" radius="${num(spread)}" result="${alpha}"/>`);
					prims.push(
						// The shape's outside, blurred and moved, kept where the shape is.
						`<feComponentTransfer in="${alpha}"><feFuncA type="table" tableValues="1 0"/></feComponentTransfer>`,
						`<feGaussianBlur stdDeviation="${num(e.blur / 2)}"/>`,
						`<feOffset dx="${num(e.x)}" dy="${num(e.y)}"/>`,
						`<feComposite operator="in" in2="SourceAlpha" result="${next}s"/>`,
						`<feFlood flood-color="${e.color}" flood-opacity="${num(e.opacity)}"/>`,
						`<feComposite operator="in" in2="${next}s"/>`,
						`<feMerge result="${next}"><feMergeNode in="${prev}"/><feMergeNode/></feMerge>`,
					);
				} else if (e.type === "layer-blur") {
					prims.push(`<feGaussianBlur in="${prev}" stdDeviation="${num(e.radius / 2)}" result="${next}"/>`);
				}
			});
			const body = prims.join("");
			defs.push(`<filter id="${fid}" x="-50%" y="-50%" width="200%" height="200%">${body}</filter>`);
			filter = ` filter="url(#${fid})"`;
		}
		const fills = n.fills.filter((f) => f.visible);
		const strokes = n.strokes.filter((s) => s.visible && s.width > 0);
		if (n.type === "icon") {
			const solid = fills.filter((f) => f.type === "solid");
			const body = solid.map((f) => (f.type === "solid" ? iconSvgBody(n, f.color, f.opacity) : "")).join("");
			return `<g id="${esc(n.name)}" transform="${t}"${n.opacity < 1 ? ` opacity="${num(n.opacity)}"` : ""}${filter}>${body}</g>`;
		}
		if (n.type === "text" && n.textStyle) {
			const layout = layoutNodeText(n, measurer);
			const s = n.textStyle;
			const align = s.align === "justify" ? "left" : s.align;
			const anchor = align === "left" ? "start" : align === "center" ? "middle" : "end";
			const w = n.textResize === "width" ? layout?.width ?? n.width : n.width;
			const top = layout ? textTop(n, layout) : 0;
			const lh = lineHeightOf(s);
			const solid = fills.find((f) => f.type === "solid");
			const grad = fills.find((f) => f.type === "gradient" && f.kind !== "angular");
			const fillAttr = solid && solid.type === "solid" ? paintAttr(solid.color, solid.opacity, "fill") : grad && grad.type === "gradient" ? gradientFill(n, grad) : 'fill="none"';
			const spans = (layout?.lines ?? [])
				.map((l) => {
					const x = align === "left" ? l.x : align === "center" ? (l.x + w) / 2 : w;
					const y = num(top + l.y + lh / 2);
					const mark = l.marker ? `<tspan x="${num(lineLeft(l, s, w) - markerGap(s))}" y="${y}" text-anchor="end">${esc(l.marker)}</tspan>` : "";
					return `${mark}<tspan x="${num(x)}" y="${y}"${l.space ? ` word-spacing="${num(l.space)}"` : ""}>${esc(l.text) || " "}</tspan>`;
				})
				.join("");
			const looks = [s.case === "small-caps" ? "font-variant-caps:small-caps" : "", featureCss(s) ? `font-feature-settings:${featureCss(s)}` : "", axesCss(s) ? `font-variation-settings:${axesCss(s)}` : ""].filter(Boolean).join(";");
			const more = `${s.italic ? ' font-style="italic"' : ""}${s.decoration ? ` text-decoration="${s.decoration === "underline" ? "underline" : "line-through"}"` : ""}${looks ? ` style="${esc(looks)}"` : ""}`;
			parts.push(
				`<text font-family="${esc(s.fontFamily)}" font-size="${num(s.fontSize)}" font-weight="${s.fontWeight}"${s.letterSpacing ? ` letter-spacing="${num(s.letterSpacing)}"` : ""}${more} text-anchor="${anchor}" dominant-baseline="central" ${fillAttr}>${spans}</text>`,
			);
		} else if (n.type !== "group" || n.booleanOp) {
			if (n.type !== "line") for (const f of fills) parts.push(fillPart(n, f));
		}
		let children = n.type === "group" && n.booleanOp ? "" : visitChildren(n.children);
		if (children && n.type === "frame" && n.clipsContent) {
			const cid = `c${uid++}`;
			defs.push(`<clipPath id="${cid}">${shape(n, "")}</clipPath>`);
			children = `<g clip-path="url(#${cid})">${children}</g>`;
		}
		parts.push(children);
		if (n.type !== "text" && (n.type !== "group" || n.booleanOp)) {
			for (const s of strokes) parts.push(strokePart(n, s));
		}
		const op = n.opacity < 1 ? ` opacity="${num(n.opacity)}"` : "";
		const blend = n.blendMode && n.blendMode !== "normal" ? ` style="mix-blend-mode:${n.blendMode}"` : "";
		return `<g id="${esc(n.name)}" transform="${t}"${op}${blend}${filter}>${parts.join("")}</g>`;
	};

	const body = ids
		.map((id) => {
			const pm = doc.parentMatrix(id);
			const n = doc.must(id);
			const world = multiply(pm, doc.localMatrix(n));
			const m = multiply([1, 0, 0, 1, -b.x, -b.y], world);
			return visit(id, m);
		})
		.join("");
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${b.width}" height="${b.height}" viewBox="0 0 ${b.width} ${b.height}">${defs.length ? `<defs>${defs.join("")}</defs>` : ""}${body}</svg>\n`;
}


/** Draws a layer, or several together, scaled to fit a small canvas, centred, for previews such as the assets list. */
export function drawThumbnail(canvas: HTMLCanvasElement, doc: Doc, id: string | string[], measurer: TextMeasurer, images: ImageSource | null = null, pad = 4, shaders: ShaderSource | null = null): void {
	const ctx = canvas.getContext("2d");
	const ids = (typeof id === "string" ? [id] : id).filter((x) => doc.get(x));
	if (!ctx || !ids.length) return;
	const b = exportBounds(doc, ids);
	const w = canvas.width - pad * 2;
	const h = canvas.height - pad * 2;
	const scale = Math.min(w / Math.max(1, b.width), h / Math.max(1, b.height));
	const ox = pad + (w - b.width * scale) / 2;
	const oy = pad + (h - b.height * scale) / 2;
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.clearRect(0, 0, canvas.width, canvas.height);
	for (const x of ids) {
		const m = multiply([scale, 0, 0, scale, ox - b.x * scale, oy - b.y * scale], doc.parentMatrix(x));
		ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
		drawNode(ctx, doc, x, { measurer, scale, images, shaders });
	}
}
