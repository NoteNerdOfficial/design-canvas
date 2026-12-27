import { describe, expect, it } from "vitest";
import { applyAgentOps } from "../src/engine/agent";
import { toCode } from "../src/engine/code";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { exportBounds, exportSvg } from "../src/engine/export";
import { LINE_CAPS, cutShort, lineEndOf, openStroke, setLineEnd } from "../src/engine/line-ends";
import type { DNode, LineCap, Stroke } from "../src/engine/types";

const stroke = (over: Partial<Stroke> = {}): Stroke => ({ color: "#112233", opacity: 1, width: 2, visible: true, ...over });
const setup = (over: Partial<DNode> = {}, s: Partial<Stroke> = {}) => {
	const ed = new Editor(emptyFile(), { measure: (t: string) => t.length * 10 });
	const n = ed.createNode("line", { x: 0, y: 0, width: 200, height: 0 }, { strokes: [stroke(s)], ...over });
	return { ed, n: ed.doc.must(n.id) };
};
const partsOf = (n: DNode) => openStroke(n, n.strokes[0]) ?? [];
const numbers = (d: string) => (d.match(/-?[\d.]+/g) ?? []).map(Number);

describe("line ends", () => {
	it("leave a plain line to a single stroke", () => {
		expect(openStroke(setup().n, stroke())).toBeNull();
		expect(openStroke(setup({ lineStart: "round", lineEnd: "round" }).n, stroke())).toBeNull();
	});

	it("draw an arrow from the line's weight, as one stroke with its line", () => {
		const parts = partsOf(setup({ lineEnd: "arrow" }).n);
		expect(parts).toEqual([{ d: "M0 0 L200 0 M192 -4.8 L200 0 L192 4.8", paint: "stroke", cap: "round", join: "round", dash: null }]);
	});

	it("put every head's far edge on the end of the line, and stop the line inside it", () => {
		for (const c of LINE_CAPS.filter((c) => !["none", "round", "square", "arrow"].includes(c))) {
			const [line, head] = partsOf(setup({ lineEnd: c, lineStart: "none" }).n);
			expect(head.paint).toBe("fill");
			const tip = c === "circle" ? numbers(head.d)[0] + 8 : Math.max(...numbers(head.d));
			expect(tip).toBeCloseTo(200);
			const stop = numbers(line.d)[2];
			expect(stop).toBeLessThan(200);
			expect(stop).toBeGreaterThanOrEqual(192);
		}
	});

	it("can differ, start from end", () => {
		const square = partsOf(setup({ lineStart: "none", lineEnd: "square" }).n);
		expect(square).toEqual([{ d: "M0 0 L200 0 L201 0", paint: "stroke", cap: "butt", join: "round", dash: null }]);
		const round = partsOf(setup({ lineStart: "round", lineEnd: "none" }).n);
		expect(round.map((p) => p.paint)).toEqual(["stroke", "fill"]);
	});

	it("keep heads whole on a dashed line", () => {
		const parts = partsOf(setup({ lineStart: "none", lineEnd: "arrow" }, { style: "dashed", dash: [8, 8] }).n);
		expect(parts.map((p) => p.paint === "stroke" && !!p.dash)).toEqual([true, false]);
	});

	it("show what an older line's cap gave it, and keep that for the other end", () => {
		const { n } = setup({}, { cap: "round" });
		expect(lineEndOf(n, n.strokes[0], "lineStart")).toBe("round");
		setLineEnd(n, "lineEnd", "triangle");
		expect([n.lineStart, n.lineEnd, n.strokes[0].cap]).toEqual(["round", "triangle", undefined]);
	});

	it("follow the direction a curve ends in", () => {
		const points = [{ x: 0, y: 0, out: { x: 100, y: 0 } }, { x: 100, y: 100, in: { x: 0, y: -100 } }];
		const cut = cutShort(points, 10);
		const last = cut[cut.length - 1];
		expect(Math.hypot(100 - last.x, 100 - last.y)).toBeCloseTo(10, 2);
		expect(last.x).toBeGreaterThan(98);
		const { ed } = setup();
		const p = ed.createNode("path", { x: 0, y: 0, width: 100, height: 100 }, { points, closed: false, strokes: [stroke()], lineEnd: "triangle" });
		expect(openStroke(ed.doc.must(p.id), stroke())?.[1].paint).toBe("fill");
		ed.updateNodes([p.id], (n) => (n.closed = true));
		expect(openStroke(ed.doc.must(p.id), stroke())).toBeNull();
	});

	it("are exported, fading a see-through line as one, with room for the heads", () => {
		const { ed, n } = setup({ lineStart: "circle", lineEnd: "diamond" }, { opacity: 0.5 });
		const svg = exportSvg(ed.doc, [n.id], { measure: () => 0 } as never);
		expect(svg).toContain('<g opacity="0.5">');
		expect(svg).not.toContain("fill-opacity");
		expect(exportBounds(ed.doc, [n.id]).height).toBeGreaterThanOrEqual(8);
		const code = toCode(ed.doc, n.id);
		expect(code.markup).toContain('<g opacity="0.5">');
	});

	it("can be set by agents, on lines and paths only", () => {
		const { ed, n } = setup();
		for (const c of LINE_CAPS) {
			applyAgentOps(ed, [{ op: "update", id: n.id, props: { lineEnd: c } }]);
			expect(ed.doc.must(n.id).lineEnd).toBe(c as LineCap);
		}
		const r = ed.createNode("rect", { x: 0, y: 0, width: 10, height: 10 });
		expect(() => applyAgentOps(ed, [{ op: "update", id: r.id, props: { lineEnd: "arrow" } }])).toThrow(/open paths/);
	});
});
