import { Doc } from "./document";
import { Variable, VariableCollection } from "./types";
import { collections } from "./variables";

export interface ComponentAsset {
	/** The main component, or the component set holding variants. */
	id: string;
	name: string;
	/** The component placed when the asset is used: the set's first variant, or the component itself. */
	mainId: string;
	variants: number;
	pageId: string;
}

export interface TokenAsset {
	collection: VariableCollection;
	variable: Variable;
}

/** Components in the design, one entry per component set, sorted by name; or, given a link, its copies of that library's components. */
export function componentAssets(doc: Doc, linkId?: string): ComponentAsset[] {
	const out: ComponentAsset[] = [];
	for (const n of doc.nodes.values()) {
		const page = doc.pageOf(n.id);
		// Copies of a library's components are listed with the library.
		if (!page || page.libraryOf !== linkId) continue;
		if (n.isComponentSet) {
			const variants = n.children.filter((c) => doc.get(c)?.isComponent);
			if (variants.length) out.push({ id: n.id, name: n.name, mainId: variants[0], variants: variants.length, pageId: page.id });
		} else if (n.isComponent && !doc.get(n.parent)?.isComponentSet) {
			out.push({ id: n.id, name: n.name, mainId: n.id, variants: 0, pageId: page.id });
		}
	}
	return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Variables (design tokens) in collection order. */
export function tokenAssets(doc: Doc): TokenAsset[] {
	return collections(doc).flatMap((collection) => collection.variables.map((variable) => ({ collection, variable })));
}

/** Whether an asset matches a search: every word must appear in its name. */
export function assetMatches(name: string, query: string): boolean {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	const hay = name.toLowerCase();
	return words.every((w) => hay.includes(w));
}
