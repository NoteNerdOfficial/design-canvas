import { describe, expect, it } from "vitest";
import { applyAgentOps, summarize } from "../src/engine/agent";
import { toCode } from "../src/engine/code";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { exportBounds, exportSvg } from "../src/engine/export";
import { scaledStyle } from "../src/engine/scale";
import { setSideWeights, sideLines, sideRing, sideWeights, strokeReach, weightText, type Weights } from "../src/engine/stroke";
import type { DNode, Stroke } from "../src/engine/types";

const measurer = { measure: (t: string, s: { fontSize: number }) => t.length * s.fontSize * 0.5 };

function box(stroke: Record<string, unknown>, props: Record<string, unknown> = {}, type = "rect") {
	const ed = new Editor(emptyFile(), measurer);
	const r = applyAgentOps(ed, [{ op: "create", type: type as "rect", ref: "a", props: { x: 0, y: 0, width: 100, height: 60, strokes: [{ color: "#ff0000", ...stroke }] as never, ...props } }]);
	return { ed, n: ed.doc.must(r.created.a) };
}
const stroke = (over: Partial<Stroke> = {}): Stroke => ({ color: "#ff0000", opacity: 1, width: 2, visible: true, ...over });

describe("strokes on some sides", () => {
	it("keeps the weight of a side that is switched off, and drops the list when all are the same", () => {
		const s = stroke();
		setSideWeights(s, [2, 0, 0, 0]);
		expect(s).toMatchObject({ width: 2, widths: [2, 0, 0, 0] });
		setSideWeights(s, [0, 0, 0, 0]);
		expect(s.width).toBe(2);
		setSideWeights(s, [2, 2, 2, 2]);
		expect(s.widths).toBeUndefined();
		setSideWeights(s, [1, 0, 4, 0]);
		expect(s.width).toBe(4);
	});

	it("only counts on frames and rectangles", () => {
		const s = stroke({ widths: [0, 0, 2, 0] });
		expect(sideWeights({ type: "rect" }, s)).toEqual([0, 0, 2, 0]);
		expect(sideWeights({ type: "ellipse" }, s)).toBeNull();
	});

	it("covers just the band along each side, inside, centred or outside", () => {
		const { n } = box({ width: 4, sides: ["bottom"], align: "inside" });
		const s = n.strokes[0];
		expect(sideRing(n, s, sideWeights(n, s) as Weights)).toBe("M0 0 L100 0 L100 60 L0 60 L0 0 Z M0 0 L100 0 L100 56 L0 56 L0 0 Z");
		expect(strokeReach(n, s)).toBe(0);
		const out = { ...s, align: "outside" as const };
		expect(sideRing(n, out, [0, 0, 4, 0])).toBe("M0 0 L100 0 L100 64 L0 64 L0 0 Z M0 0 L100 0 L100 60 L0 60 L0 0 Z");
		expect(strokeReach(n, out)).toBe(4);
		expect(sideRing(n, { ...s, align: "center" }, [0, 0, 4, 0])).toContain("L100 62 L0 62");
	});

	it("runs out round a rounded corner into a side without a stroke", () => {
		const { n } = box({ width: 4, sides: ["bottom"], align: "inside" }, { cornerRadius: 10 });
		// Inside, the bottom corners are as wide as the outer ones but 4 less tall; the top ones match.
		expect(sideRing(n, n.strokes[0], [0, 0, 4, 0])).toBe("M10 0 L90 0 A10 10 0 0 1 100 10 L100 50 A10 10 0 0 1 90 60 L10 60 A10 10 0 0 1 0 50 L0 10 A10 10 0 0 1 10 0 Z M10 0 L90 0 A10 10 0 0 1 100 10 L100 50 A10 6 0 0 1 90 56 L10 56 A10 6 0 0 1 0 50 L0 10 A10 10 0 0 1 10 0 Z");
	});

	it("runs dashes on through neighbouring sides of one weight", () => {
		const { n } = box({ width: 2 });
		expect(sideLines(n, [2, 2, 0, 0])).toEqual([{ width: 2, d: "M0 0 L100 0 L100 60" }]);
		expect(sideLines(n, [2, 0, 2, 0])).toEqual([{ width: 2, d: "M0 0 L100 0 M100 60 L0 60" }]);
		// Left and top meet at the top left corner, though they are last and first in the list.
		expect(sideLines(n, [2, 0, 0, 2])).toEqual([{ width: 2, d: "M0 60 L0 0 L100 0" }]);
		expect(sideLines(n, [1, 0, 3, 0]).map((l) => l.width)).toEqual([1, 3]);
	});

	it("takes sides or weights from agents, describes them, and refuses bad ones", () => {
		const { ed, n } = box({ width: 3, sides: ["top", "left"] });
		expect(n.strokes[0]).toMatchObject({ width: 3, widths: [3, 0, 0, 3] });
		expect((summarize(ed, n.id, 0).strokes as string[])[0]).toContain("3px top, left #ff0000");
		expect(box({ widths: [1, 1, 1, 1] }).n.strokes[0]).not.toHaveProperty("widths");
		expect(() => box({ sides: ["middle"] })).toThrow(/sides: expected/);
		expect(() => box({ widths: [1, 2] })).toThrow(/widths: expected four/);
		expect(weightText(n as DNode, stroke({ width: 2, widths: [1, 0, 2, 0] }))).toBe("1px 0 2px 0");
	});

	it("scales with the layer, and leaves an ordinary stroke as it was", () => {
		expect(scaledStyle(box({ width: 2, sides: ["top"] }).n, 2).strokes).toMatchObject([{ width: 4, widths: [4, 0, 0, 0] }]);
		expect(scaledStyle(box({ width: 2 }).n, 2).strokes?.[0]).not.toHaveProperty("widths");
	});

	it("exports as an area in SVG, dashes clipped to it, and as shadows or borders in CSS", () => {
		const a = box({ width: 4, sides: ["bottom"], align: "outside" });
		const svg = exportSvg(a.ed.doc, [a.n.id], measurer as never);
		expect(svg).toMatch(/<path d="M0 0 [^"]+" fill-rule="evenodd" fill="#ff0000"/);
		expect(exportBounds(a.ed.doc, [a.n.id]).height).toBe(68);
		const css = (over: Record<string, unknown>) => {
			const b = box(over);
			return JSON.stringify(toCode(b.ed.doc, b.n.id, measurer as never));
		};
		expect(css({ width: 1, sides: ["bottom"], align: "inside" })).toContain("inset 0 -1px 0 0 #ff0000");
		expect(css({ width: 1, sides: ["top"], align: "outside" })).toContain("0 -1px 0 0 #ff0000");
		const dashed = box({ width: 2, sides: ["left"], dash: [4, 4] });
		expect(exportSvg(dashed.ed.doc, [dashed.n.id], measurer as never)).toMatch(/clip-rule="evenodd".*stroke-dasharray="4 4"/s);
		expect(css({ width: 2, sides: ["left"], dash: [4, 4] })).toContain("border-left: 2px dashed #ff0000;");
	});
});
