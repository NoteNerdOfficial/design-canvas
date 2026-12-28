import type { Floater } from "./floater";
import { setIcon, setTooltip } from "obsidian";
import { Editor } from "../engine/editor";
import { ColorPickerOptions, openColorPicker } from "./color-picker";
import { glide } from "./glide";

/** Evaluates simple arithmetic such as "120/2+8"; null when it is not a number. */
export function evalNumber(input: string): number | null {
	const s = input.replace(/\s+/g, "").replace(/,/g, ".");
	if (!s) return null;
	let i = 0;
	const peek = () => s[i];
	const expr = (): number => {
		let v = term();
		while (peek() === "+" || peek() === "-") v = s[i++] === "+" ? v + term() : v - term();
		return v;
	};
	const term = (): number => {
		let v = factor();
		while (peek() === "*" || peek() === "/") v = s[i++] === "*" ? v * factor() : v / factor();
		return v;
	};
	const factor = (): number => {
		if (peek() === "-") {
			i++;
			return -factor();
		}
		if (peek() === "(") {
			i++;
			const v = expr();
			if (peek() !== ")") throw new Error("paren");
			i++;
			return v;
		}
		const m = /^\d*\.?\d+(?:e[+-]?\d+)?/i.exec(s.slice(i));
		if (!m) throw new Error("number");
		i += m[0].length;
		return Number(m[0]);
	};
	try {
		const v = expr();
		return i === s.length && Number.isFinite(v) ? v : null;
	} catch {
		return null;
	}
}

export function formatNumber(v: number, precision = 2): string {
	const f = Math.pow(10, precision);
	return String(Math.round(v * f) / f);
}

export interface NumberFieldOptions {
	/** Short text label such as "X", or an icon name prefixed with "icon:". */
	label: string;
	tooltip?: string;
	get: () => number | null;
	set: (value: number) => void;
	step?: number;
	min?: number;
	max?: number;
	suffix?: string;
	precision?: number;
	/** What an empty field says; "Mixed" when left out. */
	empty?: () => string;
	/** Display multiplier, for example 100 to show 0..1 as a percentage. */
	scale?: number;
}

export interface Field {
	el: HTMLElement;
	update(): void;
}

/**
 * A compact number input. Drag its label left or right to scrub the value;
 * arrow keys step it; it accepts arithmetic like "200/3".
 */
export function numberField(parent: HTMLElement, editor: Editor, o: NumberFieldOptions): Field {
	const scale = o.scale ?? 1;
	const step = o.step ?? 1;
	const el = parent.createDiv({ cls: "dc-num" });
	const label = el.createSpan({ cls: "dc-num-label" });
	label.toggleClass("is-word", !!o.label && !o.label.startsWith("icon:"));
	if (o.label.startsWith("icon:")) setIcon(label, o.label.slice(5));
	else label.setText(o.label);
	if (o.tooltip) setTooltip(label, o.tooltip);
	const input = el.createEl("input", { type: "text", cls: "dc-num-input" });
	input.spellcheck = false;
	if (o.suffix) el.createSpan({ cls: "dc-num-suffix", text: o.suffix });

	const clamp = (v: number) => Math.max(o.min ?? -Infinity, Math.min(o.max ?? Infinity, v));
	const update = () => {
		if (document.activeElement === input) return;
		const v = o.get();
		input.value = v === null ? "" : formatNumber(v * scale, o.precision ?? 2);
		const hint = v === null ? (o.empty?.() ?? "Mixed") : "";
		if (input.placeholder !== hint) input.placeholder = hint;
	};
	const commit = () => {
		const v = evalNumber(input.value);
		if (v !== null) o.set(clamp(v / scale));
		input.blur();
		update();
	};
	input.addEventListener("keydown", (e) => {
		e.stopPropagation();
		if (e.key === "Enter") commit();
		else if (e.key === "Escape") {
			input.blur();
			update();
		} else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
			e.preventDefault();
			const cur = evalNumber(input.value) ?? (o.get() ?? 0) * scale;
			const next = cur + (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
			o.set(clamp(next / scale));
			input.value = formatNumber(clamp(next / scale) * scale, o.precision ?? 2);
		}
	});
	input.addEventListener("focus", () => input.select());
	input.addEventListener("blur", () => {
		if (input.value !== "" && evalNumber(input.value) !== null) {
			const v = clamp((evalNumber(input.value) as number) / scale);
			if (v !== o.get()) o.set(v);
		}
		update();
	});

	// Scrubbing on the label.
	label.addEventListener("pointerdown", (e) => {
		if (e.button !== 0) return;
		e.preventDefault();
		label.setPointerCapture(e.pointerId);
		const startX = e.clientX;
		const start = (o.get() ?? 0) * scale;
		let moved = false;
		const move = (ev: PointerEvent) => {
			const dx = ev.clientX - startX;
			if (!moved && Math.abs(dx) < 2) return;
			if (!moved) {
				moved = true;
				editor.begin("Edit");
				document.body.addClass("dc-scrubbing");
				el.addClass("is-scrubbing");
			}
			const v = start + Math.round(dx / 2) * step * (ev.shiftKey ? 10 : 1);
			o.set(clamp(v / scale));
			input.value = formatNumber(clamp(v / scale) * scale, o.precision ?? 2);
		};
		let ended = false;
		// Ends the scrub once, whether the button comes up or the pointer is lost (a window switch, a cancelled touch).
		const up = (ev: PointerEvent) => {
			if (ended) return;
			ended = true;
			if (label.hasPointerCapture(ev.pointerId)) label.releasePointerCapture(ev.pointerId);
			label.removeEventListener("pointermove", move);
			label.removeEventListener("pointerup", up);
			label.removeEventListener("pointercancel", up);
			label.removeEventListener("lostpointercapture", up);
			document.body.removeClass("dc-scrubbing");
			el.removeClass("is-scrubbing");
			if (moved) editor.commit();
			else if (ev.type === "pointerup") input.focus();
		};
		label.addEventListener("pointermove", move);
		label.addEventListener("pointerup", up);
		label.addEventListener("pointercancel", up);
		label.addEventListener("lostpointercapture", up);
	});

	update();
	return { el, update };
}

/** Normalises user colour input such as "f00" or "#FF0000" to #rrggbb. */
export function parseHex(input: string): string | null {
	let h = input.trim().replace(/^#/, "").toLowerCase();
	if (/^[0-9a-f]{3}$/.test(h)) h = h.split("").map((c) => c + c).join("");
	if (/^[0-9a-f]{1,2}$/.test(h)) h = h.padStart(2, h).repeat(3).slice(0, 6);
	return /^[0-9a-f]{6}$/.test(h) ? `#${h}` : null;
}

export interface ColorFieldOptions {
	get: () => string | null;
	/** live is true while dragging in the picker; the final call has live false. */
	set: (hex: string, live: boolean) => void;
	/** The colour's opacity, shown as a slider in the picker. */
	alpha?: ColorPickerOptions["alpha"];
	/** Opens something else from the swatch instead of the colour picker, such as the paint editor. */
	open?: (swatch: HTMLElement) => void;
	/** Accessible name of the swatch. */
	label?: string;
	/** The colour picker was opened. */
	opened?: (picker: Floater) => void;
}

/** Colours every picker offers as swatches; set by the panel for the open design. */
export const colorFieldDefaults: { swatches: (() => string[]) | undefined } = { swatches: undefined };

/** A swatch that opens the colour picker, plus a hex input. */
export function colorField(parent: HTMLElement, o: ColorFieldOptions): Field {
	const el = parent.createDiv({ cls: "dc-color" });
	const swatch = el.createEl("button", { cls: "dc-swatch", attr: { "aria-label": o.label ?? "Choose a colour", "aria-haspopup": "dialog" } });
	const hex = el.createEl("input", { type: "text", cls: "dc-hex" });
	hex.spellcheck = false;
	let picker: ReturnType<typeof openColorPicker> | null = null;
	const update = () => {
		const c = o.get();
		swatch.setCssProps({ "--dc-swatch": c ?? "transparent" });
		swatch.toggleClass("is-mixed", c === null);
		if (document.activeElement !== hex) {
			hex.value = c ? c.replace("#", "").toUpperCase() : "";
			hex.placeholder = c === null ? "Mixed" : "";
		}
		if (picker?.floater.isOpen) picker.update();
	};
	swatch.addEventListener("click", (e) => {
		e.stopPropagation();
		if (o.open) return o.open(swatch);
		if (picker?.floater.isOpen) {
			picker.floater.close();
			picker = null;
			return;
		}
		swatch.addClass("is-open");
		picker = openColorPicker(swatch, {
			get: o.get,
			set: (h, live) => {
				o.set(h, live);
				update();
			},
			alpha: o.alpha,
			swatches: colorFieldDefaults.swatches,
		});
		picker.floater.onClosed(() => swatch.removeClass("is-open"));
		o.opened?.(picker.floater);
	});
	const commit = () => {
		const c = parseHex(hex.value);
		if (c) o.set(c, false);
		hex.blur();
		update();
	};
	hex.addEventListener("keydown", (e) => {
		e.stopPropagation();
		if (e.key === "Enter") commit();
		if (e.key === "Escape") {
			hex.blur();
			update();
		}
	});
	hex.addEventListener("focus", () => hex.select());
	hex.addEventListener("blur", () => {
		const c = parseHex(hex.value);
		if (c && c !== o.get()) o.set(c, false);
		update();
	});
	update();
	return { el, update };
}

export function iconButton(parent: HTMLElement, icon: string, tooltip: string, onClick: (e: MouseEvent) => void, cls = ""): HTMLElement {
	const b = parent.createEl("button", { cls: `dc-icon-btn clickable-icon ${cls}`.trim() });
	setIcon(b, icon);
	setTooltip(b, tooltip);
	b.setAttr("aria-label", tooltip);
	b.addEventListener("click", (e) => {
		e.stopPropagation();
		onClick(e);
	});
	return b;
}

/** Whether an info icon's words are up: Escape is then theirs. */
export const infoOpen = (): boolean => !!activeDocument.querySelector(".dc-info-bubble");

/**
 * An info icon that explains the field beside it: at once on hover, focus, a
 * click or a tap. A click keeps the words up until the next press elsewhere.
 * It has its own bubble, as the app's tooltips wait and only answer to hover.
 */
export function infoButton(parent: HTMLElement, name: string): (words: string) => void {
	const b = parent.createEl("button", { cls: "dc-info" });
	setIcon(b, "info");
	// An aria-label would bring up the app's tooltip as well.
	b.createSpan({ cls: "dc-info-name", text: `About ${name}` });
	let words = "";
	let bubble: HTMLElement | null = null;
	let kept = false;
	const hide = () => {
		bubble?.remove();
		bubble = null;
		kept = false;
		b.doc.removeEventListener("pointerdown", away, true);
		b.doc.removeEventListener("wheel", hide, true);
		b.win.removeEventListener("keydown", key, true);
	};
	const away = (e: PointerEvent) => !b.contains(e.target as Node) && hide();
	const key = (e: KeyboardEvent) => {
		if (e.key !== "Escape") return;
		e.stopPropagation();
		hide();
	};
	const show = () => {
		if (bubble) return;
		bubble = b.doc.body.createDiv({ cls: "dc-info-bubble", text: words, attr: { role: "status" } });
		const at = b.getBoundingClientRect();
		const size = bubble.getBoundingClientRect();
		const { clientWidth, clientHeight } = b.doc.documentElement;
		const below = at.bottom + 6 + size.height <= clientHeight;
		bubble.style.left = `${Math.max(8, Math.min(at.left + at.width / 2 - size.width / 2, clientWidth - size.width - 8))}px`;
		bubble.style.top = `${below ? at.bottom + 6 : at.top - 6 - size.height}px`;
		b.doc.addEventListener("pointerdown", away, true);
		b.doc.addEventListener("wheel", hide, true);
		// On the window, so Escape closes this before the canvas sees it.
		b.win.addEventListener("keydown", key, true);
		// The panel can be rebuilt while the words are up.
		const watch = () => {
			if (!bubble) return;
			if (b.isConnected) b.win.requestAnimationFrame(watch);
			else hide();
		};
		b.win.requestAnimationFrame(watch);
	};
	b.addEventListener("pointerenter", (e) => e.pointerType !== "touch" && show());
	b.addEventListener("pointerleave", (e) => e.pointerType !== "touch" && !kept && hide());
	b.addEventListener("focus", () => b.matches(":focus-visible") && show());
	b.addEventListener("blur", hide);
	b.addEventListener("click", (e) => {
		e.stopPropagation();
		if (kept) return hide();
		show();
		kept = true;
	});
	return (next) => {
		words = next;
		if (bubble && bubble.textContent !== next) bubble.setText(next);
	};
}

/** A row of mutually exclusive icon buttons. */
export function segmented<T extends string>(
	parent: HTMLElement,
	options: { value: T; icon: string; tooltip: string }[],
	get: () => T | null,
	set: (v: T) => void,
): Field {
	const el = parent.createDiv({ cls: "dc-segmented" });
	const buttons = options.map((opt) => {
		const b = iconButton(el, opt.icon, opt.tooltip, () => {
			set(opt.value);
			update();
		});
		return { b, opt };
	});
	const slide = glide(el, options.map((o) => o.tooltip).join("|"));
	const update = () => {
		const v = get();
		for (const { b, opt } of buttons) b.toggleClass("is-active", opt.value === v);
		slide();
	};
	update();
	return { el, update };
}
