import { Notice, setIcon, setTooltip } from "obsidian";
import type { Editor } from "../engine/editor";
import { DEVICE_KINDS, DEVICES, deviceOf } from "../engine/devices";
import { STATUSES, isFlowShape, joinsOf, labelOf, partOf, pieceOf, pieceText, statusLook } from "../engine/flow";
import { reversed, unbent } from "../engine/flow-bends";
import { setSteer } from "../engine/flow-edit";
import { markerOf, screenBars, setAnswered, setGesture, setLabel, setMarker, setPart, setScreenSize, setShape, setStatusBar, setTone, showGestureName } from "../engine/flow-kit";
import { MORE_SECTIONS, type Readiness, SECTIONS, addSection, addSheets, isHandoffReady, isPlainSheet, isReady, moveSection, readiness, removeSection, renewSheets, sheetFor, sheetSections } from "../engine/flow-sheets";
import { annotationText, screenFacts } from "../engine/flow-text";
import { GESTURES, MARKERS, PIECES } from "../engine/kit-pieces";
import { flowFrames } from "../engine/prototype";
import type { DNode, JoinRoute, JoinSide, KitTone } from "../engine/types";
import { type Field, iconButton, segmented } from "./fields";
import type { FlowNotes } from "./flow-notes";
import { statusTile } from "./kit-panel";
import { PopMenu, dropdown } from "./popover";

/** What the properties panel lends to the sections about flow pieces. */
export interface FlowPanel {
	ed: Editor;
	notes: FlowNotes;
	section(title: string, actions?: (header: HTMLElement) => void): HTMLElement;
	add(f: Field): Field;
	/** Goes from the handoff list to what is selected, and into one of its fields. */
	showField(label: string): void;
	switchRow(parent: HTMLElement, label: string, tooltip: string, get: () => boolean, set: (v: boolean) => void): void;
}

const row = (parent: HTMLElement, label: string): HTMLElement => {
	const r = parent.createDiv({ cls: "dc-prop-row dc-flow-row" });
	r.createSpan({ cls: "dc-prop-label", text: label });
	return r.createDiv({ cls: "dc-prop-control" });
};

/** A one-line field; each visit to it is one step to undo. */
function textField(p: FlowPanel, parent: HTMLElement, label: string, get: () => string, set: (v: string, visit: string) => void, placeholder = ""): void {
	const input = row(parent, label).createEl("input", { type: "text", cls: "dc-text-input dc-grow", attr: { "aria-label": label, placeholder } });
	let visit = "";
	input.addEventListener("focus", () => (visit = `${Date.now()}`));
	input.addEventListener("input", () => set(input.value, visit));
	input.addEventListener("keydown", (e) => {
		e.stopPropagation();
		if (e.key === "Enter" || e.key === "Escape") input.blur();
	});
	const update = () => {
		if (input.ownerDocument.activeElement !== input) input.value = get();
	};
	update();
	p.add({ el: input, update });
}

/** The statuses, and any word of the page's own that is in use. */
const statusNames = (now: string): string[] => [...new Set([...STATUSES.map((s) => s.name), ...(now ? [now] : [])])];

function statusField(p: FlowPanel, parent: HTMLElement, id: string): void {
	const { ed } = p;
	const now = () => partOf(ed.doc, id, "status")?.text ?? "";
	const control = row(parent, "Status");
	const sign = control.createSpan({ cls: "dc-status-sign" });
	const options = () => statusNames(now()).map((name) => ({ value: name, label: name, icon: statusLook(name).icon }));
	const dd = dropdown<string>(control, options, (v) => setPart(ed, id, "status", v), { title: "Status", cls: "dc-grow" });
	let was: string | null = null;
	const update = () => {
		if (was === now()) return;
		was = now();
		dd.setOptions(options());
		dd.set(was);
		sign.empty();
		statusTile(sign, was);
	};
	update();
	p.add({ el: control, update });
}

/** Everything the panel shows about flow pieces that needs it drawn again when it changes. */
export function flowSignature(ed: Editor, nodes: DNode[]): unknown {
	const { doc } = ed;
	if (!nodes.length) return null;
	return nodes.map((n) => {
		const piece = pieceOf(doc, n.id);
		const sheet = piece?.kit?.kind === "sheet" ? piece : sheetFor(doc, n.id);
		return [n.parent === ed.pageId && screenBars(doc, n.id).length, piece && partOf(doc, piece.id, "icon")?.icon, piece?.kit, n.join, labelOf(doc, n.id)?.id, n.join ? n.strokes[0]?.style : null, sheet?.id, sheet && isPlainSheet(doc, sheet.id), sheet ? sheetSections(doc, sheet.id).map((s) => [s.id, s.heading]) : null, piece && doc.descendants(piece.id).some((x) => x.textFrom), piece?.kit?.for && doc.get(piece.kit.for)?.name, n.join ? [pieceText(doc, n.join.from), pieceText(doc, n.join.to)] : null];
	});
}

/** The section about the flow pieces selected; true when that is all there is to say about their shape. */
export function renderPiece(p: FlowPanel, nodes: DNode[]): void {
	const { ed } = p;
	const { doc } = ed;
	if (nodes.every((n) => n.join)) return renderConnector(p, nodes);
	const pieces = nodes.map((n) => pieceOf(doc, n.id));
	const ids = [...new Set(pieces.map((n) => n?.id))].filter((x): x is string => !!x);
	const one = ids.length === 1 && pieces.every(Boolean) ? (pieces[0] as DNode) : null;
	if (pieces.every((n) => isFlowShape(n?.kit?.kind))) {
		const body = p.section(ids.length > 1 ? "Flow pieces" : "Flow piece");
		const common = <T>(of: (n: DNode) => T): T | null => (pieces.every((n) => of(n as DNode) === of(pieces[0] as DNode)) ? of(pieces[0] as DNode) : null);
		dropdown<string>(row(body, "Shape"), PIECES.filter((d) => isFlowShape(d.id as "step")).map((d) => ({ value: d.id, label: d.name })), (v) => setShape(ed, ids, v), { title: "Shape", cls: "dc-grow" }).set(common((n) => n.kit?.kind as string));
		p.add(segmented(row(body, "Fill"), [
			{ value: "outline", icon: "square", tooltip: "Outline" },
			{ value: "tint", icon: "square-dashed", tooltip: "Tint" },
			{ value: "solid", icon: "square-check", tooltip: "Solid" },
		], () => (ids.every((id) => (doc.get(id)?.kit?.tone ?? "outline") === (doc.get(ids[0])?.kit?.tone ?? "outline")) ? (doc.get(ids[0])?.kit?.tone ?? "outline") : null), (v: KitTone) => setTone(ed, ids, v)));
		return;
	}
	if (ids.length && pieces.every((n) => n?.kit?.kind === "sheet")) return renderSheets(p, ids);
	if (!one?.kit) {
		const screens = nodes.filter((n) => n.parent === ed.pageId && n.type === "frame" && !n.kit && !n.join);
		if (ed.flowMode && screens.length === nodes.length) screenRows(p, screens);
		// A screen with a sheet, or that could have one.
		const screen = nodes.length === 1 && !ids.length && nodes[0].parent === ed.pageId && nodes[0].type === "frame" ? nodes[0] : null;
		if (screen && ed.flowMode) {
			const sheet = sheetFor(doc, screen.id);
			if (sheet) renderSheets(p, [sheet.id]);
			else button(p.section("Sheet"), "clipboard-list", "Add sheet", () => addSheets(ed, [screen.id]), "Status, ticket and notes, under the screen");
		}
		return saveRow(p, ids);
	}
	const { id, kit } = one;
	if (kit.kind === "gesture" || kit.kind === "status" || kit.kind === "question" || kit.kind === "note" || kit.kind === "numbered" || kit.kind === "marker") {
		const body = p.section({ gesture: "Gesture", status: "Status", question: "Question", note: "Note", numbered: "Numbered note", marker: "Marker" }[kit.kind]);
		if (kit.kind === "gesture") dropdown<string>(row(body, "Gesture"), GESTURES.map(([name, icon]) => ({ value: name, label: name, icon })), (v) => setGesture(ed, id, v), { title: "Gesture", cls: "dc-grow" }).set(partOf(doc, id, "label")?.text ?? null);
		if (kit.kind === "gesture") p.switchRow(body, "Show name", "Write the gesture's name beside its icon", () => !!partOf(doc, id, "label")?.visible, (v) => showGestureName(ed, id, v));
		if (kit.kind === "marker" && markerOf(doc, id)) dropdown<string>(row(body, "Sign"), MARKERS.map(([name, icon]) => ({ value: name, label: name, icon })), (v) => setMarker(ed, id, v), { title: "Sign", cls: "dc-grow" }).set(markerOf(doc, id));
		if (kit.kind === "status") statusField(p, body, id);
		if (partOf(doc, id, "number")) textField(p, body, "Number", () => partOf(doc, id, "number")?.text ?? "", (v, visit) => setPart(ed, id, "number", v, `piece-number-${visit}`));
		if (kit.kind === "question") p.switchRow(body, "Answered", "Answered questions no longer count as open", () => !!doc.get(id)?.kit?.done, (v) => setAnswered(ed, [id], v));
		about(p, body, id);
		noteRow(p, body, id);
	}
}

/** How big a screen is: a common size, either way up, and a phone's bars. */
function screenRows(p: FlowPanel, screens: DNode[]): void {
	const { ed } = p;
	const ids = screens.map((n) => n.id);
	const body = p.section(ids.length > 1 ? "Screens" : "Screen");
	const control = row(body, "Size");
	const size = () => {
		const [a, ...rest] = ids.map((id) => ed.doc.get(id)).filter((n): n is DNode => !!n);
		return a && rest.every((n) => n.width === a.width && n.height === a.height) ? a : null;
	};
	const options = () => {
		const n = size();
		const known = n && deviceOf(n.width, n.height);
		const own = n && !known ? [{ value: "custom", label: `${Math.round(n.width)} × ${Math.round(n.height)}` }] : [];
		return [...own, ...DEVICE_KINDS.flatMap(({ kind, label }) => DEVICES.filter((d) => d.kind === kind).map((d, i) => ({ value: d.id, label: d.name, hint: `${d.width} × ${d.height}`, short: known === d && n ? `${n.width} × ${n.height}` : `${d.width} × ${d.height}`, heading: i ? undefined : label })))];
	};
	const dd = dropdown<string>(control, options, (v) => {
		const d = DEVICES.find((x) => x.id === v);
		if (d) setScreenSize(ed, ids, d.width, d.height);
	}, { title: "Screen size", cls: "dc-grow" });
	const update = () => {
		const n = size();
		dd.setOptions(options());
		dd.set(n ? (deviceOf(n.width, n.height)?.id ?? "custom") : null);
	};
	update();
	p.add({ el: control, update });
	iconButton(control, "rotate-cw-square", "Turn sideways", () => {
		const n = size();
		if (n) setScreenSize(ed, ids, n.height, n.width);
	});
	const one = ids.length === 1 ? ids[0] : null;
	if (one && screens[0].width < 600) p.switchRow(body, "Status bar", "The time, signal and battery along the top, and the bar at the bottom", () => screenBars(ed.doc, one).length > 0, (v) => setStatusBar(ed, one, v));
}

function button(parent: HTMLElement, icon: string, text: string, run: () => void, tip = ""): HTMLElement {
	const b = parent.createEl("button", { cls: "dc-btn dc-wide" });
	setIcon(b.createSpan({ cls: "dc-btn-icon" }), icon);
	b.createSpan({ text });
	if (tip) setTooltip(b, tip);
	b.addEventListener("click", run);
	return b;
}

/** The layer an annotation is about, to go to. */
function about(p: FlowPanel, body: HTMLElement, id: string): void {
	const { ed } = p;
	const joined = joinsOf(ed.doc, id).map((j) => (j.join?.from === id ? j.join.to : j.join?.from));
	const to = ed.doc.get(ed.doc.get(id)?.kit?.for) ?? ed.doc.get(joined[0]);
	if (!to) return;
	const b = row(body, "About").createEl("button", { cls: "dc-flow-link", text: to.name });
	setTooltip(b, "Select it on the canvas");
	b.addEventListener("click", () => ed.select([to.id]));
}

/** The note a piece is kept in, or a way to make one. */
function noteRow(p: FlowPanel, body: HTMLElement, id: string): void {
	const file = p.notes.noteOf(id);
	if (!file) {
		if (p.notes.unsaved([id]).cards.length + p.notes.unsaved([id]).sheets.length) button(body, "file-plus-2", "Save as a note", () => void p.notes.save([id]), "A note in your vault that keeps the same words, whichever side you edit");
		return;
	}
	const control = row(body, "Note");
	const b = control.createEl("button", { cls: "dc-flow-link", text: file.basename });
	setTooltip(b, `Open ${file.path}`);
	b.addEventListener("click", () => p.notes.open(file));
	iconButton(control, "unlink", "Stop following the note", () => p.notes.unlink(id));
}

/** Several cards at once become one note. */
function saveRow(p: FlowPanel, ids: string[]): void {
	if (ids.length < 2) return;
	const { cards, sheets } = p.notes.unsaved(ids);
	if (cards.length + sheets.length < 2) return;
	const text = !sheets.length ? `Save ${cards.length} as one note` : "Save as notes";
	button(p.section("Annotations"), "file-plus-2", text, () => void p.notes.save(ids), "Notes in your vault that keep the same words, whichever side you edit");
}

function renderConnector(p: FlowPanel, nodes: DNode[]): void {
	const { ed } = p;
	const { doc } = ed;
	const ids = nodes.map((n) => n.id);
	const body = p.section(ids.length > 1 ? "Connectors" : "Connector");
	const one = ids.length === 1 ? ids[0] : null;
	if (one) textField(p, body, "Label", () => pieceText(doc, labelOf(doc, one)?.id ?? ""), (v, visit) => ed.transact("Label the connector", (tx) => void setLabel(ed, tx, one, v), `join-label-${visit}`), "None");
	const join = (id: string) => doc.get(id)?.join;
	const route = (id: string): JoinRoute => join(id)?.route ?? "elbow";
	const same = <T>(of: (id: string) => T): T | null => (ids.every((id) => of(id) === of(ids[0])) ? of(ids[0]) : null);
	p.add(segmented(row(body, "Path"), [
		{ value: "elbow", icon: "corner-down-right", tooltip: "Right angles" },
		{ value: "straight", icon: "minus", tooltip: "Straight" },
		{ value: "curve", icon: "spline", tooltip: "Curved" },
	], () => same(route), (v: JoinRoute) => ed.updateNodes(ids, (n) => n.join && (n.join = { ...n.join, route: v }), undefined, "Change the connector")));
	const dashed = (id: string): "solid" | "dashed" => (doc.get(id)?.strokes[0]?.style === "dashed" ? "dashed" : "solid");
	p.add(segmented(row(body, "Line"), [
		{ value: "solid", icon: "minus", tooltip: "Solid" },
		{ value: "dashed", icon: "ellipsis", tooltip: "Dashed" },
	], () => same(dashed), (v: "solid" | "dashed") => ed.updateNodes(ids, (n) => n.strokes[0] && (n.strokes[0].style = v), undefined, "Change the line")));
	for (const [label, key] of [["Leaves from", "fromSide"], ["Arrives at", "toSide"]] as const) {
		p.add(segmented<JoinSide | "auto">(row(body, label), [
			{ value: "auto", icon: "wand-2", tooltip: "Whichever side reads best" },
			{ value: "top", icon: "arrow-up-to-line", tooltip: "Top" },
			{ value: "right", icon: "arrow-right-to-line", tooltip: "Right" },
			{ value: "bottom", icon: "arrow-down-to-line", tooltip: "Bottom" },
			{ value: "left", icon: "arrow-left-to-line", tooltip: "Left" },
		], () => same((id) => join(id)?.[key] ?? "auto"), (v) => ed.updateNodes(ids, (n) => n.join && (n.join = { ...unbent(n.join), [key]: v === "auto" ? undefined : v }), undefined, "Change the connector")));
	}
	if (ids.every((id) => route(id) === "elbow")) p.switchRow(body, "Route around frames", "The line finds its own way round what is between its ends, and again when that moves. Off leaves it as it is, to bend by hand", () => ids.every((id) => !!join(id)?.steer), (v) => setSteer(ed, ids, v));
	button(body, "arrow-left-right", "Reverse direction", () => ed.updateNodes(ids, (n) => {
		if (n.join) n.join = reversed(n.join);
	}, undefined, "Reverse the connector"));
	const bent = (id: string) => !!(join(id)?.bend || join(id)?.bends || join(id)?.via?.length) && route(id) === "elbow";
	if (ids.some(bent)) button(body, "undo-2", "Reset the bends", () => ed.updateNodes(ids, (n) => n.join && (n.join = unbent(n.join)), undefined, "Reset the bends"), "Puts the line back where it runs by itself");
	const j = one && join(one);
	if (j) {
		for (const [label, id] of [["From", j.from], ["To", j.to]]) {
			const b = row(body, label).createEl("button", { cls: "dc-flow-link", text: pieceText(doc, id).split("\n")[0] || doc.get(id)?.name || "" });
			setTooltip(b, "Select it on the canvas");
			b.addEventListener("click", () => ed.select([id]));
		}
	}
}

function renderSheets(p: FlowPanel, ids: string[]): void {
	const { ed } = p;
	const { doc } = ed;
	const one = ids.length === 1 ? ids[0] : null;
	const body = p.section(one ? "Sheet" : `${ids.length} sheets`);
	if (one) {
		statusField(p, body, one);
		for (const [label, part, hint] of [["Ticket", "ticket", "ABC-123 or a link"], ["Breakpoint", "breakpoint", "Phone"], ["State", "state", "Default"]])
			textField(p, body, label, () => partOf(doc, one, part)?.text ?? "", (v, visit) => setPart(ed, one, part, v, `sheet-${part}-${visit}`), hint);
		noteRow(p, body, one);
		if (isPlainSheet(doc, one)) button(body, "sparkles", "Update its design", () => renewSheets(ed, [one]), "Icons, chips and rows; the words and notes stay");
	} else if (p.notes.unsaved(ids).sheets.length) button(body, "file-plus-2", "Save each as a note", () => void p.notes.save(ids));

	// Headings every sheet can share, so a page's sheets stay alike.
	const every = doc.must(ed.pageId).children.filter((id) => doc.get(id)?.kit?.kind === "sheet");
	const headings = [...new Set(ids.flatMap((id) => sheetSections(doc, id).map((s) => s.heading)))];
	const list = p.section("Sections", (h) => {
		const add = iconButton(h, "plus", "Add a section to every sheet", () => {
			const menu = new PopMenu();
			for (const name of [...SECTIONS, ...MORE_SECTIONS].filter((x) => !headings.includes(x))) menu.addItem((i) => i.setTitle(name).onClick(() => more(name)));
			menu.addSeparator();
			menu.addItem((i) => i.setTitle("Something else").setIcon("pencil").onClick(() => more(unusedName(headings))));
			menu.showAt(add, "below");
		});
	});
	const more = (name: string) => {
		addSection(ed, every, name);
		void p.notes.addMissing(every);
	};
	if (every.length > 1) list.createDiv({ cls: "dc-hint", text: `Changes here apply to all ${every.length} sheets on the page.` });
	headings.forEach((heading, i) => {
		const r = list.createDiv({ cls: "dc-flow-section" });
		const name = r.createEl("input", { type: "text", cls: "dc-text-input dc-grow", value: heading, attr: { "aria-label": "Section name" } });
		name.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Escape") name.value = heading;
			if (e.key === "Enter" || e.key === "Escape") name.blur();
		});
		name.addEventListener("change", () => void p.notes.renameSection(every, heading, name.value));
		const up = iconButton(r, "chevron-up", "Move up", () => moveSection(ed, every, heading, -1));
		const down = iconButton(r, "chevron-down", "Move down", () => moveSection(ed, every, heading, 1));
		up.toggleClass("is-disabled", i === 0);
		down.toggleClass("is-disabled", i === headings.length - 1);
		iconButton(r, "x", "Remove from every sheet", () => removeSection(ed, every, heading));
	});
}

function unusedName(taken: string[]): string {
	for (let i = 1; ; i++) {
		const name = i > 1 ? `New section ${i}` : "New section";
		if (!taken.includes(name)) return name;
	}
}

/** In Dev, the one thing a developer changes on the canvas: how far a screen has got. */
export function renderDevStatus(p: FlowPanel, nodes: DNode[]): void {
	const { doc } = p.ed;
	const piece = nodes.length === 1 ? pieceOf(doc, nodes[0].id) : null;
	const sheet = piece?.kit?.kind === "sheet" ? piece : nodes.length === 1 ? sheetFor(doc, nodes[0].id) : null;
	if (sheet) statusField(p, p.section("Handoff"), sheet.id);
}

/** Everything the handoff list shows, to draw it again when that changes. */
export function handoffSignature(p: { ed: Editor; notes: FlowNotes }): unknown {
	const { ed } = p;
	const sheets = pageSheets(ed);
	return [readiness(ed.doc, ed.pageId, flowFrames(ed.doc, ed.pageId)), sheets.map((id) => [partOf(ed.doc, id, "ticket")?.text, isPlainSheet(ed.doc, id), p.notes.noteOf(id)?.path]), unsavedPieces(p).length];
}

const pageSheets = (ed: Editor): string[] => ed.page.children.filter((id) => ed.doc.get(id)?.kit?.kind === "sheet");

/** The page's sheets and cards that no note keeps yet. */
function unsavedPieces(p: { ed: Editor; notes: FlowNotes }): string[] {
	const { sheets, cards } = p.notes.unsaved(p.ed.page.children.filter((id) => p.ed.doc.get(id)?.kit));
	return [...sheets, ...cards];
}

/** How far the page is, in one line with a bar. */
function progress(parent: HTMLElement, list: Readiness[]): void {
	const ready = list.filter(isHandoffReady).length;
	const el = parent.createDiv({ cls: "dc-ho-progress" });
	el.createDiv({ cls: "dc-ho-count", text: ready === list.length ? (ready > 1 ? `All ${ready} screens are ready` : "The screen is ready") : `${ready} of ${list.length} ready to hand off` });
	const bar = el.createDiv({ cls: "dc-ho-bar", attr: { "aria-hidden": "true" } });
	bar.createDiv().setCssStyles({ width: `${(ready / list.length) * 100}%` });
}

/** The handoff tab: how far each screen is, what it waits for, and the buttons that move it on. */
export function renderHandoff(p: FlowPanel): void {
	const { ed } = p;
	const list = readiness(ed.doc, ed.pageId, flowFrames(ed.doc, ed.pageId));
	const body = p.section("Screens");
	if (!list.length) return void body.createDiv({ cls: "dc-hint", text: "Screens you add are listed here, with their status and what each still needs." });
	progress(body, list);
	for (const r of list) screenCard(p, body, r);

	const bare = list.filter((r) => !r.sheet).map((r) => r.screen);
	const plain = pageSheets(ed).filter((id) => isPlainSheet(ed.doc, id));
	const unsaved = unsavedPieces(p);
	const all = p.section("Whole page");
	if (bare.length > 1) button(all, "clipboard-list", `Add ${bare.length} missing sheets`, () => addSheets(ed, bare));
	if (plain.length) button(all, "sparkles", plain.length > 1 ? `Update ${plain.length} older sheets` : "Update the older sheet", () => renewSheets(ed, plain), "Gives them icons, chips and rows; their words and notes stay");
	if (unsaved.length) button(all, "file-plus-2", "Save all as notes", () => void p.notes.save(unsaved), "Notes in your vault that keep the same words, whichever side you edit");
	button(all, "copy", "Copy as text", () => {
		const text = list.map((r) => `# ${r.name}\n\n${annotationText(screenFacts(ed.doc, ed.pageId, r.screen)).trim() || "Nothing written yet."}`).join("\n\n");
		void navigator.clipboard.writeText(text).then(() => new Notice("Copied every screen's sheet and notes."));
	}, "Every screen's status, notes and questions, to paste in a ticket or message");
}

/** One screen in the handoff list. */
function screenCard(p: FlowPanel, parent: HTMLElement, r: Readiness): void {
	const { ed } = p;
	const { sheet } = r;
	const go = (id: string) => {
		ed.select([id]);
		ed.zoomToSelection();
	};
	const card = parent.createDiv({ cls: "dc-ho-screen" });
	const head = card.createDiv({ cls: "dc-ho-head" });
	if (sheet) {
		const b = head.createEl("button", { cls: "dc-ho-status", attr: { "aria-label": `Status: ${r.status || "none"}. Change it` } });
		statusTile(b, r.status);
		setTooltip(b, "Change the status");
		b.addEventListener("click", () => {
			const menu = new PopMenu().setCheckAtEnd();
			for (const name of statusNames(r.status)) menu.addItem((i) => i.setTitle(name).setIcon(statusLook(name).icon).setChecked(name === r.status).onClick(() => setPart(ed, sheet, "status", name)));
			menu.showAt(b, "below");
		});
	} else setIcon(head.createSpan({ cls: "dc-status-tile is-none", attr: { "aria-hidden": "true" } }), "minus");
	const name = head.createEl("button", { cls: "dc-ho-name" });
	name.createSpan({ cls: "dc-ho-title", text: r.name });
	name.createSpan({ cls: "dc-ho-sub", text: [sheet ? r.status || "No status" : "No sheet yet", sheet && partOf(ed.doc, sheet, "ticket")?.text].filter(Boolean).join(" · ") });
	setTooltip(name, "Show it on the canvas");
	name.addEventListener("click", () => go(r.screen));
	const file = sheet && p.notes.noteOf(sheet);
	if (file) iconButton(head, "file-text", `Open ${file.basename}`, () => p.notes.open(file));

	for (const q of r.open) {
		const line = card.createDiv({ cls: "dc-ho-question" });
		setIcon(line.createSpan({ cls: "dc-ho-icon" }), "circle-help");
		const text = line.createEl("button", { cls: "dc-ho-text", text: q.text.split("\n")[0] || "An unwritten question" });
		setTooltip(text, "Show the question");
		text.addEventListener("click", () => go(q.id));
		if (q.card) action(line, "check", "Answered", "Mark it as answered", () => setAnswered(ed, [q.id], true));
	}
	const actions = card.createDiv({ cls: "dc-ho-actions" });
	if (!sheet) return void action(actions, "plus", "Add sheet", "Status, ticket and notes, under the screen", () => addSheets(ed, [r.screen]));
	if (!r.open.length && !isReady(r.status)) action(actions, "thumbs-up", "Approve", "Nothing is open: set the status to Approved", () => setPart(ed, sheet, "status", "Approved"));
	if (!partOf(ed.doc, sheet, "ticket")?.text?.trim())
		action(actions, "ticket", "Add ticket", "Write the ticket's number or link", () => {
			ed.select([sheet]);
			p.showField("Ticket");
		});
	if (!actions.childElementCount) actions.remove();
}

function action(parent: HTMLElement, icon: string, text: string, tip: string, run: () => void): void {
	const b = parent.createEl("button", { cls: "dc-ho-action" });
	setIcon(b.createSpan({ cls: "dc-btn-icon" }), icon);
	b.createSpan({ text });
	setTooltip(b, tip);
	b.addEventListener("click", run);
}

/** Flow with nothing selected: how far the page is, and the way to the whole list. */
export function renderFlowSummary(p: FlowPanel, showHandoff: () => void): void {
	const { ed } = p;
	const list = readiness(ed.doc, ed.pageId, flowFrames(ed.doc, ed.pageId));
	if (!list.length) return;
	const body = p.section("Handoff");
	progress(body, list);
	button(body, "clipboard-check", "See what is left", showHandoff);
}
