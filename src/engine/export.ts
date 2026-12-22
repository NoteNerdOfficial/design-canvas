import { iconSvgBody } from "./icons";
import { Doc } from "./document";
import { Rect, multiply } from "./geometry";
import { ImageSource, imagePathsIn, imageRect } from "./images";
import { drawNode } from "./render";
import { TextMeasurer, layoutNodeText, lineHeightOf } from "./text";
import { DNode } from "./types";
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
			if (e.type === "drop-shadow") pad = Math.max(pad, e.blur + Math.max(Math.abs(e.x), Math.abs(e.y)));
			else pad = Math.max(pad, e.radius * 2);
		}
		const sw = Math.max(0, ...n.strokes.filter((s) => s.visible).map((s) => s.width / 2));
		pad += sw;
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
export async function exportPng(doc: Doc, ids: string[], measurer: TextMeasurer, scale = 2, images: ImageSource | null = null, type: "image/png" | "image/jpeg" = "image/png"): Promise<ArrayBuffer> {
	if (images) await Promise.all(imagePathsIn(subtree(doc, ids)).map((p) => images.load(p)));
	const b = exportBounds(doc, ids);
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.round(b.width * scale));
	canvas.height = Math.max(1, Math.round(b.height * scale));
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Canvas 2D is not available");
	// JPEG has no transparency: what isn't drawn is white, not black.
	if (type === "image/jpeg") {
		ctx.fillStyle = "#ffffff";
		ctx.fillRect(0, 0, canvas.width, canvas.height);
	}
	for (const id of ids) {
		const pm = doc.parentMatrix(id);
		const m = multiply([scale, 0, 0, scale, -b.x * scale, -b.y * scale], pm);
		ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
		drawNode(ctx, doc, id, { measurer, scale, images });
	}
	const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92));
	if (!blob) throw new Error("Could not encode the image");
	return blob.arrayBuffer();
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

/** Builds an SVG of nodes, keeping layers as groups so it opens editable elsewhere. */
export function exportSvg(doc: Doc, ids: string[], measurer: TextMeasurer, imageData: Map<string, { url: string; w: number; h: number }> = new Map()): string {
	const b = exportBounds(doc, ids);
	const defs: string[] = [];
	let uid = 0;

	const shape = (n: DNode, attrs: string): string => {
		switch (n.type) {
			case "ellipse":
				if (isArc(n)) return `<path d="${arcPathData(n)}" ${attrs}/>`;
				return `<ellipse cx="${num(n.width / 2)}" cy="${num(n.height / 2)}" rx="${num(n.width / 2)}" ry="${num(n.height / 2)}" ${attrs}/>`;
			case "line":
				if (n.lineStart === "arrow" || n.lineEnd === "arrow") return `<path d="${pathData(n)}" fill="none" stroke-linejoin="round" stroke-linecap="round" ${attrs}/>`;
				return `<line x1="0" y1="0" x2="${num(n.width)}" y2="0" ${attrs}/>`;
			case "polygon":
				return `<path d="${pathData(n)}" stroke-linejoin="round" ${attrs}/>`;
			case "path":
				return `<path d="${pathData(n) ?? ""}" stroke-linejoin="round" stroke-linecap="round" ${attrs}/>`;
			default: {
				if (mixedRadii(n)) return `<path d="${roundRectPath(n.width, n.height, radiiOf(n))}" ${attrs}/>`;
				const r = radiiOf(n)[0];
				return `<rect width="${num(n.width)}" height="${num(n.height)}"${r > 0 ? ` rx="${num(r)}"` : ""} ${attrs}/>`;
			}
		}
	};

	const visit = (id: string, m: number[] | null): string => {
		const n = doc.get(id);
		if (!n || !n.visible) return "";
		const t = m ? `matrix(${m.map(num).join(" ")})` : `translate(${num(n.x)} ${num(n.y)})${n.rotation ? ` rotate(${num(n.rotation)})` : ""}`;
		const parts: string[] = [];
		let filter = "";
		const fx = n.effects.filter((e) => e.visible);
		if (fx.length) {
			const fid = `f${uid++}`;
			const prims = fx
				.map((e) =>
					e.type === "drop-shadow"
						? `<feDropShadow dx="${num(e.x)}" dy="${num(e.y)}" stdDeviation="${num(e.blur / 2)}" flood-color="${e.color}" flood-opacity="${num(e.opacity)}"/>`
						: `<feGaussianBlur stdDeviation="${num(e.radius / 2)}"/>`,
				)
				.join("");
			defs.push(`<filter id="${fid}" x="-50%" y="-50%" width="200%" height="200%">${prims}</filter>`);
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
			const anchor = s.align === "left" ? "start" : s.align === "center" ? "middle" : "end";
			const w = n.textResize === "width" ? layout?.width ?? n.width : n.width;
			const x = s.align === "left" ? 0 : s.align === "center" ? w / 2 : w;
			const lh = lineHeightOf(s);
			const fill = fills.find((f) => f.type === "solid");
			const spans = (layout?.lines ?? [])
				.map((l, i) => `<tspan x="${num(x)}" y="${num(i * lh + lh / 2)}">${esc(l.text) || " "}</tspan>`)
				.join("");
			parts.push(
				`<text font-family="${esc(s.fontFamily)}" font-size="${num(s.fontSize)}" font-weight="${s.fontWeight}"${s.letterSpacing ? ` letter-spacing="${num(s.letterSpacing)}"` : ""} text-anchor="${anchor}" dominant-baseline="central" ${fill && fill.type === "solid" ? paintAttr(fill.color, fill.opacity, "fill") : 'fill="none"'}>${spans}</text>`,
			);
		} else if (n.type !== "group") {
			for (const f of fills) {
				if (n.type === "line") continue;
				if (f.type === "solid") {
					parts.push(shape(n, paintAttr(f.color, f.opacity, "fill")));
					continue;
				}
				const data = imageData.get(f.path);
				if (!data) continue;
				const cid = `c${uid++}`;
				defs.push(`<clipPath id="${cid}">${shape(n, "")}</clipPath>`);
				const r = imageRect(data.w, data.h, n.width, n.height, f.mode);
				const op = f.opacity < 1 ? ` opacity="${num(f.opacity)}"` : "";
				parts.push(`<g clip-path="url(#${cid})"><image href="${data.url}" x="${num(r.x)}" y="${num(r.y)}" width="${num(r.width)}" height="${num(r.height)}" preserveAspectRatio="none"${op}/></g>`);
			}
		}
		let children = n.children.map((c) => visit(c, null)).join("");
		if (children && n.type === "frame" && n.clipsContent) {
			const cid = `c${uid++}`;
			defs.push(`<clipPath id="${cid}">${shape(n, "")}</clipPath>`);
			children = `<g clip-path="url(#${cid})">${children}</g>`;
		}
		parts.push(children);
		if (n.type !== "text" && n.type !== "group") {
			for (const s of strokes) parts.push(shape(n, `fill="none" ${paintAttr(s.color, s.opacity, "stroke")} stroke-width="${num(s.width)}"`));
		}
		const op = n.opacity < 1 ? ` opacity="${num(n.opacity)}"` : "";
		return `<g id="${esc(n.name)}" transform="${t}"${op}${filter}>${parts.join("")}</g>`;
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


/** Draws a layer scaled to fit a small canvas, centred, for previews such as the assets list. */
export function drawThumbnail(canvas: HTMLCanvasElement, doc: Doc, id: string, measurer: TextMeasurer, images: ImageSource | null = null, pad = 4): void {
	const ctx = canvas.getContext("2d");
	if (!ctx || !doc.get(id)) return;
	const b = exportBounds(doc, [id]);
	const w = canvas.width - pad * 2;
	const h = canvas.height - pad * 2;
	const scale = Math.min(w / Math.max(1, b.width), h / Math.max(1, b.height));
	const ox = pad + (w - b.width * scale) / 2;
	const oy = pad + (h - b.height * scale) / 2;
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.clearRect(0, 0, canvas.width, canvas.height);
	const m = multiply([scale, 0, 0, scale, ox - b.x * scale, oy - b.y * scale], doc.parentMatrix(id));
	ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
	drawNode(ctx, doc, id, { measurer, scale, images });
}
