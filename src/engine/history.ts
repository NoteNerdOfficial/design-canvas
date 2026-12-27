import { Doc, type Transaction, clone, newId } from "./document";
import { weightText } from "./stroke";
import type { DNode, NodeType, Paint, Stroke } from "./types";

/** What changed between two versions of a design, by layer id. */
export interface DocDiff {
	added: string[];
	removed: string[];
	changed: string[];
}

function own(n: DNode): string {
	// A layer's own properties: its children are compared on their own.
	const { children: _children, ...rest } = n;
	void _children;
	return JSON.stringify(rest);
}

/** Layers added, removed and changed from an older version to a newer one. Pages are left out. */
export function diffDocs(older: Doc, newer: Doc): DocDiff {
	const added: string[] = [];
	const removed: string[] = [];
	const changed: string[] = [];
	for (const [id, n] of newer.nodes) {
		if (n.type === "page") continue;
		const was = older.get(id);
		if (!was) added.push(id);
		else if (own(was) !== own(n)) changed.push(id);
	}
	for (const [id, n] of older.nodes) if (n.type !== "page" && !newer.get(id)) removed.push(id);
	// Copies of a library's components aren't on a page anyone sees.
	const seen = (doc: Doc) => (id: string) => !doc.pageOf(id)?.libraryOf;
	return { added: added.filter(seen(newer)), removed: removed.filter(seen(older)), changed: changed.filter(seen(newer)) };
}

/**
 * Keeps only the outermost of a set of layers: when a frame and the layers in
 * it all changed, the frame alone is enough to point at.
 */
export function outermost(doc: Doc, ids: string[]): string[] {
	const set = new Set(ids);
	return ids.filter((id) => {
		let p = doc.get(id)?.parent;
		while (p) {
			if (set.has(p)) return false;
			p = doc.get(p)?.parent ?? null;
		}
		return true;
	});
}

export type ChangeKind = "added" | "removed" | "changed";

/** One layer that changed, in words. */
export interface LayerChange {
	id: string;
	kind: ChangeKind;
	name: string;
	type: NodeType;
	/** What changed, one short phrase each, such as "Fill #5b4fe0 → #3b82f6". */
	details: string[];
}

/** The changes inside one top-level frame (or a layer sitting on the page by itself). */
export interface FrameChange {
	id: string;
	name: string;
	/** The frame itself was added or removed, not only things in it. */
	kind: ChangeKind;
	counts: Record<ChangeKind, number>;
	layers: LayerChange[];
}

const round = (n: number) => Math.round(n * 100) / 100;
const px = (n: number) => `${round(n)}`;
const pct = (n: number) => `${Math.round(n * 100)}%`;
const quote = (t: string) => {
	const one = t.replace(/\s+/g, " ").trim();
	return `"${one.length > 40 ? `${one.slice(0, 39)}…` : one}"`;
};

function paintText(p: Paint | undefined): string {
	if (!p) return "none";
	if (p.type === "solid") return p.opacity < 1 ? `${p.color} at ${pct(p.opacity)}` : p.color;
	if (p.type === "image") return "an image";
	if (p.type === "shader") return "a shader";
	return `a ${p.type.replace(/-/g, " ")}`;
}

function strokeText(n: DNode, s: Stroke | undefined): string {
	return s ? `${s.color}${s.opacity < 1 ? ` at ${pct(s.opacity)}` : ""}, ${weightText(n, s)}` : "none";
}

/** A property's key in words, for changes without a phrase of their own: "cornerRadii" becomes "corner radii". */
function words(key: string): string {
	return key.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
}

/**
 * What changed about a layer, as short phrases a person can scan: moved,
 * resized, a new fill colour, edited text. Properties without a phrase of
 * their own are named at the end.
 */
export function describeChange(was: DNode, now: DNode): string[] {
	const out: string[] = [];
	const seen = new Set<string>(["id", "children", "parent", "overrides", "sourceId"]);
	const same = (k: keyof DNode) => {
		seen.add(k);
		return JSON.stringify(was[k] ?? null) === JSON.stringify(now[k] ?? null);
	};
	if (!same("name")) out.push(`Renamed ${quote(was.name)} → ${quote(now.name)}`);
	if (!same("type")) out.push(`Turned from ${was.type} into ${now.type}`);
	const dx = now.x - was.x;
	const dy = now.y - was.y;
	seen.add("x").add("y");
	if (dx || dy) {
		const parts = [dx ? `${px(Math.abs(dx))} ${dx > 0 ? "right" : "left"}` : "", dy ? `${px(Math.abs(dy))} ${dy > 0 ? "down" : "up"}` : ""].filter(Boolean);
		out.push(`Moved ${parts.join(", ")}`);
	}
	seen.add("width").add("height");
	if (was.width !== now.width || was.height !== now.height) out.push(`Resized ${px(was.width)}×${px(was.height)} → ${px(now.width)}×${px(now.height)}`);
	if (!same("rotation")) out.push(`Rotated ${px(was.rotation)}° → ${px(now.rotation)}°`);
	if (!same("visible")) out.push(now.visible ? "Shown" : "Hidden");
	if (!same("locked")) out.push(now.locked ? "Locked" : "Unlocked");
	if (!same("opacity")) out.push(`Opacity ${pct(was.opacity)} → ${pct(now.opacity)}`);
	if (!same("text")) out.push(was.text && now.text ? `Text ${quote(was.text)} → ${quote(now.text)}` : now.text ? `Text ${quote(now.text)}` : "Text removed");
	if (!same("fills")) {
		const a = was.fills ?? [];
		const b = now.fills ?? [];
		if (a.length <= 1 && b.length <= 1) out.push(now.type === "icon" || now.type === "text" ? `Colour ${paintText(a[0])} → ${paintText(b[0])}` : `Fill ${paintText(a[0])} → ${paintText(b[0])}`);
		else out.push(a.length === b.length ? "Fills changed" : `Fills: ${a.length} → ${b.length}`);
	}
	if (!same("strokes")) {
		const a = was.strokes ?? [];
		const b = now.strokes ?? [];
		if (a.length <= 1 && b.length <= 1) out.push(`Stroke ${strokeText(was, a[0])} → ${strokeText(now, b[0])}`);
		else out.push(a.length === b.length ? "Strokes changed" : `Strokes: ${a.length} → ${b.length}`);
	}
	if (!same("effects")) {
		const a = was.effects ?? [];
		const b = now.effects ?? [];
		out.push(b.length > a.length ? `Effect added (${b.length})` : b.length < a.length ? `Effect removed (${b.length} left)` : "Effects changed");
	}
	if (!same("cornerRadius") || !same("cornerRadii")) {
		const r = (n: DNode) => (n.cornerRadii ? n.cornerRadii.map(px).join(" ") : px(n.cornerRadius ?? 0));
		out.push(`Corner radius ${r(was)} → ${r(now)}`);
	}
	if (!same("textStyle")) {
		const a = was.textStyle;
		const b = now.textStyle;
		if (a && b) {
			if (a.fontFamily !== b.fontFamily) out.push(`Font ${a.fontFamily} → ${b.fontFamily}`);
			if (a.fontSize !== b.fontSize) out.push(`Font size ${px(a.fontSize)} → ${px(b.fontSize)}`);
			if (a.fontWeight !== b.fontWeight) out.push(`Weight ${a.fontWeight} → ${b.fontWeight}`);
			if (a.lineHeight !== b.lineHeight) out.push(`Line height ${a.lineHeight === null ? "auto" : px(a.lineHeight)} → ${b.lineHeight === null ? "auto" : px(b.lineHeight)}`);
			if (a.letterSpacing !== b.letterSpacing) out.push(`Letter spacing ${px(a.letterSpacing)} → ${px(b.letterSpacing)}`);
			if (a.align !== b.align) out.push(`Aligned ${a.align} → ${b.align}`);
			const names = { italic: "Italic", valign: "Vertical alignment", case: "Case", decoration: "Decoration", list: "List", paragraphSpacing: "Paragraph spacing", paragraphIndent: "Paragraph indent", maxLines: "Line limit", balance: "Balanced lines", trim: "Vertical trim", features: "Font features", axes: "Font axes" } as const;
			for (const k of Object.keys(names) as (keyof typeof names)[]) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.push(`${names[k]} changed`);
		} else out.push("Text style changed");
	}
	if (!same("layout")) {
		const a = was.layout;
		const b = now.layout;
		if (!a && b) out.push(`Auto layout added (${b.direction})`);
		else if (a && !b) out.push("Auto layout removed");
		else if (a && b) {
			if (a.direction !== b.direction) out.push(`Layout ${a.direction} → ${b.direction}`);
			if (a.gap !== b.gap) out.push(`Gap ${px(a.gap)} → ${px(b.gap)}`);
			if (JSON.stringify(a.padding) !== JSON.stringify(b.padding)) {
				const p = (l: typeof a) => [l.padding.top, l.padding.right, l.padding.bottom, l.padding.left].map(px).join(" ");
				out.push(`Padding ${p(a)} → ${p(b)}`);
			}
			if (a.justify !== b.justify || a.align !== b.align || a.columns !== b.columns || a.rowGap !== b.rowGap) out.push("Layout alignment changed");
		}
	}
	if (!same("interactions") || !same("interaction")) out.push("Prototype links changed");
	if (!same("icon")) out.push(`Icon ${was.icon ?? "none"} → ${now.icon ?? "none"}`);
	const rest = new Set<string>();
	for (const k of new Set([...Object.keys(was), ...Object.keys(now)])) {
		if (seen.has(k)) continue;
		if (JSON.stringify(was[k as keyof DNode] ?? null) !== JSON.stringify(now[k as keyof DNode] ?? null)) rest.add(words(k));
	}
	if (rest.size) out.push(`Changed ${[...rest].join(", ")}`);
	return out.length ? out : ["Changed"];
}

/** The layer on the page that holds a layer: itself when it sits on the page. */
function topOf(doc: Doc, id: string): string | null {
	let n = doc.get(id);
	while (n?.parent) {
		const p = doc.get(n.parent);
		if (!p) return null;
		if (p.type === "page") return n.id;
		n = p;
	}
	return null;
}

function pageOfNode(doc: Doc, id: string): string | null {
	let n = doc.get(id);
	while (n?.parent) n = doc.get(n.parent);
	return n?.type === "page" ? n.id : null;
}

/**
 * The changes on one page, grouped by the frame they are in, in the page's
 * order (frames that were removed come last). Inside an added or removed
 * frame only the frame itself is listed; changed layers are each listed with
 * what changed about them.
 */
export function changesByFrame(older: Doc | null, newer: Doc, diff: DocDiff, pageId: string): FrameChange[] {
	const groups = new Map<string, FrameChange>();
	const group = (top: string, doc: Doc): FrameChange => {
		let g = groups.get(top);
		if (!g) {
			const n = doc.must(top);
			g = { id: top, name: n.name, kind: "changed", counts: { added: 0, removed: 0, changed: 0 }, layers: [] };
			groups.set(top, g);
		}
		return g;
	};
	const add = (doc: Doc, ids: string[], kind: ChangeKind) => {
		for (const id of outermost(doc, ids)) {
			if (pageOfNode(doc, id) !== pageId) continue;
			const top = topOf(doc, id);
			if (!top) continue;
			const g = group(top, doc);
			const n = doc.must(id);
			if (id === top && kind !== "changed") g.kind = kind;
			let details: string[];
			if (kind === "changed") details = older?.get(id) ? describeChange(older.must(id), n) : ["Changed"];
			else {
				let inside = 0;
				const count = (x: string) => doc.get(x)?.children.forEach((c) => (inside++, count(c)));
				count(id);
				details = inside ? [`${kind === "added" ? "Added" : "Removed"} with ${inside} ${inside === 1 ? "layer" : "layers"} inside`] : [];
			}
			g.counts[kind]++;
			g.layers.push({ id, kind, name: n.name, type: n.type, details });
		}
	};
	// A changed layer inside an added or removed one is already covered by it.
	add(newer, diff.added, "added");
	if (older) add(older, diff.removed, "removed");
	add(newer, diff.changed.filter((id) => !diff.added.some((a) => isInside(newer, id, a))), "changed");
	const order = [...(newer.get(pageId)?.children ?? []), ...(older?.get(pageId)?.children ?? [])];
	const rank = (id: string) => {
		const i = order.indexOf(id);
		return i < 0 ? order.length : i;
	};
	const list = [...groups.values()].sort((a, b) => rank(a.id) - rank(b.id));
	// Inside a frame, the frame first, then its layers from top to bottom, left to right.
	for (const g of list) {
		const pos = (l: LayerChange) => {
			const d = l.kind === "removed" ? older : newer;
			const b = d?.get(l.id) ? d.worldBounds(l.id) : { x: 0, y: 0 };
			return [l.id === g.id ? -1 : 0, Math.round(b.y), Math.round(b.x)];
		};
		g.layers.sort((a, b) => {
			const pa = pos(a);
			const pb = pos(b);
			return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
		});
	}
	return list;
}

function isInside(doc: Doc, id: string, ancestor: string): boolean {
	let p = doc.get(id)?.parent;
	while (p) {
		if (p === ancestor) return true;
		p = doc.get(p)?.parent ?? null;
	}
	return false;
}

/**
 * Puts one frame or layer, with everything in it, back as it was in another
 * version; the rest of the design stays as it is. It goes where it was: in
 * the parent it had, or where it is now when that parent is gone. Returns
 * the ids of what was put back.
 */
export function restoreLayer(tx: Transaction, from: Doc, id: string): string[] {
	const doc = tx.doc;
	const was = from.must(id);
	const now = doc.get(id);
	const usable = (p: string | null | undefined): p is string => !!p && !!doc.get(p) && p !== id && !doc.isAncestor(id, p);
	const parent = [was.parent, now?.parent].find(usable);
	if (!parent) throw new Error("the page or frame it was in is gone");
	const ids = [id, ...from.descendants(id).map((n) => n.id)];
	if (ids.some((x) => x === parent || doc.isAncestor(x, parent))) throw new Error("the frame it was in has moved inside it");

	let index = now?.parent === parent ? doc.must(parent).children.indexOf(id) : undefined;
	for (const x of ids) tx.remove(x);
	if (index === undefined) {
		// After whichever of the layers that were under it is still there.
		const children = doc.must(parent).children;
		const before = from.get(was.parent)?.children ?? [];
		const under = before.slice(0, before.indexOf(id)).reverse().find((x) => children.includes(x));
		index = under ? children.indexOf(under) + 1 : was.parent === parent ? 0 : children.length;
	}
	const put = (x: string, into: string, at?: number) => {
		const n = clone(from.must(x));
		const children = n.children;
		n.children = [];
		tx.insert(n, into, at);
		for (const c of children) put(c, x);
	};
	put(id, parent, index);
	return ids;
}

/** Room between a copy from an older version and what is on the page. */
const COPY_GAP = 80;

/**
 * Adds one frame or layer from another version beside the one there is now,
 * which stays as it is. The copy goes on the page, to the right of the frame
 * the layer is in and clear of the others, so no layout moves to fit it.
 * It keeps its tokens and styles, but not its links to notes and components:
 * those would bring it up to date, and it is there to show how it was.
 * Returns the ids of the copy, its top layer first.
 */
export function copyLayer(tx: Transaction, from: Doc, id: string): string[] {
	const doc = tx.doc;
	const top = topOf(doc, id);
	const page = pageOfNode(doc, id);
	if (!top || !page) throw new Error("it isn't in the design any more");
	const originals = [id, ...from.descendants(id).map((n) => n.id)];
	const ids = new Map(originals.map((x) => [x, newId()]));
	const put = (x: string, into: string) => {
		const n = clone(from.must(x));
		const children = n.children;
		n.id = ids.get(x)!;
		n.children = [];
		for (const k of ["instanceOf", "sourceId", "overrides", "isComponent", "isComponentSet", "textFrom"] as const) delete n[k];
		for (const i of [...(n.interactions ?? []), ...(n.interaction ? [n.interaction] : [])]) if (i.target) i.target = ids.get(i.target) ?? i.target;
		if (x === id) {
			// On the page there is nothing to mask, fill, scroll with or be pinned to.
			for (const k of ["isMask", "absolute", "constraints", "scrollFixed"] as const) delete n[k];
			if (n.sizing) n.sizing = { h: n.sizing.h === "fill" ? "fixed" : n.sizing.h, v: n.sizing.v === "fill" ? "fixed" : n.sizing.v };
			const w = from.worldMatrix(id);
			n.rotation = Math.round(((Math.atan2(w[1], w[0]) * 180) / Math.PI) * 100) / 100;
			// The light or dark it was shown in may have come from a frame around it.
			const modes = Object.assign({}, ...from.ancestors(id).map((a) => a.modes ?? {}).reverse(), n.modes ?? {}) as Record<string, string>;
			if (Object.keys(modes).length) n.modes = modes;
		}
		tx.insert(n, into);
		for (const c of children) put(c, n.id);
	};
	put(id, page);

	const root = ids.get(id)!;
	const beside = doc.worldBounds(top);
	const b = doc.worldBounds(root);
	let x = beside.x + beside.width + COPY_GAP;
	const others = doc
		.must(page)
		.children.filter((c) => c !== root)
		.map((c) => doc.worldBounds(c))
		.filter((r) => r.y < beside.y + b.height && r.y + r.height > beside.y)
		.sort((p, q) => p.x - q.x);
	for (const r of others) if (r.x < x + b.width && r.x + r.width > x) x = r.x + r.width + COPY_GAP;
	tx.mutate(root, (n) => {
		n.x += Math.round(x - b.x);
		n.y += Math.round(beside.y - b.y);
	});
	return [...ids.values()];
}
