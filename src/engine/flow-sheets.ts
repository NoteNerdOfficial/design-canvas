import type { Doc, Transaction } from "./document";
import type { Editor } from "./editor";
import { breakpointFor } from "./devices";
import { STATUSES, partOf, sectionIcon, statusLook } from "./flow";
import { insertParts } from "./flow-kit";
import { FILL_HUG, HUG, type Part, box, pad, picture, row, stack, tile, words } from "./kit-parts";
import { kit } from "./kit-pieces";
import type { DNode, KitPiece } from "./types";

/** Sheets: what a developer needs to know about a screen, kept under it. And which screens are ready to hand over. */

// --------------------------------------------------------------- sheets

export const SECTIONS = ["Notes", "Questions", "What's changed", "Custom parts"];
/** Sections offered when adding one. */
export const MORE_SECTIONS = ["User story", "States", "Accessibility", "Content", "Analytics", "Edge cases"];

const sectionPart = (heading: string, text = ""): Part =>
	box({ name: heading, kitPart: "section", layout: row({ gap: 12, padding: pad(16, 20), align: "start" }), sizing: FILL_HUG }, { fill: "section", stroke: "section-line", topOnly: true }, [
		picture(sectionIcon(heading), "ink", 18),
		box({ name: "Words", layout: stack({ gap: 3 }), sizing: FILL_HUG }, {}, [words(heading, "ink", { fontSize: 14, fontWeight: 600, lineHeight: 20 }, { name: "Heading", kitPart: "heading" }), words(text, "muted", { fontSize: 14, lineHeight: 21 }, { name: "Words", kitPart: "words" })]),
	]);

const chip = (name: string, part: string, text: string, strong = false): Part =>
	box({ name, kitPart: "chip", visible: !!text.trim(), layout: row({ padding: pad(6, 10) }), sizing: HUG }, { fill: strong ? "chip-strong" : "chip", corners: "radius-chip" }, [words(text, strong ? "on-chip" : "ink", { fontSize: 13, fontWeight: 600, lineHeight: 16 }, { name, kitPart: part, sizing: HUG, textResize: "width" })]);

/** A sheet's layers: who and where it is, its facts, then a row for each section. */
function sheetPart(name: string, title: string, screen: { width: number; height: number }, width: number, facts: SheetFacts, sections: [heading: string, text: string][], on: Partial<DNode>): Part {
	const look = statusLook(facts.status ?? STATUSES[0].name);
	const small = { sizing: HUG, textResize: "width" as const };
	return box({ name, ...on, width, height: 200, clipsContent: true, layout: stack({ gap: 0 }), sizing: { h: "fixed", v: "hug" }, effects: [{ type: "drop-shadow", color: "#000000", opacity: 0.1, x: 0, y: 4, blur: 16, visible: true }] }, { fill: "ground", stroke: "section-line", corners: "radius" }, [
		box({ name: "Top", layout: stack({ gap: 16, padding: pad(20) }), sizing: FILL_HUG }, {}, [
			box({ name: "Title", layout: row({ gap: 12, justify: "space-between", align: "start" }), sizing: FILL_HUG }, {}, [
				box({ name: "Names", layout: stack({ gap: 4 }), sizing: FILL_HUG }, {}, [
					words(title, "ink", { fontSize: 20, fontWeight: 700, lineHeight: 26 }, { name: "Screen", kitPart: "title" }),
					box({ name: "Where it is", layout: row({ gap: 6 }), sizing: FILL_HUG }, {}, [
						words(facts.status ?? STATUSES[0].name, "ink", { fontSize: 14, fontWeight: 600, lineHeight: 20 }, { name: "Status", kitPart: "status", ...small }),
						words("·", "muted", { fontSize: 14, lineHeight: 20 }, { name: "Dot", ...small }),
						words(facts.state ?? "Default", "muted", { fontSize: 14, lineHeight: 20 }, { name: "State", kitPart: "state" }),
					]),
				]),
				tile("Status icon", look.icon, look.color, look.ink, 48, { kitPart: "status-tile" }, { corners: "radius-tile" }),
			]),
			box({ name: "Facts", layout: row({ gap: 8 }), sizing: FILL_HUG }, {}, [chip("Breakpoint", "breakpoint", facts.breakpoint ?? breakpointFor(screen.width, screen.height), true), chip("Size", "size", `${Math.round(screen.width)} wide`), chip("Ticket", "ticket", facts.ticket ?? "")]),
		]),
		...sections.map(([h, text]) => sectionPart(h, text)),
	]);
}

/** How wide a sheet is under a screen. */
const sheetWidth = (screen: number) => Math.round(Math.max(320, Math.min(420, screen)));

export interface SheetSection {
	id: string;
	heading: string;
	headingId: string;
	wordsId: string;
	text: string;
}

export function sheetSections(doc: Doc, sheet: string): SheetSection[] {
	return doc.descendants(sheet).filter((n) => n.kitPart === "section").flatMap((n) => {
		const h = partOf(doc, n.id, "heading");
		const w = partOf(doc, n.id, "words");
		return h && w ? [{ id: n.id, heading: h.text ?? "", headingId: h.id, wordsId: w.id, text: w.text ?? "" }] : [];
	});
}

export function sheetsOn(doc: Doc, pageId: string): DNode[] {
	return (doc.get(pageId)?.children ?? []).map((id) => doc.must(id)).filter((n) => n.kit?.kind === "sheet");
}

export function sheetFor(doc: Doc, screen: string): DNode | null {
	for (const n of doc.nodes.values()) if (n.kit?.kind === "sheet" && n.kit.for === screen) return n;
	return null;
}

export interface SheetFacts {
	state?: string;
	status?: string;
	ticket?: string;
	breakpoint?: string;
	sections?: Record<string, string>;
}

/** Puts a sheet under a screen in the running edit, with the sections the page's other sheets have. */
export function putSheet(ed: Editor, tx: Transaction, screen: string, facts: SheetFacts = {}): DNode {
	const { doc } = ed;
	const had = sheetFor(doc, screen);
	if (had) return had;
	const s = doc.must(screen);
	const b = doc.worldBounds(screen);
	const other = sheetsOn(doc, ed.pageId)[0];
	const headings = Object.keys(facts.sections ?? {});
	for (const h of other ? sheetSections(doc, other.id).map((x) => x.heading) : headings.length ? [] : SECTIONS) if (!headings.includes(h)) headings.push(h);
	const root = insertParts(ed, tx, sheetPart(`${s.name} sheet`, s.name, b, sheetWidth(b.width), facts, headings.map((h) => [h, facts.sections?.[h] ?? ""]), kit("sheet", { for: screen })), ed.pageId);
	ed.placeAt(tx, root.id, { x: b.x, y: b.y + b.height + 32 });
	return root;
}

/** Changes what a sheet says. Sections it doesn't have are added. */
export function writeSheet(ed: Editor, tx: Transaction, sheet: string, facts: SheetFacts): void {
	const write = (id: string | undefined, text: string | undefined) => {
		if (!id || text === undefined) return;
		tx.update(id, { text });
		ed.fitText(tx, id);
	};
	for (const k of ["state", "status", "ticket", "breakpoint"] as const) write(partOf(ed.doc, sheet, k)?.id, facts[k]);
	for (const [heading, text] of Object.entries(facts.sections ?? {})) {
		const s = sheetSections(ed.doc, sheet).find((x) => x.heading.toLowerCase() === heading.toLowerCase());
		if (s) write(s.wordsId, text);
		else insertParts(ed, tx, sectionPart(heading, text), sheet);
	}
}

/** Whether a sheet was made before sheets had icons, chips and rows. */
export const isPlainSheet = (doc: Doc, sheet: string): boolean => doc.get(sheet)?.kit?.kind === "sheet" && !partOf(doc, sheet, "status-tile");

/** Gives plain sheets today's design, keeping what they say, their place and the notes they follow. */
export function renewSheets(ed: Editor, sheets: string[]): void {
	ed.transact(sheets.length > 1 ? "Update the sheets" : "Update the sheet", (tx) => {
		const { doc } = ed;
		for (const id of sheets) {
			const n = doc.must(id);
			const text = (part: string) => partOf(doc, id, part)?.text;
			const old = sheetSections(doc, id);
			const from = new Map(["status", "ticket", "breakpoint", "state"].map((p) => [p, partOf(doc, id, p)?.textFrom]));
			const words = old.map((s) => doc.get(s.wordsId)?.textFrom);
			const screen = doc.get(n.kit?.for);
			const made = insertParts(ed, tx, sheetPart(n.name, text("title") ?? n.name, screen ?? n, sheetWidth(screen?.width ?? n.width), { status: text("status"), ticket: text("ticket"), breakpoint: text("breakpoint"), state: text("state") }, old.map((s) => [s.heading, s.text]), { kit: n.kit }), n.parent as string);
			for (const [part, f] of from) {
				const t = f && partOf(doc, made.id, part);
				if (t) tx.update(t.id, { textFrom: f });
			}
			sheetSections(doc, made.id).forEach((s, i) => words[i] && tx.update(s.wordsId, { textFrom: words[i] }));
			for (const c of [...n.children]) tx.remove(c);
			const look: Partial<DNode> = structuredClone(doc.must(made.id));
			for (const k of ["id", "parent", "children", "x", "y", "kit", "name"] as const) delete look[k];
			for (const c of [...doc.must(made.id).children]) tx.reparent(c, id);
			tx.remove(made.id);
			tx.update(id, look);
		}
	});
}

export function addSheets(ed: Editor, screens: string[]): void {
	if (!screens.length) return;
	ed.transact(screens.length > 1 ? "Add sheets" : "Add a sheet", (tx) => {
		ed.selection = screens.map((id) => putSheet(ed, tx, id).id);
	});
}

export function addSection(ed: Editor, sheets: string[], heading: string): void {
	const name = heading.trim();
	if (!name) return;
	ed.transact(`Add ${name}`, (tx) => {
		for (const id of sheets) if (!sheetSections(ed.doc, id).some((s) => s.heading.toLowerCase() === name.toLowerCase())) insertParts(ed, tx, sectionPart(name), id);
	});
}

export function removeSection(ed: Editor, sheets: string[], heading: string): void {
	ed.transact(`Remove ${heading}`, (tx) => {
		for (const id of sheets) for (const s of sheetSections(ed.doc, id)) if (s.heading === heading) tx.remove(s.id);
	});
}

export function renameSection(ed: Editor, sheets: string[], heading: string, to: string): void {
	if (!to.trim() || to.trim() === heading) return;
	ed.transact("Rename the section", (tx) => {
		for (const id of sheets)
			for (const s of sheetSections(ed.doc, id))
				if (s.heading === heading) {
					tx.update(s.headingId, { text: to.trim() });
					ed.fitText(tx, s.headingId);
					tx.update(s.id, { name: to.trim() });
				}
	});
}

/** Moves a section up or down in every sheet that has it. */
export function moveSection(ed: Editor, sheets: string[], heading: string, by: 1 | -1): void {
	ed.transact("Move the section", (tx) => {
		for (const id of sheets) {
			const all = sheetSections(ed.doc, id);
			const i = all.findIndex((s) => s.heading === heading);
			const other = all[i + by];
			if (i < 0 || !other) continue;
			const kids = [...ed.doc.must(id).children];
			const [a, b] = [kids.indexOf(all[i].id), kids.indexOf(other.id)];
			[kids[a], kids[b]] = [kids[b], kids[a]];
			tx.update(id, { children: kids });
		}
	});
}

// ---------------------------------------------------------- handing off

export interface Readiness {
	screen: string;
	name: string;
	sheet: string | null;
	status: string;
	/** Questions nobody has answered: cards about the screen, and its sheet's Questions. */
	open: { id: string; text: string; /** A question card, which can be marked as answered. */ card: boolean }[];
}

/** Statuses that mean a screen can be built. */
export const isReady = (status: string): boolean => /^(approved|ready|in development|built|done|shipped)/i.test(status.trim());

/** Whether a screen can be built: approved, with nothing left to decide. */
export const isHandoffReady = (r: Readiness): boolean => !!r.sheet && isReady(r.status) && !r.open.length;

/** Which screens are ready to hand over, and what each still needs. */
export function readiness(doc: Doc, pageId: string, screens: string[]): Readiness[] {
	const cards = (doc.get(pageId)?.children ?? []).map((id) => doc.must(id)).filter((n) => n.kit?.kind === "question" && !n.kit.done);
	const joins = [...doc.nodes.values()].filter((n) => n.join);
	return screens.map((screen) => {
		const within = (id: string | undefined) => !!id && (id === screen || doc.isAncestor(screen, id));
		const sheet = sheetFor(doc, screen);
		const open = cards
			.filter((c) => within(c.kit?.for) || joins.some((j) => (j.join?.from === c.id && within(j.join.to)) || (j.join?.to === c.id && within(j.join.from))))
			.map((c) => ({ id: c.id, card: true, text: partOf(doc, c.id, "body")?.text ?? "" }));
		if (sheet) for (const s of sheetSections(doc, sheet.id)) if (/^(open )?questions?$/i.test(s.heading.trim()) && s.text.trim()) open.push({ id: s.wordsId, card: false, text: s.text.trim() });
		return { screen, name: doc.must(screen).name, sheet: sheet?.id ?? null, status: sheet ? (partOf(doc, sheet.id, "status")?.text ?? "") : "", open };
	});
}

