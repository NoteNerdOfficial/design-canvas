import type { Doc, Transaction } from "./document";
import { rectContainsRect } from "./geometry";
import type { DNode } from "./types";

/**
 * Areas: named regions of the page, always behind everything else. What
 * lies fully inside one goes with it, but stays a layer of the page, so a
 * frame in an area is still a screen with its own name, links and sheet.
 */

export const isArea = (n: DNode | null | undefined): boolean => n?.kit?.kind === "area";

/** How an area looks: see-through, so it suits a light or a dark canvas. */
export function areaProps(): Partial<DNode> {
	return {
		kit: { kind: "area" },
		fills: [{ type: "solid", color: "#808080", opacity: 0.1, visible: true }],
		strokes: [{ color: "#808080", opacity: 0.3, width: 1, visible: true, align: "inside" }],
		cornerRadius: 8,
		clipsContent: false,
	};
}

/** What lies fully inside an area. Connectors and their labels are left out: they follow what they join. */
export function areaContents(doc: Doc, id: string): string[] {
	const page = doc.get(doc.get(id)?.parent);
	if (!isArea(doc.get(id)) || page?.type !== "page") return [];
	const box = doc.worldBounds(id);
	return page.children.filter((c) => {
		const n = doc.must(c);
		return c !== id && !n.join && n.kit?.kind !== "label" && rectContainsRect(box, doc.worldBounds(c));
	});
}

/** The layers, and what is inside the areas among them. */
export function withContents(doc: Doc, ids: string[]): string[] {
	return [...new Set([...ids, ...ids.flatMap((id) => areaContents(doc, id))])];
}

/** The layers to draw for a picture of these: an area with all that is in it, connectors included, in the order they are painted. */
export function pictured(doc: Doc, ids: string[]): string[] {
	if (!ids.some((id) => isArea(doc.get(id)))) return ids;
	const all = new Set(withContents(doc, ids).filter((id) => ids.includes(id) || doc.must(id).visible));
	const holds = (id: string) => all.has(id) || doc.ancestors(id).some((a) => all.has(a.id));
	const page = doc.pageOf(ids[0]);
	const kids = page?.children ?? [];
	for (const id of kids) {
		const { join, visible } = doc.must(id);
		if (join && visible && holds(join.from) && holds(join.to)) all.add(id);
	}
	for (const id of kids) {
		const { kit, visible } = doc.must(id);
		if (kit?.kind === "label" && visible && kit.for && all.has(kit.for)) all.add(id);
	}
	return [...kids.filter((id) => all.has(id)), ...ids.filter((id) => !kids.includes(id))];
}

/** Whether a layer can become an area: a plain frame on the page. */
export function canBeArea(doc: Doc, id: string): boolean {
	const n = doc.get(id);
	return n?.type === "frame" && doc.get(n.parent)?.type === "page" && !n.kit && !n.isComponent && !n.isComponentSet && !n.instanceOf && !n.rotation;
}

/** The topmost layer of a page, connectors, their labels and areas aside. */
export function topLayer(doc: Doc, pageId: string): string | undefined {
	return [...doc.must(pageId).children].reverse().find((id) => {
		const n = doc.must(id);
		return !n.join && n.kit?.kind !== "label" && !isArea(n);
	});
}

/**
 * Keeps each page's stack in order: areas behind everything, larger ones
 * behind smaller, and connectors above everything, with their labels over
 * them. Areas stay on the page, upright, with nothing inside them in the layer tree.
 */
export function settleStack(tx: Transaction): void {
	const { doc } = tx;
	const pages = new Set<string>();
	for (const id of [...tx.changes.keys()]) {
		const page = doc.pageOf(id);
		if (!page) continue;
		pages.add(page.id);
		const n = doc.must(id);
		if (!isArea(n)) continue;
		if (n.rotation) tx.update(id, { rotation: 0 });
		if (n.parent !== page.id) tx.reparent(id, page.id);
		for (const c of [...n.children]) tx.reparent(c, page.id);
	}
	for (const id of pages) {
		const kids = doc.must(id).children;
		const level = (n: DNode) => (isArea(n) ? 0 : n.kit?.kind === "label" ? 3 : n.join ? 2 : 1);
		const levels: DNode[][] = [[], [], [], []];
		for (const c of kids) levels[level(doc.must(c))].push(doc.must(c));
		levels[0].sort((a, b) => b.width * b.height - a.width * a.height);
		const order = levels.flat().map((n) => n.id);
		if (order.some((c, i) => c !== kids[i])) tx.mutate(id, (p) => (p.children = order));
	}
}
