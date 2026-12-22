import { App, Modal, setIcon } from "obsidian";
import { Editor } from "../engine/editor";
import { VariableType } from "../engine/types";
import { collections } from "../engine/variables";
import { parseHex } from "./fields";

/** A table of the file's variables: one row per variable, one column per mode. */
export class VariablesModal extends Modal {
	private shape = "";
	private readonly off: () => void;

	constructor(app: App, private readonly editor: Editor) {
		super(app);
		this.off = editor.on("doc", () => this.refresh());
	}

	onOpen(): void {
		this.modalEl.addClass("dc-variables-modal");
		this.setTitle("Variables");
		this.render();
	}

	onClose(): void {
		this.off();
		this.contentEl.empty();
	}

	/** Rebuilds when rows or columns change; value edits update in place. */
	private refresh(): void {
		const c = collections(this.editor.doc)[0];
		const shape = c ? JSON.stringify([c.modes.map((m) => [m.id, m.name]), c.variables.map((v) => [v.id, v.name, v.type])]) : "";
		if (shape !== this.shape) this.render();
		else this.updateValues();
	}

	private updaters: (() => void)[] = [];

	private updateValues(): void {
		for (const u of this.updaters) u();
	}

	private render(): void {
		const ed = this.editor;
		const el = this.contentEl;
		el.empty();
		this.updaters = [];
		const c = collections(ed.doc)[0];
		this.shape = c ? JSON.stringify([c.modes.map((m) => [m.id, m.name]), c.variables.map((v) => [v.id, v.name, v.type])]) : "";
		if (!c || !c.variables.length) {
			el.createDiv({ cls: "dc-hint", text: "Variables hold colours and numbers you can reuse across layers, with a value for each mode such as Light and Dark." });
		}
		if (c) {
			const table = el.createEl("table", { cls: "dc-var-table" });
			const head = table.createEl("thead").createEl("tr");
			head.createEl("th", { text: "Name" });
			for (const m of c.modes) {
				const th = head.createEl("th");
				const input = th.createEl("input", { type: "text", cls: "dc-var-mode", value: m.name });
				input.addEventListener("change", () => input.value.trim() && ed.renameMode(m.id, input.value.trim()));
				if (c.modes.length > 1) {
					const x = th.createSpan({ cls: "dc-var-remove clickable-icon", attr: { "aria-label": `Remove ${m.name} mode` } });
					setIcon(x, "x");
					x.addEventListener("click", () => ed.removeMode(m.id));
				}
			}
			const addTh = head.createEl("th", { cls: "dc-var-add-col" });
			const addMode = addTh.createSpan({ cls: "clickable-icon", attr: { "aria-label": "Add mode" } });
			setIcon(addMode, "plus");
			addMode.addEventListener("click", () => ed.addMode());
			const body = table.createEl("tbody");
			for (const v of c.variables) {
				const tr = body.createEl("tr");
				const nameTd = tr.createEl("td", { cls: "dc-var-name" });
				setIcon(nameTd.createSpan({ cls: "dc-var-type" }), v.type === "color" ? "palette" : "hash");
				const name = nameTd.createEl("input", { type: "text", value: v.name });
				name.addEventListener("change", () => name.value.trim() && ed.renameVariable(v.id, name.value.trim()));
				for (const m of c.modes) {
					const td = tr.createEl("td");
					const current = () => collections(ed.doc)[0]?.variables.find((x) => x.id === v.id)?.values[m.id];
					if (v.type === "color") {
						const wrap = td.createDiv({ cls: "dc-var-color" });
						const picker = wrap.createEl("input", { type: "color" });
						const hex = wrap.createEl("input", { type: "text", cls: "dc-hex" });
						const update = () => {
							const val = String(current() ?? "#000000");
							picker.value = val;
							if (document.activeElement !== hex) hex.value = val.replace("#", "").toUpperCase();
						};
						picker.addEventListener("input", () => ed.setVariableValue(v.id, m.id, picker.value, `var-${v.id}-${m.id}`));
						hex.addEventListener("change", () => {
							const p = parseHex(hex.value);
							if (p) ed.setVariableValue(v.id, m.id, p);
						});
						update();
						this.updaters.push(update);
					} else {
						const input = td.createEl("input", { type: "number", cls: "dc-var-number" });
						const update = () => {
							if (document.activeElement !== input) input.value = String(current() ?? 0);
						};
						input.addEventListener("change", () => {
							const n = Number(input.value);
							if (Number.isFinite(n)) ed.setVariableValue(v.id, m.id, n);
						});
						update();
						this.updaters.push(update);
					}
				}
				const del = tr.createEl("td").createSpan({ cls: "dc-var-remove clickable-icon", attr: { "aria-label": `Delete ${v.name}` } });
				setIcon(del, "trash-2");
				del.addEventListener("click", () => ed.deleteVariable(v.id));
			}
		}
		// Enter commits a field (the modal's own Enter handling would swallow it) and focus selects it.
		for (const input of Array.from(el.querySelectorAll<HTMLInputElement>("input[type=text], input[type=number]"))) {
			input.addEventListener("focus", () => input.select());
			input.addEventListener("keydown", (e) => {
				if (e.key === "Enter") {
					e.preventDefault();
					input.blur();
				}
			});
		}
		const actions = el.createDiv({ cls: "dc-var-actions" });
		const add = (type: VariableType, label: string) => {
			const b = actions.createEl("button", { text: label });
			b.addEventListener("click", () => ed.addVariable(type));
		};
		add("color", "Add colour");
		add("number", "Add number");
	}
}
