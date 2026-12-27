import { DNode, Stroke } from "./types";

/**
 * Scaling, as opposed to resizing: everything about a layer grows or
 * shrinks with it. Stroke widths, corner radii, shadows and blurs, font
 * size, line height and letter spacing, and auto layout gaps and padding
 * all take the same factor, so a card scaled to half size looks the same,
 * only smaller.
 */
export function scaledStyle(n: DNode, k: number): Partial<DNode> {
	const r = (v: number) => Math.round(v * k * 100) / 100;
	const patch: Partial<DNode> = {};
	if (n.strokes.length) patch.strokes = n.strokes.map((s) => ({ ...s, width: r(s.width), ...(s.widths ? { widths: s.widths.map(r) as Stroke["widths"] } : {}) }));
	if (n.cornerRadius) patch.cornerRadius = r(n.cornerRadius);
	if (n.cornerRadii) patch.cornerRadii = n.cornerRadii.map(r) as DNode["cornerRadii"];
	if (n.effects.length) {
		patch.effects = n.effects.map((e) =>
			e.type === "drop-shadow" || e.type === "inner-shadow"
				? { ...e, x: r(e.x), y: r(e.y), blur: r(e.blur), ...(e.spread ? { spread: r(e.spread) } : {}) }
				: e.type === "layer-blur" || e.type === "background-blur"
					? { ...e, radius: r(e.radius) }
					: e,
		);
	}
	if (n.textStyle) {
		const t = n.textStyle;
		patch.textStyle = { ...t, fontSize: r(t.fontSize), lineHeight: t.lineHeight === null ? null : r(t.lineHeight), letterSpacing: r(t.letterSpacing), ...(t.paragraphSpacing ? { paragraphSpacing: r(t.paragraphSpacing) } : {}), ...(t.paragraphIndent ? { paragraphIndent: r(t.paragraphIndent) } : {}) };
		if (n.minHeight) patch.minHeight = r(n.minHeight);
	}
	if (n.layout) {
		const p = n.layout.padding;
		patch.layout = { ...n.layout, gap: r(n.layout.gap), padding: { top: r(p.top), right: r(p.right), bottom: r(p.bottom), left: r(p.left) } };
	}
	return patch;
}

/** Every layer under the given ones (not including them), parents before children. */
export function descendants(get: (id: string) => DNode | undefined, ids: string[]): DNode[] {
	const out: DNode[] = [];
	const walk = (id: string) => {
		for (const c of get(id)?.children ?? []) {
			const n = get(c);
			if (!n) continue;
			out.push(n);
			walk(c);
		}
	};
	ids.forEach(walk);
	return out;
}
