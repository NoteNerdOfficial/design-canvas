import { type Doc, clone } from "./document";
import type { Editor } from "./editor";
import { findStyle } from "./styles";
import type { DNode } from "./types";
import { findVariable, resolveVariable, setPath } from "./variables";

/** How a layer looks, without its size, place, content or name. A part its kind of layer doesn't have is left out. */
export type CopiedProperties = Pick<DNode, "opacity" | "blendMode" | "effects" | "effectStyleId"> &
	Partial<Pick<DNode, "fills" | "strokes" | "cornerRadius" | "cornerRadii" | "textStyle" | "textStyleId" | "iconStroke" | "lineStart" | "lineEnd" | "bindings">> & { type: DNode["type"] };

const paintable = (n: DNode) => n.type !== "group" || !!n.booleanOp;
const hasFills = (n: DNode) => paintable(n) && n.type !== "line";
const hasStrokes = (n: DNode) => paintable(n) && n.type !== "icon";
const hasCorners = (n: DNode) => n.type === "rect" || n.type === "frame";
/** Layers that can't be seen without a fill, or without a stroke. They keep their own when there is none to paste. */
const needsFill = (n: DNode) => n.type === "text" || n.type === "icon";
const needsStroke = (n: DNode) => n.type === "line" || (n.type === "path" && !n.closed);

/** Takes a layer's look, with the tokens and shared styles it uses. */
export function copyProperties(doc: Doc, id: string): CopiedProperties | null {
	const n = doc.get(id);
	if (!n || n.type === "page") return null;
	const out: CopiedProperties = { type: n.type, opacity: n.opacity, blendMode: n.blendMode, effects: n.effects, effectStyleId: n.effectStyleId, bindings: n.bindings };
	if (hasFills(n)) out.fills = n.fills;
	if (hasStrokes(n)) out.strokes = n.strokes;
	if (hasCorners(n)) Object.assign(out, { cornerRadius: n.cornerRadius, cornerRadii: n.cornerRadii });
	if (n.type === "text") Object.assign(out, { textStyle: n.textStyle, textStyleId: n.textStyleId });
	if (n.type === "icon") out.iconStroke = n.iconStroke;
	if (needsStroke(n)) Object.assign(out, { lineStart: n.lineStart, lineEnd: n.lineEnd });
	return clone(out);
}

/** Gives layers a copied look, as one step to undo. Each takes the parts its kind of layer has. */
export function pasteProperties(ed: Editor, ids: string[], look: CopiedProperties): void {
	const doc = ed.doc;
	ed.updateNodes(
		ids,
		(n) => {
			if (n.type === "page") return;
			const from = clone(look);
			// The property names replaced here, whose tokens are replaced with them.
			const taken = new Set<string>(["opacity", "effects"]);
			const put = <K extends keyof DNode>(key: K, value: DNode[K] | undefined) => {
				taken.add(key);
				if (value === undefined) delete n[key];
				else n[key] = value;
			};
			n.opacity = from.opacity;
			n.effects = from.effects;
			put("blendMode", from.blendMode);
			// A style from another design isn't in this one: the values come without it.
			put("effectStyleId", findStyle(doc, from.effectStyleId)?.id);
			if (from.fills && hasFills(n) && (from.fills.length || !needsFill(n))) put("fills", from.fills);
			if (from.strokes && hasStrokes(n) && (from.strokes.length || !needsStroke(n))) put("strokes", from.strokes);
			if (from.cornerRadius !== undefined && hasCorners(n)) {
				put("cornerRadius", from.cornerRadius);
				put("cornerRadii", from.cornerRadii);
			}
			if (from.type === "text" && n.type === "text") {
				put("textStyle", from.textStyle);
				put("textStyleId", findStyle(doc, from.textStyleId)?.id);
			}
			if (from.type === "icon" && n.type === "icon") put("iconStroke", from.iconStroke);
			// Only open outlines are copied with ends.
			if ("lineStart" in look && needsStroke(n)) {
				put("lineStart", from.lineStart);
				put("lineEnd", from.lineEnd);
			}
			const replaced = (path: string) => taken.has(path.split(".")[0]);
			const bindings = Object.fromEntries([
				...Object.entries(n.bindings ?? {}).filter(([path]) => !replaced(path)),
				...Object.entries(from.bindings ?? {}).filter(([path, id]) => replaced(path) && findVariable(doc, id)),
			]);
			put("bindings", Object.keys(bindings).length ? bindings : undefined);
			// In this layer's own mode, which can differ from where it was copied. Otherwise the copied value reads as a change by hand.
			for (const [path, id] of Object.entries(bindings)) {
				const value = resolveVariable(doc, n.id, id);
				if (value !== undefined) setPath(n, path, value);
			}
		},
		undefined,
		"Paste properties",
	);
}
