import { setIcon, setTooltip } from "obsidian";
import { steadyIcon, steadyText } from "./steady";

/**
 * Menus and dropdowns drawn by the plugin itself, so they look the same on
 * every system and match the panels. The calls mirror Obsidian's Menu, so a
 * menu is built the same way: addItem, addSeparator, then show it.
 */

export class PopItem {
	title = "";
	icon: string | null = null;
	hint = "";
	/** A short line under the title saying what the item does. */
	description = "";
	checked = false;
	disabled = false;
	action: ((e?: MouseEvent | KeyboardEvent) => void) | null = null;
	/** A few short choices side by side in the row; picking one returns whether the menu stays open. */
	choices: { options: { value: string; label: string }[]; value: string; pick: (value: string) => boolean } | null = null;
	/** Draws a preview before the title, such as a swatch or a type sample. */
	preview: ((el: HTMLElement) => void) | null = null;
	/** Styles the title itself, for example in a text style's own font. */
	titleStyle: Record<string, string> | null = null;

	setTitle(title: string): this {
		this.title = title;
		return this;
	}
	setIcon(icon: string | null): this {
		this.icon = icon;
		return this;
	}
	/** A shortcut or value shown on the right. */
	setHint(hint: string): this {
		this.hint = hint;
		return this;
	}
	setDescription(text: string): this {
		this.description = text;
		return this;
	}
	setChecked(checked: boolean | null): this {
		this.checked = !!checked;
		return this;
	}
	setPreview(fn: (el: HTMLElement) => void): this {
		this.preview = fn;
		return this;
	}
	setTitleStyle(style: Record<string, string>): this {
		this.titleStyle = style;
		return this;
	}
	setDisabled(disabled: boolean): this {
		this.disabled = disabled;
		return this;
	}
	/** Runs when chosen; gets the click or key press, to tell a ⌘-click apart. */
	onClick(fn: (e?: MouseEvent | KeyboardEvent) => void): this {
		this.action = fn;
		return this;
	}
}

type Entry = PopItem | "separator" | { heading: string };

/** Closes any open menu, for example when the view that opened it closes. */
export function closeMenus(): void {
	PopMenu.open?.hide();
}

/** Eats the click that ends a press, so a button that closed its menu does not reopen it. */
function swallowNextClick(target: HTMLElement): void {
	const eat = (e: MouseEvent) => {
		e.stopImmediatePropagation();
		e.preventDefault();
		done();
	};
	const done = () => {
		target.removeEventListener("click", eat, true);
		window.clearTimeout(timer);
	};
	target.addEventListener("click", eat, true);
	// A press that never becomes a click (dragged away) stops waiting.
	const timer = window.setTimeout(done, 600);
}

export class PopMenu {
	/** The one menu open at a time. */
	static open: PopMenu | null = null;
	private entries: Entry[] = [];
	private el: HTMLElement | null = null;
	private rows: { item: PopItem; el: HTMLElement }[] = [];
	private focus = -1;
	private onHide: (() => void) | null = null;
	/** Icons stay at the start and the tick goes at the end, for menus of choices with pictures. */
	private checkAtEnd = false;
	/** Extra classes for the menu, such as dc-pop-plain-icons. */
	private cls = "";
	private readonly cleanup: (() => void)[] = [];

	addItem(fn: (item: PopItem) => void): this {
		const item = new PopItem();
		fn(item);
		this.entries.push(item);
		return this;
	}

	addSeparator(): this {
		if (this.entries.length && this.entries[this.entries.length - 1] !== "separator") this.entries.push("separator");
		return this;
	}

	/** A small label over the items that follow. */
	addHeading(text: string): this {
		this.entries.push({ heading: text });
		return this;
	}

	/** A row of short choices side by side. Picking one returns whether the menu stays open. */
	addChoices(title: string, options: { value: string; label: string }[], value: string, pick: (value: string) => boolean): this {
		return this.addItem((i) => {
			i.setTitle(title);
			i.choices = { options, value, pick };
		});
	}

	/** Shows each item's icon at the start and the tick at the end. */
	setCheckAtEnd(on = true): this {
		this.checkAtEnd = on;
		return this;
	}

	addClass(cls: string): this {
		this.cls = `${this.cls} ${cls}`.trim();
		return this;
	}

	onClose(fn: () => void): this {
		this.onHide = fn;
		return this;
	}

	showAtMouseEvent(e: MouseEvent): void {
		this.showAtPosition({ x: e.clientX, y: e.clientY });
	}

	/** Opens with its top-left corner at a point, moved to stay on screen. */
	showAtPosition(p: { x: number; y: number }, doc: Document = activeDocument): void {
		const el = this.build(doc);
		const r = el.getBoundingClientRect();
		const vw = doc.documentElement.clientWidth;
		const vh = doc.documentElement.clientHeight;
		el.style.left = `${Math.max(4, Math.min(p.x, vw - r.width - 4))}px`;
		el.style.top = `${Math.max(4, Math.min(p.y, vh - r.height - 4))}px`;
	}

	/** Opens next to an element: below it, or above when there is no room below. */
	showAt(anchor: HTMLElement, prefer: "below" | "above" = "below", matchWidth = false, a: DOMRect = anchor.getBoundingClientRect()): void {
		const doc = anchor.doc;
		const el = this.build(doc, anchor);
		if (matchWidth) el.style.minWidth = `${a.width}px`;
		const r = el.getBoundingClientRect();
		const vh = doc.documentElement.clientHeight;
		const vw = doc.documentElement.clientWidth;
		const below = a.bottom + 4 + r.height <= vh;
		const above = a.top - 4 - r.height >= 0;
		const goAbove = prefer === "above" ? above || !below : !below && above;
		el.style.left = `${Math.max(4, Math.min(a.left, vw - r.width - 4))}px`;
		el.style.top = `${goAbove ? a.top - 4 - r.height : Math.min(a.bottom + 4, vh - r.height - 4)}px`;
	}

	hide(): void {
		if (!this.el) return;
		this.el.remove();
		this.el = null;
		for (const fn of this.cleanup.splice(0)) fn();
		if (PopMenu.open === this) PopMenu.open = null;
		this.onHide?.();
	}

	private build(doc: Document, anchor?: HTMLElement): HTMLElement {
		PopMenu.open?.hide();
		PopMenu.open = this;
		const el = doc.body.createDiv({ cls: this.cls ? `dc-pop ${this.cls}` : "dc-pop" });
		el.setAttr("role", "menu");
		this.el = el;
		this.rows = [];
		el.toggleClass("has-check-end", this.checkAtEnd);
		el.toggleClass("has-headings", this.entries.filter((e) => e !== "separator" && !(e instanceof PopItem)).length > 1);
		const hasChecks = this.entries.some((e) => e instanceof PopItem && e.checked);
		for (const entry of this.entries) {
			if (entry === "separator") {
				el.createDiv({ cls: "dc-pop-sep" });
				continue;
			}
			if (!(entry instanceof PopItem)) {
				el.createDiv({ cls: "dc-pop-heading", text: entry.heading, attr: { role: "presentation" } });
				continue;
			}
			if (entry.choices) {
				this.buildChoices(el, entry, entry.choices);
				continue;
			}
			const row = el.createDiv({ cls: "dc-pop-item" });
			row.setAttr("role", "menuitem");
			if (entry.disabled) row.addClass("is-disabled");
			// With checkmarks, the check column holds the tick, or the item's icon when it has no tick.
			if (this.checkAtEnd) {
				if (entry.icon) setIcon(row.createSpan({ cls: "dc-pop-icon" }), entry.icon);
			} else if (hasChecks) {
				const check = row.createSpan({ cls: "dc-pop-check" });
				if (entry.checked) setIcon(check, "check");
				else if (entry.icon) {
					check.addClass("dc-pop-icon");
					setIcon(check, entry.icon);
				}
			} else if (entry.icon) setIcon(row.createSpan({ cls: "dc-pop-icon" }), entry.icon);
			if (entry.preview) entry.preview(row.createSpan({ cls: "dc-pop-preview" }));
			const textEl = entry.description ? row.createSpan({ cls: "dc-pop-text" }) : row;
			const title = textEl.createSpan({ cls: "dc-pop-title", text: entry.title });
			if (entry.titleStyle) {
				title.setCssStyles(entry.titleStyle);
				row.addClass("has-title-style");
			}
			if (entry.description) {
				row.addClass("has-description");
				textEl.createSpan({ cls: "dc-pop-description", text: entry.description });
			}
			if (entry.hint) row.createSpan({ cls: "dc-pop-hint", text: entry.hint });
			if (this.checkAtEnd) {
				const tick = row.createSpan({ cls: "dc-pop-check dc-pop-check-end" });
				if (entry.checked) setIcon(tick, "check");
			}
			const index = this.rows.length;
			this.rows.push({ item: entry, el: row });
			row.addEventListener("mouseenter", () => this.setFocus(index));
			row.addEventListener("click", (e) => {
				e.stopPropagation();
				this.choose(index, e);
			});
		}
		// Close on a press outside, Escape, scrolling the page or losing the window.
		const down = (e: PointerEvent) => {
			if (el.contains(e.target as Node)) return;
			// Pressing the button that opened the menu closes it, and the click that follows must not open it again.
			if (anchor?.contains(e.target as Node)) swallowNextClick(anchor);
			this.hide();
		};
		const key = (e: KeyboardEvent) => this.key(e);
		const blur = () => this.hide();
		const wheel = (e: WheelEvent) => {
			if (!el.contains(e.target as Node)) this.hide();
		};
		doc.addEventListener("pointerdown", down, true);
		doc.addEventListener("keydown", key, true);
		doc.addEventListener("wheel", wheel, true);
		doc.defaultView?.addEventListener("blur", blur);
		doc.defaultView?.addEventListener("resize", blur);
		this.cleanup.push(
			() => doc.removeEventListener("pointerdown", down, true),
			() => doc.removeEventListener("keydown", key, true),
			() => doc.removeEventListener("wheel", wheel, true),
			() => doc.defaultView?.removeEventListener("blur", blur),
			() => doc.defaultView?.removeEventListener("resize", blur),
		);
		const checked = this.rows.findIndex((r) => r.item.checked);
		if (checked >= 0) this.setFocus(checked);
		return el;
	}

	private buildChoices(el: HTMLElement, item: PopItem, c: NonNullable<PopItem["choices"]>): void {
		const row = el.createDiv({ cls: "dc-pop-item dc-pop-choices", attr: { role: "group", "aria-label": item.title } });
		row.createSpan({ cls: "dc-pop-choices-label", text: item.title });
		const seg = row.createDiv({ cls: "dc-pop-choices-row" });
		for (const o of c.options) {
			const b = seg.createDiv({ cls: "dc-pop-choice", text: o.label, attr: { role: "menuitemradio", "aria-checked": String(o.value === c.value) } });
			b.addEventListener("click", (e) => {
				e.stopPropagation();
				this.pickChoice(row, c, o.value);
			});
		}
		const index = this.rows.length;
		this.rows.push({ item, el: row });
		row.addEventListener("mouseenter", () => this.setFocus(index));
	}

	private pickChoice(row: HTMLElement, c: NonNullable<PopItem["choices"]>, value: string): void {
		c.value = value;
		row.querySelectorAll(".dc-pop-choice").forEach((b, i) => b.setAttr("aria-checked", String(c.options[i].value === value)));
		if (!c.pick(value)) this.hide();
	}

	private choose(index: number, e?: MouseEvent | KeyboardEvent): void {
		const row = this.rows[index];
		if (!row || row.item.disabled) return;
		this.hide();
		row.item.action?.(e);
	}

	private setFocus(index: number): void {
		this.rows[this.focus]?.el.removeClass("is-focused");
		this.focus = index;
		this.rows[index]?.el.addClass("is-focused");
	}

	private key(e: KeyboardEvent): void {
		const step = (d: number) => {
			const n = this.rows.length;
			for (let k = 1; k <= n; k++) {
				const i = (((this.focus + d * k) % n) + n) % n;
				if (!this.rows[i].item.disabled) return this.setFocus(i);
			}
		};
		if (e.key === "Escape") this.hide();
		else if (e.key === "ArrowDown") step(1);
		else if (e.key === "ArrowUp") step(-1);
		else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && this.rows[this.focus]?.item.choices) {
			const { item, el } = this.rows[this.focus];
			const c = item.choices!;
			const n = c.options.length;
			const at = c.options.findIndex((o) => o.value === c.value) + (e.key === "ArrowRight" ? 1 : -1);
			this.pickChoice(el, c, c.options[(at + n) % n].value);
		} else if (e.key === "Enter" || e.key === " ") this.choose(this.focus, e);
		else return;
		e.preventDefault();
		e.stopPropagation();
	}
}

export interface DropdownOption<T extends string> {
	value: T;
	label: string;
	/** What the button says while this is chosen, when the label needs its heading to be clear. */
	short?: string;
	icon?: string;
	hint?: string;
	/** A line above this option, starting a new group. */
	sep?: boolean;
	/** A small label above this option. */
	heading?: string;
}

export interface Dropdown<T extends string> {
	el: HTMLButtonElement;
	/** Shows a value; null shows "Mixed". */
	set(value: T | null): void;
	setOptions(options: DropdownOption<T>[]): void;
}

/** Fills a dropdown's menu when a plain list of its options isn't enough. */
export type DropdownMenu<T extends string> = (
	menu: PopMenu,
	o: {
		options: DropdownOption<T>[];
		current: T | null;
		choose: (value: T) => void;
		/** Opens a further menu in the same spot. */
		next: (fill: (menu: PopMenu) => void) => void;
	},
) => void;

/** Icons that picture a choice rather than stand for it. */
const PICTURE_ICON = /^dc-(stroke|join|cap|end)-/;

/**
 * A button that shows the chosen option and opens a menu of the others.
 * Options given as a function are asked for again each time it opens.
 */
export function dropdown<T extends string>(parent: HTMLElement, options: DropdownOption<T>[] | (() => DropdownOption<T>[]), onChange: (value: T) => void, opts: { title?: string; cls?: string; iconOnly?: boolean; menu?: DropdownMenu<T> } = {}): Dropdown<T> {
	const el = parent.createEl("button", { cls: `dc-dropdown${opts.iconOnly ? " dc-dropdown-icon" : ""}${opts.cls ? ` ${opts.cls}` : ""}` });
	if (opts.title) el.setAttr("aria-label", opts.title);
	const icon = opts.iconOnly ? el.createSpan({ cls: "dc-dropdown-glyph" }) : null;
	const label = el.createSpan({ cls: "dc-dropdown-label" });
	setIcon(el.createSpan({ cls: "dc-dropdown-chevron" }), "chevron-down");
	let current: T | null = null;
	let list = typeof options === "function" ? options() : options;
	const show = () => {
		const o = list.find((x) => x.value === current);
		if (icon) {
			// The picture says it; the name is for screen readers and the tooltip.
			steadyIcon(icon, o?.icon ?? "");
			steadyText(label, o ? "" : "Mixed");
			el.setAttr("aria-label", `${opts.title ?? ""}${opts.title ? ": " : ""}${o ? o.label : "Mixed"}`);
			setTooltip(el, `${opts.title ?? ""}${opts.title ? ": " : ""}${o ? o.label : "Mixed"}`);
		} else steadyText(label, o ? (o.short ?? o.label) : "Mixed");
		label.toggleClass("is-mixed", !o);
	};
	el.addEventListener("click", (e) => {
		e.preventDefault();
		if (typeof options === "function") list = options();
		const choose = (value: T) => {
			current = value;
			show();
			onChange(value);
		};
		if (opts.menu) {
			// Choosing can redraw the panel this button is in while its menu stays open, so where it was is kept.
			const at = el.getBoundingClientRect();
			const open = (fill: (menu: PopMenu) => void) => {
				const m = new PopMenu();
				fill(m);
				el.addClass("is-open");
				m.onClose(() => el.removeClass("is-open"));
				m.showAt(el, "below", true, at);
			};
			const build = opts.menu;
			open((m) => build(m, { options: list, current, choose, next: open }));
			return;
		}
		const menu = new PopMenu();
		const icons = list.filter((o) => o.icon);
		if (icons.length) menu.setCheckAtEnd();
		// Pictures of the choices (how a stroke joins or ends) are drawn large; plain symbols keep the usual size.
		if (icons.length && !icons.every((o) => PICTURE_ICON.test(o.icon ?? ""))) menu.addClass("dc-pop-plain-icons");
		for (const o of list) {
			if (o.sep) menu.addSeparator();
			if (o.heading) menu.addHeading(o.heading);
			menu.addItem((i) => {
				i.setTitle(o.label).setChecked(o.value === current).onClick(() => choose(o.value));
				if (o.icon) i.setIcon(o.icon);
				if (o.hint) i.setHint(o.hint);
			});
		}
		el.addClass("is-open");
		menu.onClose(() => el.removeClass("is-open"));
		menu.showAt(el, "below", !opts.iconOnly);
	});
	show();
	return {
		el,
		set(value) {
			current = value;
			show();
		},
		setOptions(next) {
			list = next;
			show();
		},
	};
}
