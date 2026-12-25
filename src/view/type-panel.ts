import { glide } from "./glide";
import { setIcon, setTooltip } from "obsidian";
import type { Editor } from "../engine/editor";
import { type FontInfo, ON_BY_DEFAULT, featureGroups } from "../engine/font-info";
import { fontString } from "../engine/text";
import { textOptionsCss, withText } from "../engine/text-options";
import type { TextStyle } from "../engine/types";
import { fontInfo } from "./fonts";
import { type Field, numberField } from "./fields";
import { Floater } from "./floater";

export interface TypePanelHost {
	editor: Editor;
	/** The first selected text layer's style and words. */
	sample(): { style: TextStyle; text: string } | null;
	/** An option's value on every selected layer; null when they differ. */
	get<K extends keyof TextStyle>(k: K): TextStyle[K] | null;
	set(patch: Partial<Record<keyof TextStyle, unknown>>): void;
	/** Turns cutting text off on or off; how depends on the layer's size. */
	setCutOff(on: boolean): void;
}

type Choice<T> = { value: T; tip: string; icon?: string; text?: string; cls?: string };
type Tab = "basics" | "details" | "variable";

/** The tab last open, for the next time. */
let lastTab: Tab = "basics";

/** Everything about type beyond the panel's main fields, with a preview: basics, the font's own features, and its variable axes. */
export class TypePanel {
	readonly floater: Floater;
	private fields: Field[] = [];
	private body!: HTMLElement;
	private preview!: HTMLElement;
	private info: FontInfo | null | undefined;
	private family = "";
	private tab: Tab = lastTab;
	private trying: Partial<Record<keyof TextStyle, unknown>> | null = null;

	constructor(private readonly anchor: HTMLElement, private readonly host: TypePanelHost) {
		this.floater = new Floater(anchor, (el, floater) => this.build(el, floater), { cls: "dc-type", label: "Type settings" });
		this.update();
	}

	private build(el: HTMLElement, floater: Floater): void {
		const head = el.createDiv({ cls: "dc-type-head" });
		const tabs = head.createDiv({ cls: "dc-type-tabs", attr: { role: "tablist" } });
		for (const [id, label] of [["basics", "Basics"], ["details", "Details"], ["variable", "Variable"]] as const) {
			const b = tabs.createEl("button", { text: label, attr: { role: "tab", "aria-selected": String(id === this.tab) } });
			b.toggleClass("is-active", id === this.tab);
			b.addEventListener("click", () => {
				this.tab = lastTab = id;
				for (const x of Array.from(tabs.children)) {
					x.toggleClass("is-active", x === b);
					x.setAttribute("aria-selected", String(x === b));
				}
				this.draw();
			});
		}
		const close = head.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Close" } });
		setIcon(close, "x");
		close.addEventListener("click", () => floater.close());
		this.preview = el.createDiv({ cls: "dc-type-preview", attr: { "aria-hidden": "true" } }).createDiv({ cls: "dc-type-preview-text" });
		this.body = el.createDiv({ cls: "dc-type-body" });
	}

	/** Follows changes made anywhere else, and a change of font. */
	update(): void {
		if (!this.floater.isOpen) return;
		const family = this.host.get("fontFamily") ?? "";
		if (family !== this.family || this.info === undefined) {
			this.family = family;
			this.info = undefined;
			this.draw();
			void (family ? fontInfo(family) : Promise.resolve(null)).then((i) => {
				if (family !== this.family || !this.floater.isOpen) return;
				this.info = i;
				if (this.tab !== "basics") this.draw();
			});
			this.info ??= null;
			return;
		}
		this.fields.forEach((f) => f.update());
		this.drawPreview();
	}

	private drawPreview(): void {
		const s = this.host.sample();
		if (!s) return;
		const style = withText(s.style, this.trying ?? {});
		const size = 28;
		const shown = { ...style, fontSize: size, lineHeight: 36, maxLines: undefined, trim: undefined, valign: undefined, paragraphIndent: style.paragraphIndent ? size : undefined };
		this.preview.setText(s.text.trim().slice(0, 80) || "Preview");
		this.preview.style.cssText = `font: ${fontString(shown)}; line-height: 36px; letter-spacing: ${(style.letterSpacing / Math.max(1, style.fontSize)).toFixed(3)}em; text-align: ${style.align}; ${textOptionsCss(shown, 36, 72).join(" ")}`;
	}

	private set(patch: Partial<Record<keyof TextStyle, unknown>>): void {
		this.trying = null;
		this.host.set(patch);
		this.update();
	}

	private add(f: Field): Field {
		f.update();
		this.fields.push(f);
		return f;
	}

	private row(parent: HTMLElement, label: string): HTMLElement {
		const r = parent.createDiv({ cls: "dc-type-row" });
		r.createSpan({ cls: "dc-type-label", text: label });
		return r;
	}

	/** A row of choices, one of them on. Resting on one shows it in the preview. */
	private choices<T>(row: HTMLElement, list: Choice<T>[], get: () => T | null, patch: (v: T) => Partial<Record<keyof TextStyle, unknown>>, set?: (v: T) => void): void {
		const el = row.createDiv({ cls: "dc-segmented", attr: { role: "radiogroup" } });
		const buttons = list.map((c) => {
			const b = el.createEl("button", { cls: `dc-icon-btn clickable-icon ${c.cls ?? ""}`.trim(), attr: { role: "radio", "aria-label": c.tip } });
			if (c.icon) setIcon(b, c.icon);
			else b.setText(c.text ?? "");
			setTooltip(b, c.tip);
			b.addEventListener("click", () => (set ? set(c.value) : this.set(patch(c.value))));
			b.addEventListener("mouseenter", () => {
				this.trying = patch(c.value);
				this.drawPreview();
			});
			b.addEventListener("mouseleave", () => {
				this.trying = null;
				this.drawPreview();
			});
			return b;
		});
		const slide = glide(el, `type|${list.map((c) => c.tip).join("|")}`);
		this.add({
			el,
			update: () => {
				const v = get();
				list.forEach((c, i) => {
					buttons[i].toggleClass("is-active", c.value === v);
					buttons[i].setAttr("aria-checked", String(c.value === v));
				});
				slide();
			},
		});
	}

	private section(title?: string): HTMLElement {
		const s = this.body.createDiv({ cls: "dc-type-section" });
		if (title) s.createDiv({ cls: "dc-type-title", text: title });
		return s;
	}

	private draw(): void {
		this.fields = [];
		this.trying = null;
		this.body.empty();
		this.body.scrollTop = 0;
		if (this.tab === "basics") this.basics();
		else if (this.tab === "details") this.details();
		else this.variable();
		this.drawPreview();
		if (this.floater) this.floater.place(this.anchor);
	}

	private option<K extends keyof TextStyle, T>(k: K, none: T): () => T | null {
		return () => {
			const v = this.host.get(k);
			return v === null ? null : ((v as T | undefined) ?? none);
		};
	}

	private basics(): void {
		const h = this.host;
		const off = <T>(value: T, tip: string): Choice<T> => ({ value, tip, icon: "minus" });
		const a = this.section();
		this.choices(this.row(a, "Alignment"), [
			{ value: "left", tip: "Align left", icon: "align-left" },
			{ value: "center", tip: "Align centre", icon: "align-center" },
			{ value: "right", tip: "Align right", icon: "align-right" },
			{ value: "justify", tip: "Justify", icon: "align-justify" },
		], () => h.get("align") as string | null, (align) => ({ align }));
		this.choices(this.row(a, "Decoration"), [off("none", "None"), { value: "underline", tip: "Underline", icon: "underline" }, { value: "strikethrough", tip: "Strikethrough", icon: "strikethrough" }], this.option("decoration", "none"), (v) => ({ decoration: v === "none" ? undefined : v }));
		this.choices(this.row(a, "Case"), [
			off("none", "As typed"),
			{ value: "upper", tip: "Upper case", text: "AG" },
			{ value: "lower", tip: "Lower case", text: "ag" },
			{ value: "title", tip: "Title case", text: "Ag" },
			{ value: "small-caps", tip: "Small capitals", text: "Ag", cls: "is-small-caps" },
		], this.option("case", "none"), (v) => ({ case: v === "none" ? undefined : v }));
		this.choices(this.row(a, "Slope"), [off(false, "Upright"), { value: true, tip: "Italic", icon: "italic" }], this.option("italic", false), (v) => ({ italic: v || undefined }));

		const b = this.section();
		this.choices(this.row(b, "Vertical trim"), [{ value: false, tip: "Full line height", icon: "dc-trim-none" }, { value: true, tip: "Capitals to baseline", icon: "dc-trim-cap" }], this.option("trim", false), (v) => ({ trim: v || undefined }));
		this.choices(this.row(b, "List style"), [off("none", "None"), { value: "bullet", tip: "Bulleted list", icon: "list" }, { value: "number", tip: "Numbered list", icon: "list-ordered" }], this.option("list", "none"), (v) => ({ list: v === "none" ? undefined : v }));
		this.number(b, "Paragraph spacing", "paragraphSpacing");
		this.number(b, "Paragraph indent", "paragraphIndent");
		this.choices(this.row(b, "Truncate text"), [off(false, "Show it all"), { value: true, tip: "Cut off with …", text: "A…" }], () => {
			const v = h.get("maxLines");
			// null is also what a mixed selection gives; both read as "not all cut off".
			return v !== null && v !== undefined;
		}, () => ({}), (on) => {
			h.setCutOff(on);
			this.draw();
		});
		if (typeof h.get("maxLines") === "number") {
			const r = this.row(b, "Lines");
			this.add(numberField(r, h.editor, { label: "", get: () => h.get("maxLines") ?? 0, set: (v) => this.set({ maxLines: Math.max(0, Math.round(v)) }), min: 0, precision: 0 }));
			r.setAttr("title", "0 is as many lines as fit a fixed box");
		}
		this.choices(this.row(b, "Line breaks"), [{ value: false, tip: "Fill each line", text: "Auto" }, { value: true, tip: "Lines of about the same length", text: "Balance" }], this.option("balance", false), (v) => ({ balance: v || undefined }));
	}

	private number(parent: HTMLElement, label: string, k: "paragraphSpacing" | "paragraphIndent"): void {
		const h = this.host;
		this.add(numberField(this.row(parent, label), h.editor, { label: "", min: 0, get: () => this.option(k, 0)(), set: (v) => this.set({ [k]: v || undefined }) }));
	}

	/** Whether a feature is on: set, or on unless turned off. */
	private feature(tag: string): boolean | null {
		const f = this.host.get("features");
		if (f === null) return null;
		return f?.[tag] !== undefined ? f[tag] > 0 : ON_BY_DEFAULT.has(tag);
	}

	/** The features with some turned on (1), off (0) or back to the font's own way (null). */
	private withFeatures(patch: Record<string, number | null>): Partial<Record<keyof TextStyle, unknown>> {
		const now: Record<string, number | null> = { ...(this.host.sample()?.style.features ?? {}), ...patch };
		return { features: Object.fromEntries(Object.entries(now).filter(([, v]) => v !== null)) };
	}

	private toggle(row: HTMLElement, tag: string): void {
		const standard = ON_BY_DEFAULT.has(tag);
		this.choices(row, [{ value: false, tip: "Off", icon: "minus" }, { value: true, tip: "On", icon: "check" }], () => this.feature(tag), (on) => this.withFeatures({ [tag]: on === standard ? null : on ? 1 : 0 }));
	}

	private empty(text: string): void {
		this.body.createDiv({ cls: "dc-type-empty", text });
	}

	private details(): void {
		const info = this.info;
		if (!info) return this.empty(this.family ? `${this.family} isn't installed here, or its file can't be read, so its features aren't known.` : "These layers use different fonts.");
		const has = info.features;
		const groups = featureGroups(info);
		const pick = (row: HTMLElement, tags: string[], list: Choice<string>[]) => {
			const on = () => {
				const f = this.host.get("features");
				return f === null ? null : (tags.find((t) => f?.[t]) ?? "none");
			};
			this.choices(row, list, on, (v) => this.withFeatures(Object.fromEntries(tags.map((t) => [t, t === v ? 1 : null]))));
		};
		const numbers = (sec: HTMLElement) => {
			if (has.has("onum") || has.has("lnum")) pick(this.row(sec, "Style"), ["lnum", "onum"], [{ value: "none", tip: "As the font has them", icon: "minus" }, ...(has.has("lnum") ? [{ value: "lnum", tip: "Lining", text: "17", cls: "is-lining" }] : []), ...(has.has("onum") ? [{ value: "onum", tip: "Old style", text: "17", cls: "is-oldstyle" }] : [])]);
			if (has.has("tnum") || has.has("pnum")) pick(this.row(sec, "Width"), ["pnum", "tnum"], [{ value: "none", tip: "As the font has them", icon: "minus" }, ...(has.has("pnum") ? [{ value: "pnum", tip: "Proportional", text: "11" }] : []), ...(has.has("tnum") ? [{ value: "tnum", tip: "All the same width, for columns", text: "1 1" }] : [])]);
			if (has.has("subs") || has.has("sups")) pick(this.row(sec, "Position"), ["subs", "sups"], [...(has.has("subs") ? [{ value: "subs", tip: "Subscript", icon: "subscript" }] : []), { value: "none", tip: "On the line", icon: "minus" }, ...(has.has("sups") ? [{ value: "sups", tip: "Superscript", icon: "superscript" }] : [])]);
		};
		const anyNumbers = ["onum", "lnum", "tnum", "pnum", "subs", "sups"].some((t) => has.has(t));
		if (anyNumbers && !groups.some((g) => g.title === "Numbers")) groups.unshift({ title: "Numbers", items: [] });
		if (!groups.length) return this.empty(`${this.family} has no optional features.`);
		for (const g of groups) {
			const sec = this.section(g.title);
			if (g.title === "Numbers") numbers(sec);
			for (const i of g.items) this.toggle(this.row(sec, i.label), i.tag);
		}
	}

	private variable(): void {
		const info = this.info;
		if (!info?.axes.length) return this.empty(this.family ? `${this.family} isn't a variable font. Choose one, such as Inter, to set its weight and other axes freely.` : "These layers use different fonts.");
		const h = this.host;
		for (const x of info.axes) {
			const weight = x.tag === "wght";
			const get = () => {
				if (weight) return h.get("fontWeight");
				const a = h.get("axes");
				if (a === null || a?.[x.tag] !== undefined) return a === null ? null : a[x.tag];
				// Optical size follows the text's size until it is set.
				return x.tag === "opsz" ? Math.max(x.min, Math.min(x.max, h.sample()?.style.fontSize ?? x.def)) : x.def;
			};
			const set = (v: number) => {
				const c = Math.max(x.min, Math.min(x.max, v));
				if (weight) return this.set({ fontWeight: Math.round(c) });
				const axes = { ...(h.sample()?.style.axes ?? {}) };
				if (c === x.def && x.tag !== "opsz") delete axes[x.tag];
				else axes[x.tag] = c;
				this.set({ axes });
			};
			const sec = this.section();
			this.add(numberField(this.row(sec, x.name), h.editor, { label: "", min: x.min, max: x.max, get, set }));
			const range = sec.createEl("input", { type: "range", cls: "dc-type-range", attr: { min: String(x.min), max: String(x.max), step: weight || x.max - x.min > 20 ? "1" : "0.1", "aria-label": x.name } });
			range.addEventListener("input", () => set(Number(range.value)));
			// A drag is one step to undo.
			range.addEventListener("pointerdown", () => {
				h.editor.begin("Edit");
				const end = () => {
					window.removeEventListener("pointerup", end, true);
					window.removeEventListener("pointercancel", end, true);
					window.setTimeout(() => h.editor.commit(), 0);
				};
				window.addEventListener("pointerup", end, true);
				window.addEventListener("pointercancel", end, true);
			});
			this.add({
				el: range,
				update: () => {
					const v = get() ?? x.def;
					range.value = String(v);
					range.setCssProps({ "--dc-at": `${((v - x.min) / Math.max(0.001, x.max - x.min)) * 100}%` });
				},
			});
		}
	}
}

