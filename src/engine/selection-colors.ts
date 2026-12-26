import type { Doc } from "./document";
import type { DNode } from "./types";
import { findVariable, getPath } from "./variables";

/** One place a colour is used: a layer, and the path to the colour in it. */
export interface ColorUse {
	id: string;
	path: string;
}

/** A colour in the selection, with everywhere it is used. */
export interface SelectionColor {
	/** The variable's id, or the colour itself. */
	key: string;
	variable: string | null;
	color: string;
	uses: ColorUse[];
}

/** Whether a colour at a path can follow a variable: solid fills and strokes can, stops and shader colours can't. */
export const canBind = (path: string): boolean => /^(fills|strokes)\.\d+\.color$/.test(path);

/** The paths to every colour a layer's fills and strokes have. */
function colorPaths(n: DNode): string[] {
	// A plain group draws nothing of its own.
	if (n.type === "page" || (n.type === "group" && !n.booleanOp)) return [];
	const out: string[] = [];
	if (n.type !== "line") {
		n.fills.forEach((f, i) => {
			if (f.type === "solid") out.push(`fills.${i}.color`);
			else if (f.type === "gradient") f.stops.forEach((_, k) => out.push(`fills.${i}.stops.${k}.color`));
			else if (f.type === "shader") f.colors.forEach((_, k) => out.push(`fills.${i}.colors.${k}`));
		});
	}
	if (n.type !== "icon") n.strokes.forEach((_, i) => out.push(`strokes.${i}.color`));
	return out;
}

/** The colours of the given layers and all that is in them, in the order they first appear. */
export function selectionColors(doc: Doc, ids: string[]): SelectionColor[] {
	const out = new Map<string, SelectionColor>();
	const seen = new Set<string>();
	const visit = (id: string) => {
		const n = doc.get(id);
		if (!n || seen.has(id)) return;
		seen.add(id);
		for (const path of colorPaths(n)) {
			const value = getPath(n, path);
			if (typeof value !== "string") continue;
			const bound = n.bindings?.[path];
			const variable = bound && findVariable(doc, bound) ? bound : null;
			const color = value.toLowerCase();
			const key = variable ?? color;
			const at = out.get(key);
			if (at) at.uses.push({ id, path });
			else out.set(key, { key, variable, color, uses: [{ id, path }] });
		}
		// Shapes combined into one are drawn in the combined shape's colours.
		if (!n.booleanOp) n.children.forEach(visit);
	};
	ids.forEach(visit);
	return [...out.values()];
}

/** The uses to change: without those in instances that follow a layer changed as well, which would only gain a change of their own. */
export function leadingUses(doc: Doc, uses: ColorUse[]): ColorUse[] {
	const all = new Set(uses.map((u) => `${u.id} ${u.path}`));
	return uses.filter(({ id, path }) => {
		const n = doc.get(id);
		if (!n) return false;
		const own = n.overrides?.some((k) => k === "bindings" || k === path.split(".")[0]);
		return own || !n.sourceId || !all.has(`${n.sourceId} ${path}`);
	});
}
