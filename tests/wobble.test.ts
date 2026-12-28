import { describe, expect, it } from "vitest";
import { emptyFile, makeNode } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { exportSvg } from "../src/engine/export";
import { strokeReach } from "../src/engine/stroke";
import type { TextMeasurer } from "../src/engine/text";
import type { DNode, Stroke } from "../src/engine/types";
import { wobblyOutline } from "../src/engine/wobble";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };
const stroke = (o: Partial<Stroke> = {}): Stroke => ({ color: "#000000", opacity: 1, width: 2, visible: true, align: "inside", wobble: 1.5, ...o });
const rect = (o: Partial<DNode> = {}) => makeNode("rect", { width: 100, height: 60, ...o });
const points = (d: string) => (d.match(/-?[\d.]+ -?[\d.]+/g) ?? []).map((p) => p.split(" ").map(Number));

describe("hand-drawn strokes", () => {
	it("leave other strokes straight", () => {
		expect(wobblyOutline(rect(), stroke({ wobble: undefined }))).toBeNull();
		expect(wobblyOutline(rect(), stroke({ wobble: 0 }))).toBeNull();
	});

	it("stay the same for a layer and differ between layers", () => {
		const a = rect();
		expect(wobblyOutline(a, stroke())).toBe(wobblyOutline({ ...a }, stroke()));
		expect(wobblyOutline(a, stroke())).not.toBe(wobblyOutline(rect(), stroke()));
	});

	it("keep near the outline, within what the stroke says it reaches", () => {
		for (const n of [rect(), rect({ cornerRadius: 20 }), makeNode("ellipse", { width: 100, height: 60 })]) {
			const s = stroke();
			const reach = strokeReach(n, s);
			for (const [x, y] of points(wobblyOutline(n, s)!)) {
				expect(x).toBeGreaterThan(-reach);
				expect(x).toBeLessThan(100 + reach);
				expect(y).toBeGreaterThan(-reach);
				expect(y).toBeLessThan(60 + reach);
			}
		}
	});

	it("export as the same line", () => {
		const ed = new Editor(emptyFile(), measurer);
		const n = rect({ strokes: [stroke()] });
		ed.transact("", (tx) => tx.insert(n, ed.pageId));
		expect(exportSvg(ed.doc, [n.id], measurer)).toContain(wobblyOutline(ed.doc.must(n.id), stroke()));
	});
});
