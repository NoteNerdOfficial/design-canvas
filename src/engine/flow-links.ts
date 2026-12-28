import type { Editor } from "./editor";
import { connect } from "./flow-kit";
import { connections, flowFrames, interactionsOf, setInteractions, topFrameOf } from "./prototype";
import type { DNode } from "./types";

/** Connectors as prototype links, and links as connectors: the same map of the screens, drawn or played. */

/** The connectors, among those selected or touching the selection (or all of them), that lead from one screen to another. */
export function linkable(ed: Editor): DNode[] {
	const { doc, pageId } = ed;
	const screens = new Set(flowFrames(doc, pageId));
	const picked = new Set(ed.selection);
	const near = (id: string) => picked.has(id) || doc.ancestors(id).some((a) => picked.has(a.id));
	return ed.page.children
		.map((id) => doc.must(id))
		.filter((n) => {
			if (!n.join || (picked.size && !picked.has(n.id) && !near(n.join.from) && !near(n.join.to))) return false;
			const [from, to] = [topFrameOf(doc, n.join.from), topFrameOf(doc, n.join.to)];
			return !!from && !!to && from !== to && screens.has(from) && screens.has(to);
		});
}

/** Links what each connector starts from to the screen it leads to. Returns how many links were made. */
export function connectorsToLinks(ed: Editor): number {
	const { doc } = ed;
	let made = 0;
	const list = linkable(ed);
	if (!list.length) return 0;
	ed.transact("Make prototype links", (tx) => {
		for (const n of list) {
			if (!n.join) continue;
			const target = topFrameOf(doc, n.join.to) as string;
			const from = doc.must(n.join.from);
			if (interactionsOf(from).some((i) => i.target === target)) continue;
			tx.mutate(from.id, (x) => setInteractions(x, [...interactionsOf(x), { action: "navigate", target }]));
			made++;
		}
	});
	return made;
}

/** Draws a connector for each prototype link on the page. Returns how many were drawn. */
export function linksToConnectors(ed: Editor): number {
	const { doc, pageId } = ed;
	const before = ed.page.children.length;
	const links = connections(doc, pageId).filter((c) => c.from !== c.to && !!topFrameOf(doc, c.from));
	if (!links.length) return 0;
	ed.transact("Draw connectors from links", (tx) => {
		for (const c of links) connect(ed, tx, c.from, c.to);
	});
	return ed.page.children.length - before;
}
