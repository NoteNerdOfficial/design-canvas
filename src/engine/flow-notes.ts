import type { Doc } from "./document";
import { partOf } from "./flow";
import { sheetSections } from "./flow-sheets";
import type { TextFrom } from "./types";

/**
 * What a sheet or a set of annotations says as a note, and which part of
 * that note each text layer takes its words from afterwards.
 */

/** One text layer and the part of the note it follows: a property, a heading, or the whole note. */
export interface NotePart {
	id: string;
	text: string;
	property?: string;
	heading?: string;
}

export interface AnnotationNote {
	/** The note's name, before anything already there is avoided. */
	name: string;
	/** The top layers it is saved from, which link to it. */
	pieces: string[];
	properties: Record<string, string>;
	body: string;
	parts: NotePart[];
}

/** A heading as a link can name it. */
export const headingText = (s: string): string => s.replace(/[#^|[\]\\]/g, " ").replace(/\s+/g, " ").trim();

const section = (heading: string, text: string) => `## ${heading}\n\n${text.trim()}`.trimEnd();

/** A sheet as a note: its facts as properties, its sections as headings. */
export function sheetNote(doc: Doc, sheet: string): AnnotationNote {
	const text = (part: string) => partOf(doc, sheet, part)?.text ?? "";
	const parts: NotePart[] = [];
	const properties: Record<string, string> = { type: "screen-spec" };
	for (const p of ["status", "ticket", "breakpoint", "state"]) {
		const layer = partOf(doc, sheet, p);
		if (!layer) continue;
		properties[p] = layer.text ?? "";
		parts.push({ id: layer.id, text: properties[p], property: p });
	}
	const seen = new Set<string>();
	const body: string[] = [];
	for (const s of sheetSections(doc, sheet)) {
		const heading = unused(headingText(s.heading) || "Notes", seen);
		body.push(section(heading, s.text));
		parts.push({ id: s.wordsId, text: s.text, heading });
	}
	return { name: text("title") || "Screen", pieces: [sheet], properties, body: `${body.join("\n\n")}\n`, parts };
}

function unused(heading: string, seen: Set<string>): string {
	let out = heading;
	for (let i = 2; seen.has(out.toLowerCase()); i++) out = `${heading} ${i}`;
	seen.add(out.toLowerCase());
	return out;
}

const KIND: Record<string, string> = { numbered: "Note", note: "Note", question: "Question" };

/** Whether a piece is a card whose words can be a note. */
export const isCard = (kind: string | undefined): boolean => !!kind && kind in KIND;

/** One card as a note of its own, or several as one note with a heading each. */
export function cardsNote(doc: Doc, cards: string[], design: string): AnnotationNote | null {
	const found = cards.flatMap((id) => {
		const body = partOf(doc, id, "body");
		const kind = doc.get(id)?.kit?.kind;
		return body && isCard(kind) ? [{ id, body, label: `${KIND[kind as string]}${partOf(doc, id, "number") ? ` ${partOf(doc, id, "number")?.text}` : ""}` }] : [];
	});
	if (!found.length) return null;
	if (found.length === 1) {
		const [{ id, body, label }] = found;
		const text = body.text ?? "";
		return { name: headingText(text.split("\n")[0]).slice(0, 60).trim() || label, pieces: [id], properties: { type: "annotation" }, body: `${text.trim()}\n`, parts: [{ id: body.id, text }] };
	}
	const seen = new Set<string>();
	const parts = found.map(({ body, label }): NotePart => ({ id: body.id, text: body.text ?? "", heading: unused(label, seen) }));
	return { name: `${design} annotations`, pieces: found.map((f) => f.id), properties: { type: "annotation" }, body: `${parts.map((p) => section(p.heading as string, p.text)).join("\n\n")}\n`, parts };
}

/** Where a part's words are, once the note has a link. */
export const partSource = (link: string, p: Pick<NotePart, "property" | "heading">): TextFrom => (p.property ? { link, property: p.property } : { link: p.heading ? `${link}#${p.heading}` : link });

/** Renames a heading in a note; null when it isn't there. */
export function renameHeading(content: string, from: string, to: string): string | null {
	const lines = content.split("\n");
	const i = lines.findIndex((l) => /^#{1,6}\s/.test(l) && l.replace(/^#{1,6}\s+/, "").trim().toLowerCase() === from.trim().toLowerCase());
	if (i < 0) return null;
	lines[i] = `${/^#{1,6}/.exec(lines[i])?.[0] ?? "##"} ${to}`;
	return lines.join("\n");
}
