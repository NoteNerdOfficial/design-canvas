import { App, setIcon, setTooltip } from "obsidian";
import { type ComponentProperty, type PropertyKind, componentProperties, parseVariant, variantProperties, variantWord } from "../engine/components";
import type { Doc } from "../engine/document";
import type { Editor } from "../engine/editor";
import { iconButton } from "./fields";
import { Floater } from "./floater";
import type { ComponentChoice } from "./libraries";
import { dropdown } from "./popover";

/** What the windows need from the view. */
export interface ComponentHost {
	readonly app: App;
	/** Every component there is to choose from, the design's own first. */
	componentChoices(): ComponentChoice[];
	/** Draws a component's picture. */
	componentPicture(parent: HTMLElement, c: ComponentChoice, width: number, height: number): void;
	/** Turns these instances into instances of a component, brought in from its library when it has to be. */
	swapTo(ids: string[], componentId: string): void;
	attachLinkSuggest(input: HTMLInputElement, onChoose: (link: string) => void): void;
	openLink(link: string, split: boolean): void;
}

export type RowKind = PropertyKind | "variant";

export const PROPERTY_ICON: Record<RowKind, string> = { variant: "diamond", text: "type", visible: "toggle-left", swap: "component" };
const PROPERTY_WORD: Record<RowKind, string> = { variant: "variant", text: "text", visible: "boolean", swap: "instance swap" };

/** What finds a property's row again after the panel was rebuilt. */
export const rowKey = (rootId: string, kind: RowKind, name: string) => `${rootId}|${kind}|${name}`;
/** The same for the window with a component's description. */
export const configKey = (rootId: string) => `${rootId}|config`;

/** A window that stays open while what it changes redraws the panel under it. */
export interface PanelWindow {
	key: string;
	floater: Floater;
	/** Shows changes made elsewhere, unless something in it is being typed in. */
	update(): void;
}

/** The name a component goes by: its set's, for a variant. */
export function componentName(doc: Doc, id: string | undefined): string {
	const main = doc.get(id);
	const set = main ? doc.get(main.parent) : null;
	return (set?.isComponentSet ? set.name : main?.name) ?? "Missing component";
}

/** A text field saved with Enter or on leaving it, and put back when what it says can't be used. */
export function nameInput(parent: HTMLElement, value: string, label: string, save: (v: string) => unknown): HTMLInputElement {
	const input = parent.createEl("input", { type: "text", cls: "dc-text-input dc-grow", value, attr: { "aria-label": label, spellcheck: "false" } });
	input.addEventListener("change", () => {
		const v = input.value.trim();
		if (!v || v === value || save(v) === false) input.value = value;
	});
	input.addEventListener("keydown", (e) => {
		e.stopPropagation();
		if (e.key === "Escape") input.value = value;
		if (e.key === "Enter" || e.key === "Escape") input.blur();
	});
	return input;
}

function openWindow(anchor: HTMLElement, key: string, title: string, draw: (body: HTMLElement, win: PanelWindow) => void): PanelWindow {
	let body!: HTMLElement;
	const floater = new Floater(
		anchor,
		(el, f) => {
			windowHead(el, title, f);
			body = el.createDiv({ cls: "dc-win-body" });
		},
		{ cls: "dc-win", label: title, commit: true },
	);
	const win: PanelWindow = {
		key,
		floater,
		update: () => {
			if (!floater.isOpen || body.contains(body.ownerDocument.activeElement)) return;
			body.empty();
			draw(body, win);
		},
	};
	draw(body, win);
	floater.place(anchor);
	return win;
}

function windowHead(el: HTMLElement, title: string, floater: Floater): void {
	const head = el.createDiv({ cls: "dc-win-head" });
	head.createSpan({ cls: "dc-win-title", text: title });
	iconButton(head, "x", "Close", () => floater.close());
}

function line(body: HTMLElement, label: string): HTMLElement {
	const row = body.createDiv({ cls: "dc-win-row" });
	row.createSpan({ cls: "dc-win-label", text: label });
	return row.createDiv({ cls: "dc-win-control" });
}

/** The name and values of a set's variant property. */
export function openVariantProperty(anchor: HTMLElement, ed: Editor, setId: string, name: string): PanelWindow {
	return openWindow(anchor, rowKey(setId, "variant", name), "Edit variant property", (body, win) => {
		const values = variantProperties(ed.doc, setId).get(name);
		if (!values) return win.floater.close();
		nameInput(line(body, "Name"), name, "Name", (v) => {
			const from = name;
			// Before the change, which redraws the panel and looks for this window's row.
			name = variantWord(v);
			win.key = rowKey(setId, "variant", name);
			if (ed.renameVariantProperty(setId, from, v)) return true;
			name = from;
			win.key = rowKey(setId, "variant", name);
			return false;
		});
		body.createDiv({ cls: "dc-win-sub", text: "Values" });
		const list = body.createDiv({ cls: "dc-win-values" });
		for (const v of values) nameInput(list, v, `Value ${v}`, (to) => ed.renameVariantValue(setId, name, v, to));
	});
}

/** The name of a text, boolean or instance swap property, and what instances start with. */
export function openProperty(anchor: HTMLElement, ed: Editor, host: ComponentHost, rootId: string, p: ComponentProperty): PanelWindow {
	const kind = p.kind;
	let name = p.name;
	const now = () => componentProperties(ed.doc, rootId).find((x) => x.name === name && x.kind === kind);
	return openWindow(anchor, rowKey(rootId, kind, name), `Edit ${PROPERTY_WORD[kind]} property`, (body, win) => {
		const prop = now();
		const layer = ed.doc.get(prop?.ids[0]);
		if (!prop || !layer) return win.floater.close();
		nameInput(line(body, "Name"), name, "Name", (v) => {
			name = v;
			win.key = rowKey(rootId, kind, v);
			ed.expose(prop.ids, kind, v);
		});
		const value = line(body, "Value");
		if (kind === "visible") {
			const toggle = value.createDiv({ cls: "checkbox-container dc-toggle", attr: { role: "switch", "aria-label": "Value", "aria-checked": String(layer.visible), tabindex: "0" } });
			toggle.toggleClass("is-enabled", layer.visible);
			const word = value.createSpan({ cls: "dc-win-word", text: layer.visible ? "True" : "False" });
			const flip = () => {
				const on = !ed.doc.get(prop.ids[0])?.visible;
				ed.setProperty(prop, on);
				toggle.toggleClass("is-enabled", on);
				toggle.setAttr("aria-checked", String(on));
				word.setText(on ? "True" : "False");
			};
			toggle.addEventListener("click", flip);
			toggle.addEventListener("keydown", (e) => {
				if (e.key !== " " && e.key !== "Enter") return;
				e.preventDefault();
				flip();
			});
		} else if (kind === "swap") swapButton(value, ed, host, () => now()?.ids ?? []);
		else wordsInput(value, "Value", () => ed.doc.get(prop.ids[0])?.text ?? "", (v, visit) => ed.setProperty(prop, v, `property-${rootId}-${name}-${visit}`));
		const layers = [...new Set(prop.ids.map((id) => ed.doc.get(id)?.name ?? ""))].join(", ");
		const pick = line(body, "Layer").createEl("button", { cls: "dc-win-link", text: layers });
		setTooltip(pick, "Select it on the canvas");
		pick.addEventListener("click", () => ed.select(prop.ids));
	});
}

/** A field that grows with its words. Each visit to it is one step to undo. */
export function wordsInput(parent: HTMLElement, label: string, get: () => string, set: (v: string, visit: string) => void): { update: () => void } {
	const input = parent.createEl("textarea", { cls: "dc-text-input dc-grow dc-prop-words", attr: { rows: "1", "aria-label": label } });
	const fit = () => {
		input.setCssStyles({ height: "auto" });
		input.setCssStyles({ height: `${Math.min(120, input.scrollHeight + 2)}px` });
	};
	const update = () => {
		if (input.ownerDocument.activeElement !== input) input.value = get();
	};
	let visit = "";
	input.addEventListener("focus", () => (visit = `${Date.now()}`));
	input.addEventListener("input", () => {
		set(input.value, visit);
		fit();
	});
	input.addEventListener("blur", update);
	input.addEventListener("keydown", (e) => {
		e.stopPropagation();
		if (e.key === "Escape") input.blur();
	});
	update();
	window.requestAnimationFrame(fit);
	return { update };
}

/** Shows which component instances are of, and opens the list to choose another. */
export function swapButton(parent: HTMLElement, ed: Editor, host: ComponentHost, ids: () => string[]): { update: () => void } {
	const b = parent.createEl("button", { cls: "dc-dropdown dc-grow dc-swap-pick" });
	setIcon(b.createSpan({ cls: "dc-instance-icon" }), "diamond");
	const label = b.createSpan({ cls: "dc-dropdown-label" });
	setIcon(b.createSpan({ cls: "dc-dropdown-chevron" }), "chevron-down");
	const update = () => label.setText(componentName(ed.doc, ed.doc.get(ids()[0])?.instanceOf));
	update();
	b.addEventListener("click", () => openChooser(b, ed, host, ids()));
	return { update };
}

/** The list the chooser last showed, by library name; empty for the design's own. */
let lastSource = "";

/** Lists components, with pictures, to take the place of some instances. */
export function openChooser(anchor: HTMLElement, ed: Editor, host: ComponentHost, ids: string[]): void {
	if (!ed.allowEdit()) return;
	const setOf = (id: string | undefined) => {
		const parent = ed.doc.get(ed.doc.get(id)?.parent);
		return parent?.isComponentSet ? parent.id : id;
	};
	const current = setOf(ed.doc.get(ids[0])?.instanceOf);
	const all = host.componentChoices().filter((c) => !ed.nestedSwapRefused(ids, c.id));
	const sources = [...new Set(["", ...all.map((c) => c.from)])];
	const mine = all.find((c) => setOf(c.id) === current);
	let source = mine ? mine.from : sources.includes(lastSource) ? lastSource : "";
	new Floater(
		anchor,
		(el, floater) => {
			windowHead(el, "Choose instance", floater);
			const top = el.createDiv({ cls: "dc-choose-top" });
			const search = top.createDiv({ cls: "dc-choose-search" });
			setIcon(search.createSpan({ cls: "dc-choose-search-icon" }), "search");
			const input = search.createEl("input", { type: "text", cls: "dc-text-input", attr: { placeholder: "Search components", "aria-label": "Search components", spellcheck: "false" } });
			const list = el.createDiv({ cls: "dc-choose-list" });
			const seen = new IntersectionObserver(
				(entries) => {
					for (const e of entries) {
						const c = shown[Number((e.target as HTMLElement).dataset.at)];
						if (!e.isIntersecting || !c) continue;
						seen.unobserve(e.target);
						host.componentPicture(e.target as HTMLElement, c, 44, 44);
					}
				},
				{ root: list, rootMargin: "80px" },
			);
			let shown: ComponentChoice[] = [];
			const fill = () => {
				seen.disconnect();
				list.empty();
				const q = input.value.trim().toLowerCase();
				shown = all.filter((c) => c.from === source && c.name.toLowerCase().includes(q));
				shown.forEach((c, i) => {
					const on = setOf(c.id) === current;
					const row = list.createEl("button", { cls: "dc-choose-item", attr: { "aria-pressed": String(on) } });
					row.toggleClass("is-current", on);
					const pic = row.createSpan({ cls: "dc-choose-pic" });
					pic.dataset.at = String(i);
					seen.observe(pic);
					row.createSpan({ cls: "dc-choose-name", text: c.name });
					row.addEventListener("click", () => {
						floater.close();
						if (!on) host.swapTo(ids, c.id);
					});
				});
				if (!shown.length) list.createDiv({ cls: "dc-hint", text: q ? `No component here is called “${input.value.trim()}”.` : "There is no component here to choose." });
			};
			if (sources.length > 1) {
				const dd = dropdown<string>(top, sources.map((s) => ({ value: s, label: s || "Created in this file" })), (v) => {
					source = lastSource = v;
					fill();
				}, { title: "Where from" });
				dd.set(source);
			}
			input.addEventListener("input", fill);
			input.addEventListener("keydown", (e) => {
				if (e.key === "Escape") return;
				e.stopPropagation();
				if (e.key === "Enter") list.querySelector<HTMLElement>(".dc-choose-item")?.click();
				if (e.key === "ArrowDown") list.querySelector<HTMLElement>(".dc-choose-item")?.focus();
			});
			list.addEventListener("keydown", (e) => {
				if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
				e.preventDefault();
				const at = list.ownerDocument.activeElement;
				const to = e.key === "ArrowDown" ? at?.nextElementSibling : (at?.previousElementSibling ?? input);
				(to as HTMLElement | null)?.focus();
			});
			floater.onClosed(() => seen.disconnect());
			fill();
			window.setTimeout(() => {
				if (!floater.isOpen) return;
				input.focus();
				const on = list.querySelector<HTMLElement>(".is-current");
				if (on) list.scrollTop = on.offsetTop - list.offsetTop - 60;
			});
		},
		{ cls: "dc-win dc-choose", label: "Choose instance" },
	);
}

/** Markdown the toolbar puts around the chosen words, or before each chosen line. */
const FORMATS: { icon: string; tip: string; wrap?: [string, string]; line?: (i: number) => string }[] = [
	{ icon: "bold", tip: "Bold", wrap: ["**", "**"] },
	{ icon: "italic", tip: "Italic", wrap: ["*", "*"] },
	{ icon: "strikethrough", tip: "Strikethrough", wrap: ["~~", "~~"] },
	{ icon: "heading-1", tip: "Heading", line: () => "# " },
	{ icon: "list", tip: "Bulleted list", line: () => "- " },
	{ icon: "list-ordered", tip: "Numbered list", line: (i) => `${i + 1}. ` },
	{ icon: "link", tip: "Link", wrap: ["[", "](https://)"] },
	{ icon: "code", tip: "Code", wrap: ["`", "`"] },
	{ icon: "square-code", tip: "Code block", wrap: ["```\n", "\n```"] },
];

/** A component's description and its documentation. */
export function openConfiguration(anchor: HTMLElement, ed: Editor, host: ComponentHost, id: string): PanelWindow {
	return openWindow(anchor, configKey(id), "Component configuration", (body) => {
		body.createDiv({ cls: "dc-win-sub", text: "Description" });
		const box = body.createDiv({ cls: "dc-describe" });
		const area = box.createEl("textarea", { attr: { "aria-label": "Description", placeholder: "What it is for and how to use it", rows: "5" } });
		area.value = ed.doc.get(id)?.description ?? "";
		let visit = 0;
		area.addEventListener("focus", () => visit++);
		area.addEventListener("input", () => ed.describe(id, { description: area.value }, `describe-${id}-${visit}`));
		area.addEventListener("keydown", (e) => e.key !== "Escape" && e.stopPropagation());
		const bar = box.createDiv({ cls: "dc-describe-bar", attr: { role: "toolbar", "aria-label": "Formatting" } });
		for (const f of FORMATS) {
			const b = iconButton(bar, f.icon, f.tip, () => {
				const { selectionStart: a, selectionEnd: z, value } = area;
				let from = a;
				let to = z;
				let words: string;
				let chosen: [number, number];
				if (f.line) {
					const mark = f.line;
					from = value.lastIndexOf("\n", a - 1) + 1;
					words = value.slice(from, to).split("\n").map((l, i) => mark(i) + l).join("\n");
					chosen = [from + words.length, from + words.length];
				} else {
					const [before, after] = f.wrap as [string, string];
					words = before + value.slice(a, z) + after;
					chosen = [a + before.length, z + before.length];
				}
				area.focus();
				area.setRangeText(words, from, to, "end");
				area.setSelectionRange(...chosen);
				area.dispatchEvent(new Event("input"));
			});
			// Keeps the words chosen in the field.
			b.addEventListener("pointerdown", (e) => e.preventDefault());
			b.addEventListener("mousedown", (e) => e.preventDefault());
		}
		body.createDiv({ cls: "dc-win-sub", text: "Link" });
		const row = body.createDiv({ cls: "dc-win-link-row" });
		const link = row.createEl("input", { type: "text", cls: "dc-text-input dc-grow", value: ed.doc.get(id)?.docs ?? "", attr: { placeholder: "Web address or note", "aria-label": "Link to documentation", spellcheck: "false" } });
		const save = (v: string) => ed.describe(id, { docs: v.trim() });
		link.addEventListener("change", () => save(link.value));
		link.addEventListener("keydown", (e) => {
			if (e.key !== "Escape") e.stopPropagation();
			if (e.key === "Enter") link.blur();
		});
		host.attachLinkSuggest(link, (v) => {
			link.value = v;
			save(v);
		});
	});
}

/** Markdown as plain words on one line, for a short preview. */
export function plainWords(md: string): string {
	return md
		.replace(/```\w*\n?/g, "")
		.replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/^\s*(?:#{1,6}|[-*+]|\d+\.|>)\s+/gm, "")
		.replace(/(\*\*|__|~~|`|\*)/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

/** What an instance's variant is for one of its set's properties. */
export const variantValue = (doc: Doc, instanceId: string, prop: string): string | undefined => parseVariant(doc.get(doc.get(instanceId)?.instanceOf)?.name ?? "")[prop];
