import { axesCss, featureCss } from "./text-options";
import { measureBetween } from "./snap";
import { toCode } from "./code";
import type { Doc } from "./document";
import type { Rect } from "./geometry";
import { gradientCss } from "./paint";
import { weightText } from "./stroke";
import { topFrameOf } from "./prototype";
import { sharedStyles } from "./styles";
import { findVariable } from "./variables";

/** One fact about a layer: what it is, the value to show, and what to copy. */
export interface InspectRow {
	label: string;
	value: string;
	/** A colour to show as a swatch. */
	swatch?: string;
	/** A token or style the value comes from. */
	source?: string;
}

export interface InspectGroup {
	title: string;
	rows: InspectRow[];
}

const n2 = (v: number) => `${Math.round(v * 100) / 100}`;
const px = (v: number) => `${n2(v)}px`;

function hex(color: string, opacity: number): string {
	const c = color.toUpperCase();
	return opacity >= 1 ? c : `${c} ${Math.round(opacity * 100)}%`;
}

/** Everything a developer needs about one layer, grouped the way they look for it. */
export function inspect(doc: Doc, id: string): InspectGroup[] {
	const n = doc.must(id);
	const groups: InspectGroup[] = [];
	const token = (path: string) => {
		const v = n.bindings?.[path];
		return v ? findVariable(doc, v)?.variable.name : undefined;
	};

	// Where it sits, relative to its frame.
	const box = doc.worldBounds(id);
	const top = topFrameOf(doc, id);
	const origin = top && top !== id ? doc.worldBounds(top) : null;
	const layout: InspectRow[] = [
		{ label: "Width", value: px(n.width) },
		{ label: "Height", value: px(n.height) },
		{ label: origin ? "X in frame" : "X", value: px(box.x - (origin?.x ?? 0)) },
		{ label: origin ? "Y in frame" : "Y", value: px(box.y - (origin?.y ?? 0)) },
	];
	if (n.rotation) layout.push({ label: "Rotation", value: `${n2(n.rotation)}°` });
	if (n.cornerRadii) layout.push({ label: "Radius", value: n.cornerRadii.map(px).join(" ") });
	else if (n.cornerRadius) layout.push({ label: "Radius", value: px(n.cornerRadius), source: token("cornerRadius") });
	if (n.opacity !== 1) layout.push({ label: "Opacity", value: `${Math.round(n.opacity * 100)}%` });
	groups.push({ title: "Box", rows: layout });

	if (n.layout) {
		const l = n.layout;
		const p = l.padding;
		const rows: InspectRow[] = [
			{ label: "Direction", value: l.direction === "grid" ? `grid, ${l.columns ?? 2} columns` : l.direction },
			{ label: "Gap", value: px(l.gap), source: token("layout.gap") },
			{ label: "Padding", value: p.top === p.bottom && p.left === p.right ? (p.top === p.left ? px(p.top) : `${px(p.top)} ${px(p.left)}`) : [p.top, p.right, p.bottom, p.left].map(px).join(" ") },
			{ label: "Align", value: `${l.justify}, ${l.align}` },
		];
		groups.push({ title: "Auto layout", rows });
	}

	if (n.type === "text" && n.textStyle) {
		const t = n.textStyle;
		const style = n.textStyleId ? sharedStyles(doc).find((s) => s.id === n.textStyleId)?.name : undefined;
		const rows: InspectRow[] = [];
		if (style) rows.push({ label: "Style", value: style });
		rows.push(
			{ label: "Font", value: t.fontFamily },
			{ label: "Weight", value: String(t.fontWeight) },
			{ label: "Size", value: px(t.fontSize) },
			{ label: "Line height", value: t.lineHeight === null ? "auto" : px(t.lineHeight) },
		);
		if (t.letterSpacing) rows.push({ label: "Letter spacing", value: px(t.letterSpacing) });
		if (t.align !== "left") rows.push({ label: "Align", value: t.align });
		if (t.italic) rows.push({ label: "Slope", value: "italic" });
		if (t.case) rows.push({ label: "Case", value: t.case });
		if (t.decoration) rows.push({ label: "Decoration", value: t.decoration });
		if (t.list) rows.push({ label: "List", value: t.list === "number" ? "numbered" : "bulleted" });
		if (t.paragraphSpacing) rows.push({ label: "Paragraph gap", value: px(t.paragraphSpacing) });
		if (t.paragraphIndent) rows.push({ label: "First line in", value: px(t.paragraphIndent) });
		if (t.maxLines !== undefined) rows.push({ label: "Cut off", value: t.maxLines ? `after ${t.maxLines} lines` : "at the box" });
		if (t.features) rows.push({ label: "Features", value: featureCss(t) });
		if (t.axes) rows.push({ label: "Axes", value: axesCss(t) });
		rows.push({ label: "Text", value: n.text ?? "" });
		groups.push({ title: "Text", rows });
	}

	const colours: InspectRow[] = [];
	n.fills.forEach((f, i) => {
		if (!f.visible) return;
		if (f.type === "solid") colours.push({ label: n.type === "text" ? "Text colour" : "Fill", value: hex(f.color, f.opacity), swatch: f.color, source: token(`fills.${i}.color`) });
		else if (f.type === "gradient") colours.push({ label: "Fill", value: gradientCss(f, n) });
		else if (f.type === "image") colours.push({ label: "Image", value: f.path });
		else colours.push({ label: "Fill", value: `shader ${f.shader}` });
	});
	n.strokes.forEach((s, i) => {
		if (s.visible) colours.push({ label: "Stroke", value: `${weightText(n, s)} ${hex(s.color, s.opacity)}`, swatch: s.color, source: token(`strokes.${i}.color`) });
	});
	if (colours.length) groups.push({ title: "Colours", rows: colours });

	const effects: InspectRow[] = [];
	for (const e of n.effects) {
		if (!e.visible) continue;
		if (e.type === "drop-shadow" || e.type === "inner-shadow") effects.push({ label: e.type === "drop-shadow" ? "Shadow" : "Inner shadow", value: `${px(e.x)} ${px(e.y)} ${px(e.blur)}${e.spread ? ` ${px(e.spread)}` : ""} ${hex(e.color, e.opacity)}`, swatch: e.color });
		else if (e.type === "layer-blur") effects.push({ label: "Blur", value: px(e.radius) });
		else if (e.type === "background-blur") effects.push({ label: "Backdrop blur", value: px(e.radius) });
		else effects.push({ label: "Effect", value: `shader ${e.shader}` });
	}
	if (effects.length) {
		const style = n.effectStyleId ? sharedStyles(doc).find((s) => s.id === n.effectStyleId)?.name : undefined;
		groups.push({ title: "Effects", rows: style ? [{ label: "Style", value: style }, ...effects] : effects });
	}

	if (n.instanceOf) groups.push({ title: "Component", rows: [{ label: "Instance of", value: doc.get(n.instanceOf)?.name ?? "missing component" }] });
	return groups;
}

/** The space between two layers: across, down, or from each edge when one holds the other. */
export function spacing(doc: Doc, a: string, b: string): InspectRow[] {
	const ra = doc.worldBounds(a);
	const rb = doc.worldBounds(b);
	const holds = (o: Rect, i: Rect) => o.x <= i.x && o.y <= i.y && o.x + o.width >= i.x + i.width && o.y + o.height >= i.y + i.height;
	const outer = holds(ra, rb) ? ra : holds(rb, ra) ? rb : null;
	return measureBetween(ra, rb).map((g) => {
		const across = g.axis === "x";
		const atStart = outer && g.from === (across ? outer.x : outer.y);
		const label = !outer ? (across ? "Across" : "Down") : across ? (atStart ? "Left" : "Right") : atStart ? "Top" : "Bottom";
		return { label, value: px(Math.abs(g.to - g.from)) };
	});
}

/** Several layers' own CSS, each under its name when there is more than one. */
export function cssOf(doc: Doc, ids: string[]): string {
	const rules = ids.map((id) => ({ name: doc.must(id).name, css: ownCss(doc, id) })).filter((r) => r.css);
	if (rules.length < 2) return rules[0]?.css ?? "";
	return rules.map((r) => `/* ${r.name.replace(/\*\//g, "* /")} */\n${r.css}`).join("\n\n");
}

/** The layer's own CSS rule, as code export writes it, without its children's. */
export function ownCss(doc: Doc, id: string): string {
	const css = toCode(doc, id, { format: "html" }).css;
	const rule = css.split(/\n(?=[^\s}])/).find((block) => /^\.[\w-]+\s*\{/.test(block.trim()));
	if (!rule) return "";
	const body = rule.slice(rule.indexOf("{") + 1, rule.lastIndexOf("}"));
	return body
		.split("\n")
		.map((l) => l.trim())
		.filter(Boolean)
		.join("\n");
}
