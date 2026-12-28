import type { Doc } from "./document";
import { joinsOf, partOf, pieceText } from "./flow";
import { sheetFor, sheetSections } from "./flow-sheets";
import { topFrameOf } from "./prototype";

/** What the sheet and annotations say about one screen, for whoever builds it. */
export interface ScreenFacts {
	id: string;
	name: string;
	sheet?: { id: string; status: string; ticket: string; state: string; breakpoint: string; sections: Record<string, string> };
	notes: { id: string; kind: string; number?: string; about: string; text: string; open?: boolean }[];
	leadsTo: { from: string; to: string; label: string }[];
}

const CARDS = new Set(["numbered", "note", "question", "marker", "gesture"]);

export function screenFacts(doc: Doc, pageId: string, screen: string): ScreenFacts {
	const inside = (id: string | undefined): boolean => !!id && (id === screen || doc.isAncestor(screen, id));
	const sheet = sheetFor(doc, screen);
	const word = (part: string) => (sheet ? (partOf(doc, sheet.id, part)?.text ?? "") : "");
	const notes: ScreenFacts["notes"] = [];
	const leadsTo: ScreenFacts["leadsTo"] = [];
	for (const id of doc.get(pageId)?.children ?? []) {
		const n = doc.must(id);
		if (n.join && inside(n.join.from) && !inside(n.join.to)) {
			// A line to a card is a pointer, not a way on.
			const to = doc.get(topFrameOf(doc, n.join.to) ?? n.join.to);
			const label = doc.must(pageId).children.map((x) => doc.must(x)).find((x) => x.kit?.kind === "label" && x.kit.for === id);
			if (to && !CARDS.has(to.kit?.kind ?? "")) leadsTo.push({ from: doc.must(n.join.from).name, to: pieceText(doc, to.id) || to.name, label: label ? pieceText(doc, label.id) : "" });
		}
		if (!n.kit || !CARDS.has(n.kit.kind)) continue;
		const ends = [n.kit.for, ...joinsOf(doc, id).map((j) => (j.join?.from === id ? j.join.to : j.join?.from))];
		const about = ends.find(inside);
		if (!about) continue;
		const number = partOf(doc, id, "number")?.text;
		notes.push({ id, kind: n.kit.kind, ...(number ? { number } : {}), about: doc.must(about).name, text: partOf(doc, id, "body")?.text ?? partOf(doc, id, "label")?.text ?? n.name, ...(n.kit.kind === "question" ? { open: !n.kit.done } : {}) });
	}
	return {
		id: screen,
		name: doc.must(screen).name,
		...(sheet ? { sheet: { id: sheet.id, status: word("status"), ticket: word("ticket"), state: word("state"), breakpoint: word("breakpoint"), sections: Object.fromEntries(sheetSections(doc, sheet.id).map((s) => [s.heading, s.text])) } } : {}),
		notes,
		leadsTo,
	};
}

/** The same as text, or empty when nothing was written about the screen. */
export function annotationText(f: ScreenFacts): string {
	const lines: string[] = [];
	if (f.sheet) {
		const facts = [["Status", f.sheet.status], ["Ticket", f.sheet.ticket], ["State", f.sheet.state], ["Breakpoint", f.sheet.breakpoint]].filter(([, v]) => v.trim());
		lines.push("### Sheet", facts.map(([k, v]) => `${k}: ${v}`).join(" · "));
		for (const [heading, text] of Object.entries(f.sheet.sections)) if (text.trim()) lines.push(`${heading}: ${text.trim()}`);
	}
	if (f.notes.length) {
		lines.push("### Annotations");
		for (const n of f.notes) lines.push(`- ${n.kind === "question" ? (n.open ? "OPEN QUESTION" : "Answered question") : n.kind === "gesture" ? "Gesture" : n.kind === "marker" ? "Marker" : `Note${n.number ? ` ${n.number}` : ""}`} on "${n.about}": ${n.text}`);
	}
	if (f.leadsTo.length) {
		lines.push("### Where it leads");
		for (const l of f.leadsTo) lines.push(`- "${l.from}" leads to "${l.to}"${l.label ? ` (${l.label})` : ""}`);
	}
	return lines.join("\n");
}
