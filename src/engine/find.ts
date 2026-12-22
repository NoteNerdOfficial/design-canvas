import { Doc } from "./document";
import { DNode } from "./types";

export interface FindResult {
	node: DNode;
	/** Names of the layers it sits in, outermost first. */
	path: string[];
	/** Whether the text matched rather than the name. */
	inText: boolean;
}

/** Layers on a page whose name or text contains the query, in layer order; names before text. */
export function findLayers(doc: Doc, pageId: string, query: string, limit = 50): FindResult[] {
	const q = query.trim().toLowerCase();
	if (!q) return [];
	const byName: FindResult[] = [];
	const byText: FindResult[] = [];
	const visit = (id: string, path: string[]) => {
		const n = doc.get(id);
		if (!n) return;
		if (n.type !== "page") {
			if (n.name.toLowerCase().includes(q)) byName.push({ node: n, path, inText: false });
			else if (n.type === "text" && (n.text ?? "").toLowerCase().includes(q)) byText.push({ node: n, path, inText: true });
		}
		const next = n.type === "page" ? path : [...path, n.name];
		for (const c of n.children) visit(c, next);
	};
	visit(pageId, []);
	return [...byName, ...byText].slice(0, limit);
}
