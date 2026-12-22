import type { Doc } from "./document";
import type { DNode } from "./types";

/** What layers can be matched on. */
export type MatchBy = "fill" | "stroke" | "font" | "text-style" | "effect-style" | "component" | "type" | "name";

export const MATCH_LABELS: Record<MatchBy, string> = {
	fill: "Same fill",
	stroke: "Same stroke",
	font: "Same font",
	"text-style": "Same text style",
	"effect-style": "Same effect style",
	component: "Same component",
	type: "Same kind of layer",
	name: "Same name",
};

/** The component a layer comes from: its main for an instance, itself for a main. */
function componentOf(n: DNode): string | undefined {
	return n.instanceOf ?? (n.isComponent ? n.id : undefined);
}

function key(n: DNode, by: MatchBy): string | undefined {
	switch (by) {
		case "fill": {
			const f = n.fills.find((p) => p.visible);
			if (!f) return undefined;
			const bound = n.bindings?.["fills.0.color"];
			return bound ? `var:${bound}` : f.type === "solid" ? `solid:${f.color.toLowerCase()}:${f.opacity}` : JSON.stringify(f);
		}
		case "stroke": {
			const s = n.strokes.find((p) => p.visible);
			return s ? `${s.color.toLowerCase()}:${s.width}` : undefined;
		}
		case "font": {
			const t = n.type === "text" ? n.textStyle : undefined;
			return t ? `${t.fontFamily}:${t.fontWeight}:${t.fontSize}` : undefined;
		}
		case "text-style":
			return n.textStyleId;
		case "effect-style":
			return n.effectStyleId;
		case "component":
			return componentOf(n);
		case "type":
			return n.type;
		case "name":
			return n.name;
	}
}

/** The ways a layer can be matched, in menu order. */
export function matchOptions(n: DNode): MatchBy[] {
	return (Object.keys(MATCH_LABELS) as MatchBy[]).filter((by) => key(n, by) !== undefined);
}

/** Every layer on the page that matches the layer the way asked, the layer included. */
export function matchingLayers(doc: Doc, pageId: string, sourceId: string, by: MatchBy): string[] {
	const want = key(doc.must(sourceId), by);
	if (want === undefined) return [];
	const out: string[] = [];
	for (const top of doc.must(pageId).children) {
		for (const n of [doc.must(top), ...doc.descendants(top)]) {
			// A component and its instances match on their roots only, not every layer inside.
			if (by === "component" && n.sourceId && !n.instanceOf) continue;
			if (key(n, by) === want) out.push(n.id);
		}
	}
	return out;
}
