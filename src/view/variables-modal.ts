import { findLink } from "../engine/libraries";
import { emptyState } from "./empty-state";
import { App, Modal, setIcon, setTooltip } from "obsidian";
import { Editor } from "../engine/editor";
import { Variable, VariableCollection, VariableType } from "../engine/types";
import { collections, variableGroups, variableMatches } from "../engine/variables";
import { colorField, formatNumber } from "./fields";

type Kind = "all" | VariableType;

/**
 * Edits the file's tokens: collections down the side, then a searchable
 * table of one collection's variables, grouped, with a column per mode.
 */
export class VariablesModal extends Modal {
	private shape = "";
	/** The list last shown: its collection, group, kind and search. */
	private shown = "";
	private readonly off: () => void;
	private updaters: (() => void)[] = [];
	/** Kept while Obsidian runs, so the dialog reopens where it was. */
	private static collectionId = "";
	private static kind: Kind = "all";
	private static group: string | null = null;
	private query = "";
	private searchFocused = false;

	constructor(app: App, private readonly editor: Editor, at?: { set: string; find?: string }) {
		super(app);
		if (at) {
			if (at.set !== VariablesModal.collectionId || at.find) VariablesModal.group = null;
			VariablesModal.collectionId = at.set;
			if (at.find) {
				VariablesModal.kind = "all";
				this.query = at.find;
			}
		}
		this.off = editor.on("doc", () => this.refresh());
	}

	onOpen(): void {
		this.modalEl.addClass("dc-tokens-modal");
		this.setTitle("Tokens");
		this.render();
	}

	onClose(): void {
		this.off();
		this.contentEl.empty();
	}

	private collection(): VariableCollection | undefined {
		const cols = collections(this.editor.doc);
		return cols.find((c) => c.id === VariablesModal.collectionId) ?? cols[0];
	}

	private shapeOf(): string {
		return JSON.stringify(collections(this.editor.doc).map((c) => [c.id, c.name, c.modes.map((m) => [m.id, m.name]), c.variables.map((v) => [v.id, v.name, v.type])]));
	}

	/** Rebuilds when collections, rows or columns change; value edits update in place. */
	private refresh(): void {
		if (this.shapeOf() !== this.shape) this.render();
		else for (const u of this.updaters) u();
	}

	/** How many layers use each variable. */
	private usage(): Map<string, number> {
		const out = new Map<string, number>();
		for (const n of this.editor.doc.nodes.values()) for (const id of new Set(Object.values(n.bindings ?? {}))) out.set(id, (out.get(id) ?? 0) + 1);
		return out;
	}

	private render(): void {
		const ed = this.editor;
		const el = this.contentEl;
		const top = el.querySelector(".dc-tokens-scroll")?.scrollTop ?? 0;
		el.empty();
		el.addClass("dc-tokens");
		this.updaters = [];
		this.shape = this.shapeOf();
		const cols = collections(ed.doc);
		const c = this.collection();
		if (c) VariablesModal.collectionId = c.id;

		// Side: collections, then the chosen one's groups.
		const side = el.createDiv({ cls: "dc-tokens-side" });
		side.createDiv({ cls: "dc-tokens-side-label", text: "Collections" });
		if (!cols.length) side.createDiv({ cls: "dc-tokens-side-empty", text: "None yet" });
		for (const col of cols) {
			const b = side.createEl("button", { cls: "dc-tokens-nav" });
			if (col === c) b.addClass("is-active");
			b.createSpan({ cls: "dc-tokens-nav-name", text: col.name });
			if (col.library) setIcon(b.createSpan({ cls: "dc-lib-mark", attr: { "aria-label": "From a library" } }), "library");
			b.createSpan({ cls: "dc-tokens-nav-count", text: String(col.variables.length) });
			b.addEventListener("click", () => {
				VariablesModal.collectionId = col.id;
				VariablesModal.group = null;
				this.render();
			});
			if (col.library) {
				setTooltip(b, `From ${findLink(ed.doc, col.library)?.name ?? "a library"}`);
				continue;
			}
			// Double-click to rename.
			b.addEventListener("dblclick", () => {
				const input = createEl("input", { type: "text", cls: "dc-tokens-rename", value: col.name });
				b.replaceWith(input);
				input.focus();
				input.select();
				const done = (save: boolean) => {
					const name = input.value.trim();
					if (save && name && name !== col.name) ed.renameCollection(col.id, name);
					else this.render();
				};
				input.addEventListener("keydown", (e) => {
					e.stopPropagation();
					if (e.key === "Enter") done(true);
					if (e.key === "Escape") done(false);
				});
				input.addEventListener("blur", () => done(true));
			});
			setTooltip(b, "Double-click to rename");
		}
		if (c && c.variables.length) {
			const groups = variableGroups(c.variables);
			if (groups.length > 1) {
				side.createDiv({ cls: "dc-tokens-side-label", text: "Groups" });
				const nav = (label: string, count: number, value: string | null) => {
					const b = side.createEl("button", { cls: "dc-tokens-nav is-group" });
					if (VariablesModal.group === value) b.addClass("is-active");
					b.createSpan({ cls: "dc-tokens-nav-name", text: label });
					b.createSpan({ cls: "dc-tokens-nav-count", text: String(count) });
					b.addEventListener("click", () => {
						VariablesModal.group = value;
						this.render();
					});
				};
				nav("All", c.variables.length, null);
				for (const g of groups) nav(g.name || "Other", g.variables.length, g.name);
			}
		}

		const main = el.createDiv({ cls: "dc-tokens-main" });
		// Tools: search, kind, add.
		const tools = main.createDiv({ cls: "dc-tokens-tools" });
		const searchBox = tools.createDiv({ cls: "dc-tokens-search" });
		setIcon(searchBox.createSpan({ cls: "dc-tokens-search-icon" }), "search");
		const search = searchBox.createEl("input", { type: "search", attr: { placeholder: "Search by name or hex", spellcheck: "false", "aria-label": "Search tokens" } });
		search.value = this.query;
		search.addEventListener("input", () => {
			this.query = search.value;
			this.searchFocused = true;
			this.render();
		});
		search.addEventListener("blur", () => (this.searchFocused = false));
		const kinds = tools.createDiv({ cls: "dc-tokens-kinds", attr: { role: "tablist", "aria-label": "Kind" } });
		for (const [value, label] of [
			["all", "All"],
			["color", "Colours"],
			["number", "Numbers"],
		] as [Kind, string][]) {
			const b = kinds.createEl("button", { text: label, attr: { role: "tab", "aria-selected": String(VariablesModal.kind === value) } });
			if (VariablesModal.kind === value) b.addClass("is-active");
			b.addEventListener("click", () => {
				VariablesModal.kind = value;
				this.render();
			});
		}
		tools.createDiv({ cls: "dc-grow" });
		const add = (type: VariableType, label: string) => {
			const b = tools.createEl("button", { cls: "dc-tokens-add" });
			setIcon(b.createSpan({ cls: "dc-tokens-add-icon" }), "plus");
			b.createSpan({ text: label });
			// Inside a slash group, new tokens go in it.
			const g = VariablesModal.group;
			const inGroup = g && c?.variables.some((v) => v.name.startsWith(`${g}/`)) ? `${g}/` : undefined;
			b.addEventListener("click", () => {
				if (!c?.library) return void ed.addVariable(type, inGroup, c?.id);
				// A library's set can't be added to: the token goes in the design's own.
				ed.addVariable(type);
				VariablesModal.collectionId = collections(ed.doc)[0].id;
				VariablesModal.group = null;
				this.render();
			});
		};
		add("color", "Colour");
		add("number", "Number");

		if (!c || !c.variables.length) {
			emptyState(main, { art: "token", title: "No tokens yet", text: "Add a colour or a number above. Each can have a light and a dark value." });
			return;
		}

		const usage = this.usage();
		const kind = VariablesModal.kind;
		const visible = c.variables.filter((v) => (kind === "all" || v.type === kind) && variableMatches(v, this.query, c.modes[0]?.id ?? ""));
		let groups = variableGroups(visible);
		if (VariablesModal.group !== null) groups = groups.filter((g) => g.name === VariablesModal.group);

		if (c.library) main.createDiv({ cls: "dc-hint dc-tokens-linked", text: `These come from ${findLink(ed.doc, c.library)?.name ?? "a library"}. Change them in the library's design, then take the update from Assets.` });
		const scroll = main.createDiv({ cls: "dc-tokens-scroll" });
		const table = scroll.createEl("table", { cls: "dc-tokens-table" });
		// Shown to look up, not to change.
		table.inert = !!c.library;
		table.toggleClass("is-linked", !!c.library);
		const head = table.createEl("thead").createEl("tr");
		head.createEl("th", { cls: "dc-tokens-th-name", text: "Name" });
		for (const m of c.modes) {
			const th = head.createEl("th", { cls: "dc-tokens-th-mode" });
			const wrap = th.createDiv({ cls: "dc-tokens-mode" });
			const input = wrap.createEl("input", { type: "text", value: m.name, attr: { "aria-label": "Mode name" } });
			input.addEventListener("change", () => input.value.trim() && ed.renameMode(m.id, input.value.trim()));
			if (c.modes.length > 1) {
				const x = wrap.createEl("button", { cls: "dc-tokens-icon", attr: { "aria-label": `Remove the ${m.name} mode` } });
				setIcon(x, "x");
				setTooltip(x, `Remove the ${m.name} mode`);
				x.addEventListener("click", () => ed.removeMode(m.id));
			}
		}
		const addTh = head.createEl("th", { cls: "dc-tokens-th-add" });
		const addMode = addTh.createEl("button", { cls: "dc-tokens-icon", attr: { "aria-label": "Add a mode" } });
		setIcon(addMode, "plus");
		setTooltip(addMode, "Add a mode, such as Dark");
		addMode.addEventListener("click", () => ed.addMode(undefined, c.id));

		const body = table.createEl("tbody");
		if (!groups.length) {
			const td = body.createEl("tr").createEl("td", { cls: "dc-tokens-none", attr: { colspan: String(c.modes.length + 2) } });
			td.setText(this.query.trim() ? `No tokens match “${this.query.trim()}”.` : "No tokens of this kind.");
		}
		const showGroups = groups.length > 1 || (groups[0]?.name ?? "") !== "";
		for (const g of groups) {
			if (showGroups) {
				const tr = body.createEl("tr", { cls: "dc-tokens-group" });
				const td = tr.createEl("td", { attr: { colspan: String(c.modes.length + 2) } });
				td.createSpan({ cls: "dc-tokens-group-name", text: g.name || "Other" });
				td.createSpan({ cls: "dc-tokens-group-count", text: String(g.variables.length) });
			}
			for (const v of g.variables) this.row(body, c, v, usage.get(v.id) ?? 0);
		}
		// Enter commits a field (the modal's own Enter handling would swallow it); focus selects it.
		for (const input of Array.from(table.querySelectorAll<HTMLInputElement>("input[type=text], input[type=number]"))) {
			input.addEventListener("focus", () => input.select());
			input.addEventListener("keydown", (e) => {
				if (e.key === "Enter") {
					e.preventDefault();
					input.blur();
				}
			});
		}
		// The same list keeps its place when a token is added, renamed or deleted.
		const shown = JSON.stringify([c.id, VariablesModal.group, kind, this.query]);
		if (shown === this.shown) scroll.scrollTop = top;
		this.shown = shown;
		if (this.searchFocused) {
			search.focus();
			search.setSelectionRange(search.value.length, search.value.length);
		}
	}

	private row(body: HTMLElement, c: VariableCollection, v: Variable, used: number): void {
		const ed = this.editor;
		const tr = body.createEl("tr", { cls: "dc-tokens-row" });
		const nameTd = tr.createEl("td", { cls: "dc-tokens-name" });
		const nameWrap = nameTd.createDiv({ cls: "dc-tokens-name-wrap" });
		setIcon(nameWrap.createSpan({ cls: "dc-tokens-type", attr: { "aria-label": v.type === "color" ? "Colour" : "Number" } }), v.type === "color" ? "palette" : "hash");
		const name = nameWrap.createEl("input", { type: "text", value: v.name, attr: { "aria-label": "Token name", spellcheck: "false" } });
		name.addEventListener("change", () => name.value.trim() && ed.renameVariable(v.id, name.value.trim()));
		for (const m of c.modes) {
			const td = tr.createEl("td", { cls: "dc-tokens-value" });
			const current = () => collections(ed.doc).find((x) => x.id === c.id)?.variables.find((x) => x.id === v.id)?.values[m.id];
			if (v.type === "color") {
				const f = colorField(td, {
					get: () => {
						const val = current();
						return typeof val === "string" ? val : null;
					},
					set: (hex, live) => ed.setVariableValue(v.id, m.id, hex, live ? `var-${v.id}-${m.id}` : undefined),
				});
				this.updaters.push(() => f.update());
			} else {
				const input = td.createEl("input", { type: "text", cls: "dc-tokens-number", attr: { inputmode: "decimal", "aria-label": `${v.name}, ${m.name}` } });
				const update = () => {
					if (document.activeElement === input) return;
					const val = current();
					input.value = typeof val === "number" ? formatNumber(val) : "";
				};
				input.addEventListener("change", () => {
					const n = Number(input.value);
					if (Number.isFinite(n)) ed.setVariableValue(v.id, m.id, n);
					else update();
				});
				update();
				this.updaters.push(update);
			}
		}
		const end = tr.createEl("td", { cls: "dc-tokens-end" });
		const wrap = end.createDiv({ cls: "dc-tokens-end-wrap" });
		const uses = wrap.createSpan({ cls: "dc-tokens-uses", text: used ? String(used) : "" });
		if (used) setTooltip(uses, `Used by ${used} layer${used === 1 ? "" : "s"}`);
		const del = wrap.createEl("button", { cls: "dc-tokens-icon dc-tokens-delete", attr: { "aria-label": `Delete ${v.name}` } });
		setIcon(del, "trash-2");
		setTooltip(del, used ? `Delete ${v.name}. Its ${used} layer${used === 1 ? "" : "s"} keep their current values.` : `Delete ${v.name}`);
		del.addEventListener("click", () => ed.deleteVariable(v.id));
	}
}
