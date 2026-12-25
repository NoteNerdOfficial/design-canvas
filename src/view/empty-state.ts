import { setIcon } from "obsidian";

/** Small line drawings, 72 by 44, in the panel's own text colour. "soft" parts are filled in faintly. */
const ART = {
	component: [
		["rect", { x: 4, y: 9, width: 28, height: 26, rx: 4, class: "soft" }],
		["path", { d: "M10 17h16M10 23h10" }],
		["path", { d: "M37 22h5m-2-2 2 2-2 2" }],
		["rect", { x: 48, y: 5, width: 20, height: 15, rx: 3 }],
		["rect", { x: 48, y: 24, width: 20, height: 15, rx: 3 }],
	],
	style: [
		["rect", { x: 10, y: 5, width: 52, height: 34, rx: 5, class: "soft" }],
		["path", { d: "M18 30l6-16 6 16M20 25h8" }],
		["path", { d: "M37 18h17M37 24h12M37 30h15" }],
	],
	token: [
		["circle", { cx: 18, cy: 16, r: 9, class: "soft" }],
		["circle", { cx: 36, cy: 16, r: 9 }],
		["circle", { cx: 54, cy: 16, r: 9, class: "soft" }],
		["path", { d: "M9 35h18M31 35h10M45 35h18" }],
	],
	link: [
		["rect", { x: 5, y: 4, width: 22, height: 36, rx: 4, class: "soft" }],
		["rect", { x: 45, y: 4, width: 22, height: 36, rx: 4 }],
		["rect", { x: 10, y: 28, width: 12, height: 6, rx: 2 }],
		["path", { d: "M22 31c12 0 8-13 20-13m-3-3 3 3-3 3" }],
	],
	frame: [
		["rect", { x: 14, y: 6, width: 38, height: 27, rx: 3, class: "soft", "stroke-dasharray": "3 3" }],
		["path", { d: "M50 28l4 12 3-5 5-3z", class: "solid" }],
	],
	comment: [
		["rect", { x: 6, y: 9, width: 38, height: 30, rx: 4, class: "soft" }],
		["path", { d: "M13 18h14M13 25h20" }],
		["path", { d: "M38 5h22a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5H43l-5 4z", class: "solid" }],
		["path", { d: "M45 14h13" }],
	],
	note: [
		["path", { d: "M19 4h25l9 9v23a4 4 0 0 1-4 4H19a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4z", class: "soft" }],
		["path", { d: "M44 4v9h9M22 13h13" }],
		["rect", { x: 22, y: 20, width: 24, height: 13, rx: 2 }],
	],
} satisfies Record<string, [keyof SVGElementTagNameMap, Record<string, string | number>][]>;

export interface EmptyState {
	/** One of the drawings, or something that draws itself. */
	art?: keyof typeof ART | ((parent: HTMLElement) => void);
	title?: string;
	/** One short line. */
	text?: string;
	action?: { icon: string; label: string; run: () => void };
}

/** What a list or section shows before there is anything in it: a drawing, a short line and what to do next. */
export function emptyState(parent: HTMLElement, o: EmptyState): HTMLElement {
	const box = parent.createDiv({ cls: "dc-empty" });
	if (typeof o.art === "function") o.art(box);
	else if (o.art) {
		const svg = box.createSvg("svg", { cls: "dc-empty-art", attr: { viewBox: "0 0 72 44", "aria-hidden": "true" } });
		for (const [tag, attr] of ART[o.art]) svg.createSvg(tag, { attr });
	}
	if (o.title) box.createDiv({ cls: "dc-empty-title", text: o.title });
	if (o.text) box.createDiv({ cls: "dc-empty-text", text: o.text });
	const a = o.action;
	if (a) {
		const b = box.createEl("button", { cls: "dc-btn dc-empty-action" });
		setIcon(b.createSpan({ cls: "dc-btn-icon" }), a.icon);
		b.createSpan({ text: a.label });
		b.addEventListener("click", () => a.run());
	}
	return box;
}
