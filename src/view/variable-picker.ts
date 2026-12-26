import { setIcon, setTooltip } from "obsidian";
import type { Variable, VariableCollection, VariableType } from "../engine/types";
import { variableGroups, variableLeaf, variableMatches } from "../engine/variables";
import { formatNumber } from "./fields";
import { Floater } from "./floater";

export interface VariablePickerOptions {
	collections: VariableCollection[];
	type: VariableType;
	/** The variable bound now, if any. */
	current: string | null;
	/** The mode whose values are shown, per collection. */
	modeOf: (c: VariableCollection) => string;
	pick: (variableId: string) => void;
	detach: () => void;
	create: () => void;
	edit: () => void;
}

/** Shows a variable's value: a swatch for colours, the number for sizes. */
export function variablePreview(parent: HTMLElement, v: Variable, value: string | number | undefined): void {
	if (v.type === "color") {
		const sw = parent.createSpan({ cls: "dc-var-swatch" });
		sw.setCssProps({ "--dc-swatch": typeof value === "string" ? value : "transparent" });
	} else parent.createSpan({ cls: "dc-var-number", text: typeof value === "number" ? formatNumber(value) : "–" });
}

/** A searchable list of the variables a field can use, grouped, with each one's value. */
export function openVariablePicker(anchor: HTMLElement, o: VariablePickerOptions): Floater {
	return new Floater(
		anchor,
		(el, floater) => {
			const noun = o.type === "color" ? "colour" : "number";
			const head = el.createDiv({ cls: "dc-vp-head" });
			setIcon(head.createSpan({ cls: "dc-vp-search-icon" }), "search");
			const search = head.createEl("input", { type: "search", cls: "dc-vp-search", attr: { placeholder: `Search ${noun} variables`, spellcheck: "false", "aria-label": `Search ${noun} variables` } });
			const list = el.createDiv({ cls: "dc-vp-list", attr: { role: "listbox", "aria-label": `${noun} variables` } });
			const foot = el.createDiv({ cls: "dc-vp-foot" });
			const action = (icon: string, text: string, fn: () => void, cls = "") => {
				const b = foot.createEl("button", { cls: `dc-vp-action ${cls}`.trim() });
				setIcon(b.createSpan({ cls: "dc-vp-action-icon" }), icon);
				if (text) b.createSpan({ text });
				b.addEventListener("click", () => {
					floater.close();
					fn();
				});
				return b;
			};
			action("plus", "New variable", o.create);
			if (o.current) action("unlink", "Detach", o.detach);
			const edit = action("dc-sliders", "", o.edit, "dc-vp-edit");
			edit.setAttr("aria-label", "Edit variables");
			setTooltip(edit, "Edit variables");

			let rows: { el: HTMLElement; id: string }[] = [];
			let focus = -1;
			const setFocus = (i: number) => {
				rows[focus]?.el.removeClass("is-focused");
				focus = Math.max(-1, Math.min(rows.length - 1, i));
				const r = rows[focus];
				if (!r) return;
				r.el.addClass("is-focused");
				r.el.scrollIntoView({ block: "nearest" });
			};
			const choose = (id: string) => {
				floater.close();
				o.pick(id);
			};
			const draw = () => {
				list.empty();
				rows = [];
				focus = -1;
				const q = search.value;
				const cols = o.collections.map((c) => ({ c, vars: c.variables.filter((v) => v.type === o.type && variableMatches(v, q, o.modeOf(c))) })).filter((x) => x.vars.length);
				if (!cols.length) {
					const empty = list.createDiv({ cls: "dc-vp-empty" });
					empty.setText(q.trim() ? `No ${noun} variables match “${q.trim()}”.` : `No ${noun} variables yet. Make one from this value with “New variable”.`);
					return;
				}
				for (const { c, vars } of cols) {
					if (o.collections.length > 1) list.createDiv({ cls: "dc-vp-collection", text: c.name });
					const mode = o.modeOf(c);
					for (const g of variableGroups(vars)) {
						if (g.name) list.createDiv({ cls: "dc-vp-group", text: g.name });
						else if (variableGroups(vars).length > 1) list.createDiv({ cls: "dc-vp-group", text: "Other" });
						for (const v of g.variables) {
							const row = list.createDiv({ cls: "dc-vp-row", attr: { role: "option", "aria-selected": String(v.id === o.current) } });
							if (v.id === o.current) row.addClass("is-current");
							variablePreview(row, v, v.values[mode]);
							row.createSpan({ cls: "dc-vp-name", text: g.name && v.name.includes("/") ? variableLeaf(v.name) : v.name, attr: { title: v.name } });
							const value = v.values[mode];
							if (v.type === "color" && typeof value === "string") row.createSpan({ cls: "dc-vp-value", text: value.replace("#", "").toUpperCase() });
							if (v.id === o.current) setIcon(row.createSpan({ cls: "dc-vp-check" }), "check");
							const index = rows.length;
							rows.push({ el: row, id: v.id });
							row.addEventListener("mousemove", () => focus !== index && setFocus(index));
							row.addEventListener("click", () => choose(v.id));
						}
					}
				}
				const cur = rows.findIndex((r) => r.id === o.current);
				if (cur >= 0 && !q) setFocus(cur);
				else if (q) setFocus(0);
			};
			search.addEventListener("input", draw);
			search.addEventListener("keydown", (e) => {
				e.stopPropagation();
				if (e.key === "ArrowDown") setFocus(focus + 1);
				else if (e.key === "ArrowUp") setFocus(focus - 1);
				else if (e.key === "Enter" && rows[focus]) choose(rows[focus].id);
				else return;
				e.preventDefault();
			});
			draw();
			window.setTimeout(() => search.focus(), 0);
		},
		{ cls: "dc-vp", label: o.type === "color" ? "Colour variables" : "Number variables" },
	);
}
