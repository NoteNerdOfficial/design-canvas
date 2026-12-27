import { Notice, setIcon, setTooltip } from "obsidian";
import { Hsv, hexToHsv, hsvToHex } from "../engine/color";
import { parseHex } from "./fields";
import { Floater } from "./floater";

export interface ColorPickerOptions {
	/** The colour shown; null when the selection mixes colours. */
	get: () => string | null;
	/** live is true while dragging; the last call of a drag has live false. */
	set: (hex: string, live: boolean) => void;
	/** The colour's opacity, 0–1, when it has one: shows the opacity slider. */
	alpha?: { get: () => number | null; set: (a: number, live: boolean) => void };
	/** Colours to offer as swatches, such as those the design already uses. */
	swatches?: () => string[];
}

interface EyeDropperApi {
	open(): Promise<{ sRGBHex: string }>;
}

const dropper = () => (window as unknown as { EyeDropper?: new () => EyeDropperApi }).EyeDropper;

/** Whether this device can pick a colour from the screen. */
export const canPickFromScreen = (): boolean => !!dropper();

/** Lets you click a colour anywhere on the screen; null when you press Escape instead. */
export async function pickFromScreen(): Promise<string | null> {
	const Dropper = dropper();
	if (!Dropper) return null;
	try {
		return parseHex((await new Dropper().open()).sRGBHex);
	} catch (e) {
		// Escape is a choice; anything else would look like a key or button that does nothing.
		if (!(e instanceof Error) || e.name !== "AbortError") new Notice("The colour picker couldn't open. Click the canvas and try again.");
		return null;
	}
}

/** Drags a thumb over a track and reports where it is, 0–1 on each axis. */
function track(el: HTMLElement, onMove: (x: number, y: number, live: boolean) => void, inset = 0): void {
	el.addEventListener("pointerdown", (e) => {
		if (e.button !== 0) return;
		e.preventDefault();
		el.focus();
		const at = (ev: PointerEvent, live: boolean) => {
			const r = el.getBoundingClientRect();
			// A slider's thumb stops half its width from each end, so the ends map to 0 and 1.
			onMove(Math.max(0, Math.min(1, (ev.clientX - r.left - inset) / Math.max(1, r.width - inset * 2))), Math.max(0, Math.min(1, (ev.clientY - r.top) / Math.max(1, r.height))), live);
		};
		el.setPointerCapture(e.pointerId);
		at(e, true);
		const move = (ev: PointerEvent) => at(ev, true);
		const up = (ev: PointerEvent) => {
			el.removeEventListener("pointermove", move);
			el.removeEventListener("pointerup", up);
			el.removeEventListener("pointercancel", up);
			at(ev, false);
		};
		el.addEventListener("pointermove", move);
		el.addEventListener("pointerup", up);
		el.addEventListener("pointercancel", up);
	});
}

/** Arrow keys on a track: 1% a press, 10% with Shift. */
function arrows(el: HTMLElement, get: () => [number, number], set: (x: number, y: number) => void, axes: "xy" | "x"): void {
	el.addEventListener("keydown", (e) => {
		const step = e.shiftKey ? 0.1 : 0.01;
		let [x, y] = get();
		if (e.key === "ArrowLeft") x -= step;
		else if (e.key === "ArrowRight") x += step;
		else if (axes === "xy" && e.key === "ArrowUp") y -= step;
		else if (axes === "xy" && e.key === "ArrowDown") y += step;
		else return;
		e.preventDefault();
		e.stopPropagation();
		set(Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y)));
	});
}

/** A colour picker drawn by the plugin: saturation and brightness, hue, opacity, hex, eyedropper and swatches. */
export function colorPicker(parent: HTMLElement, o: ColorPickerOptions): { el: HTMLElement; update: () => void } {
	const el = parent.createDiv({ cls: "dc-cp" });
	let hsv: Hsv = hexToHsv(o.get() ?? "#000000");
	let alpha = o.alpha?.get() ?? 1;

	const area = el.createDiv({ cls: "dc-cp-area", attr: { tabindex: "0", role: "slider", "aria-label": "Saturation and brightness" } });
	const areaThumb = area.createDiv({ cls: "dc-cp-thumb" });
	const sliders = el.createDiv({ cls: "dc-cp-sliders" });
	const hue = sliders.createDiv({ cls: "dc-cp-hue", attr: { tabindex: "0", role: "slider", "aria-label": "Hue", "aria-valuemin": "0", "aria-valuemax": "360" } });
	const hueThumb = hue.createDiv({ cls: "dc-cp-thumb" });
	let alphaEl: HTMLElement | null = null;
	let alphaThumb: HTMLElement | null = null;
	if (o.alpha) {
		alphaEl = sliders.createDiv({ cls: "dc-cp-alpha", attr: { tabindex: "0", role: "slider", "aria-label": "Opacity", "aria-valuemin": "0", "aria-valuemax": "100" } });
		alphaThumb = alphaEl.createDiv({ cls: "dc-cp-thumb" });
	}

	const row = el.createDiv({ cls: "dc-cp-row" });
	if (canPickFromScreen()) {
		const pick = row.createEl("button", { cls: "dc-cp-dropper clickable-icon", attr: { "aria-label": "Pick a colour from the screen" } });
		setIcon(pick, "pipette");
		setTooltip(pick, "Pick a colour from the screen");
		pick.addEventListener("click", () => {
			void pickFromScreen().then((hex) => hex && commit(hexToHsv(hex), false));
		});
	}
	const hexWrap = row.createDiv({ cls: "dc-cp-hex" });
	hexWrap.createSpan({ cls: "dc-cp-hash", text: "#" });
	const hexInput = hexWrap.createEl("input", { type: "text", attr: { spellcheck: "false", "aria-label": "Hex colour", maxlength: "7" } });
	let alphaInput: HTMLInputElement | null = null;
	if (o.alpha) {
		const wrap = row.createDiv({ cls: "dc-cp-pct" });
		alphaInput = wrap.createEl("input", { type: "text", attr: { inputmode: "numeric", "aria-label": "Opacity" } });
		wrap.createSpan({ text: "%" });
	}

	const swatchRow = o.swatches ? el.createDiv({ cls: "dc-cp-swatches" }) : null;

	const paint = () => {
		const hex = hsvToHex(hsv);
		el.setCssProps({ "--dc-cp-hue": hsvToHex({ h: hsv.h, s: 1, v: 1 }), "--dc-cp-color": hex });
		areaThumb.setCssProps({ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` });
		area.setAttr("aria-valuetext", `Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`);
		hueThumb.setCssProps({ "--dc-t": String(hsv.h / 360) });
		hue.setAttr("aria-valuenow", String(Math.round(hsv.h)));
		alphaThumb?.setCssProps({ "--dc-t": String(alpha) });
		alphaEl?.setAttr("aria-valuenow", String(Math.round(alpha * 100)));
		if (hexInput.doc.activeElement !== hexInput) hexInput.value = hex.slice(1).toUpperCase();
		if (alphaInput && alphaInput.doc.activeElement !== alphaInput) alphaInput.value = String(Math.round(alpha * 100));
	};
	const commit = (next: Hsv, live: boolean) => {
		hsv = next;
		paint();
		o.set(hsvToHex(hsv), live);
	};
	const commitAlpha = (a: number, live: boolean) => {
		alpha = Math.max(0, Math.min(1, a));
		paint();
		o.alpha?.set(Math.round(alpha * 100) / 100, live);
	};

	track(area, (x, y, live) => commit({ h: hsv.h, s: x, v: 1 - y }, live));
	arrows(area, () => [hsv.s, 1 - hsv.v], (x, y) => commit({ h: hsv.h, s: x, v: 1 - y }, false), "xy");
	track(hue, (x, _y, live) => commit({ ...hsv, h: Math.min(359.9, x * 360) }, live), 6);
	arrows(hue, () => [hsv.h / 360, 0], (x) => commit({ ...hsv, h: Math.min(359.9, x * 360) }, false), "x");
	if (alphaEl) {
		track(alphaEl, (x, _y, live) => commitAlpha(x, live), 6);
		arrows(alphaEl, () => [alpha, 0], (x) => commitAlpha(x, false), "x");
	}

	const enter = (input: HTMLInputElement) =>
		input.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Enter") input.blur();
		});
	enter(hexInput);
	hexInput.addEventListener("focus", () => hexInput.select());
	hexInput.addEventListener("change", () => {
		const hex = parseHex(hexInput.value);
		if (hex) commit(hexToHsv(hex), false);
		else paint();
	});
	if (alphaInput) {
		const input = alphaInput;
		enter(input);
		input.addEventListener("focus", () => input.select());
		input.addEventListener("change", () => {
			const n = Number(input.value.replace("%", ""));
			if (Number.isFinite(n)) commitAlpha(n / 100, false);
			else paint();
		});
	}

	const drawSwatches = () => {
		if (!swatchRow || !o.swatches) return;
		const colors = o.swatches();
		swatchRow.empty();
		swatchRow.toggle(colors.length > 0);
		if (!colors.length) return;
		swatchRow.createDiv({ cls: "dc-cp-swatches-label", text: "In this design" });
		const grid = swatchRow.createDiv({ cls: "dc-cp-swatch-grid" });
		for (const c of colors) {
			const b = grid.createEl("button", { cls: "dc-cp-swatch", attr: { "aria-label": c.toUpperCase() } });
			b.setCssProps({ "--dc-swatch": c });
			setTooltip(b, c.toUpperCase());
			b.addEventListener("click", () => commit(hexToHsv(c), false));
		}
	};

	const update = () => {
		const hex = o.get();
		// Keep the hue while the colour is grey or black, where it can't be read back.
		if (hex && hex.toLowerCase() !== hsvToHex(hsv)) {
			const next = hexToHsv(hex);
			hsv = next.s === 0 || next.v === 0 ? { ...next, h: hsv.h } : next;
		}
		if (o.alpha) alpha = o.alpha.get() ?? alpha;
		paint();
	};
	update();
	drawSwatches();
	return { el, update };
}

/** Opens a colour picker on its own, next to a swatch. */
export function openColorPicker(anchor: HTMLElement, o: ColorPickerOptions & { label?: string }): { floater: Floater; update: () => void } {
	let update = () => {};
	const floater = new Floater(
		anchor,
		(el) => {
			el.addClass("dc-cp-floater");
			update = colorPicker(el, o).update;
		},
		{ label: o.label ?? "Colour", cls: "dc-cp-pop" },
	);
	return { floater, update: () => update() };
}
