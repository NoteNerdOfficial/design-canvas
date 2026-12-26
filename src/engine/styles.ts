import { clone, newId, type Transaction } from "./document";
import type { Editor } from "./editor";
import type { DNode, SharedStyle } from "./types";
import { sameText } from "./text-options";
import { variableHolder } from "./variables";
import type { Doc } from "./document";

export type StyleKind = SharedStyle["kind"];

/** The file's shared styles, kept on the first page like its variables. */
export function sharedStyles(doc: Doc, kind?: StyleKind): SharedStyle[] {
	const all = variableHolder(doc)?.styles ?? [];
	return kind ? all.filter((s) => s.kind === kind) : all;
}

export function findStyle(doc: Doc, id: string | undefined): SharedStyle | undefined {
	return id ? sharedStyles(doc).find((s) => s.id === id) : undefined;
}

/** The style a layer uses, of one kind. */
export function styleIdOf(n: DNode, kind: StyleKind): string | undefined {
	return kind === "text" ? n.textStyleId : n.effectStyleId;
}

/** Whether a layer still looks exactly like its style, or was changed since. */
export function matchesStyle(n: DNode, style: SharedStyle): boolean {
	if (style.kind === "text") return sameText(n.textStyle, style.text);
	return JSON.stringify(n.effects) === JSON.stringify(style.effects ?? []);
}

/** Every layer that uses a style. */
export function styleUsers(doc: Doc, styleId: string): DNode[] {
	return [...doc.nodes.values()].filter((n) => n.textStyleId === styleId || n.effectStyleId === styleId);
}

function copyInto(n: DNode, style: SharedStyle): void {
	if (style.kind === "text") {
		if (n.type !== "text" || !style.text) return;
		n.textStyle = clone(style.text);
		n.textStyleId = style.id;
	} else {
		n.effects = clone(style.effects ?? []);
		n.effectStyleId = style.id;
	}
}

/** A name not yet taken by a style of the kind, such as "Text style 2". */
export function nextStyleName(doc: Doc, kind: StyleKind): string {
	const base = kind === "text" ? "Text style" : "Effect style";
	const taken = new Set(sharedStyles(doc, kind).map((s) => s.name));
	for (let i = 1; ; i++) {
		const name = i === 1 ? base : `${base} ${i}`;
		if (!taken.has(name)) return name;
	}
}

/** Makes a style from a layer's text style or effects and attaches the layer, inside an edit. */
export function createStyleIn(ed: Editor, tx: Transaction, kind: StyleKind, fromId: string, name?: string): SharedStyle {
	const doc = ed.doc;
	const src = doc.must(fromId);
	if (kind === "text" && src.type !== "text") throw new Error("a text style comes from a text layer");
	const style: SharedStyle = {
		id: newId(),
		name: name?.trim() || nextStyleName(doc, kind),
		kind,
		...(kind === "text" ? { text: clone(src.textStyle) } : { effects: clone(src.effects) }),
	};
	const holder = variableHolder(doc);
	if (!holder) throw new Error("the design has no page");
	tx.mutate(holder.id, (h) => (h.styles = [...(h.styles ?? []), style]));
	tx.mutate(fromId, (n) => (kind === "text" ? (n.textStyleId = style.id) : (n.effectStyleId = style.id)));
	return style;
}

/** Makes a style from a layer's text style or effects, and attaches the layer to it. */
export function createStyle(ed: Editor, kind: StyleKind, fromId: string, name?: string): SharedStyle {
	return ed.transact(`New ${kind} style`, (tx) => createStyleIn(ed, tx, kind, fromId, name));
}

/** Gives layers a style's values and attaches them, inside an edit. */
export function applyStyleIn(ed: Editor, tx: Transaction, ids: string[], style: SharedStyle): void {
	for (const id of ids) {
		const n = ed.doc.get(id);
		if (!n || (style.kind === "text" && n.type !== "text")) continue;
		tx.mutate(id, (m) => copyInto(m, style));
		if (style.kind === "text") ed.fitText(tx, id);
	}
}

/** Gives layers a style's values and attaches them to it. */
export function applyStyle(ed: Editor, ids: string[], styleId: string): void {
	const style = findStyle(ed.doc, styleId);
	if (style) ed.transact(`Apply ${style.name}`, (tx) => applyStyleIn(ed, tx, ids, style));
}

/** Takes a layer's current values into its style, and passes them to every layer using it. */
export function updateStyleFrom(ed: Editor, fromId: string, kind: StyleKind): void {
	const doc = ed.doc;
	const src = doc.must(fromId);
	const style = findStyle(doc, styleIdOf(src, kind));
	if (!style || style.library) return;
	ed.transact(`Update ${style.name}`, (tx) => {
		const holder = variableHolder(doc)!;
		const next: SharedStyle = { ...style, ...(kind === "text" ? { text: clone(src.textStyle) } : { effects: clone(src.effects) }) };
		tx.mutate(holder.id, (h) => (h.styles = (h.styles ?? []).map((s) => (s.id === style.id ? next : s))));
		for (const n of styleUsers(doc, style.id)) {
			if (styleIdOf(n, kind) !== style.id) continue;
			tx.mutate(n.id, (m) => copyInto(m, next));
			if (kind === "text") ed.fitText(tx, n.id);
		}
	});
}

/** Puts layers back to their style's values, undoing changes made to them since. */
export function resetToStyle(ed: Editor, ids: string[], kind: StyleKind): void {
	ed.transact("Reset to style", (tx) => {
		for (const id of ids) {
			const style = findStyle(ed.doc, styleIdOf(ed.doc.must(id), kind));
			if (!style) continue;
			tx.mutate(id, (m) => copyInto(m, style));
			if (kind === "text") ed.fitText(tx, id);
		}
	});
}

/** Unhooks layers from their style; they keep how they look. */
export function detachStyle(ed: Editor, ids: string[], kind: StyleKind): void {
	ed.updateNodes(ids, (n) => (kind === "text" ? delete n.textStyleId : delete n.effectStyleId), undefined, "Detach style");
}

export function renameStyle(ed: Editor, styleId: string, name: string): void {
	const holder = variableHolder(ed.doc);
	if (!holder || !name.trim() || findStyle(ed.doc, styleId)?.library) return;
	ed.transact("Rename style", (tx) => tx.mutate(holder.id, (h) => (h.styles = (h.styles ?? []).map((s) => (s.id === styleId ? { ...s, name: name.trim() } : s)))));
}

/** Removes a style; the layers using it keep how they look. */
export function deleteStyle(ed: Editor, styleId: string): void {
	const holder = variableHolder(ed.doc);
	if (!holder || findStyle(ed.doc, styleId)?.library) return;
	ed.transact("Delete style", (tx) => {
		for (const n of styleUsers(ed.doc, styleId)) tx.mutate(n.id, (m) => (m.textStyleId === styleId ? delete m.textStyleId : delete m.effectStyleId));
		tx.mutate(holder.id, (h) => (h.styles = (h.styles ?? []).filter((s) => s.id !== styleId)));
	});
}
