import { describe, expect, it } from "vitest";
import { defaultDash, parseDash, strokeAlign, strokeCap, strokeDash, strokeJoin, strokeReach } from "../src/engine/stroke";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { applyAgentOps } from "../src/engine/agent";
import { toCode } from "../src/engine/code";
import { exportSvg } from "../src/engine/export";
import { TextMeasurer } from "../src/engine/text";
import { DNode, Stroke, TextStyle } from "../src/engine/types";

const measurer: TextMeasurer = { measure: (t: string, s: TextStyle) => t.length * s.fontSize * 0.5 };
const base: Stroke = { color: "#000000", opacity: 1, width: 2, visible: true };
const rect = { type: "rect" } as DNode;
const line = { type: "line" } as DNode;

describe("stroke options", () => {
	it("centres strokes on open outlines whatever they ask for", () => {
		expect(strokeAlign(rect, { ...base, align: "inside" })).toBe("inside");
		expect(strokeAlign(line, { ...base, align: "inside" })).toBe("center");
		expect(strokeAlign({ type: "path", closed: false } as DNode, { ...base, align: "outside" })).toBe("center");
		expect(strokeReach(rect, { ...base, align: "outside" })).toBe(2);
		expect(strokeReach(rect, { ...base, align: "inside" })).toBe(0);
		expect(strokeReach(rect, base)).toBe(1);
	});

	it("keeps each kind of layer's old joins and caps unless chosen", () => {
		expect(strokeJoin(rect, base)).toBe("miter");
		expect(strokeJoin(line, base)).toBe("round");
		expect(strokeJoin(rect, { ...base, join: "bevel" })).toBe("bevel");
		expect(strokeCap(rect, base)).toBe("butt");
		expect(strokeCap({ type: "line", lineEnd: "arrow" } as DNode, base)).toBe("round");
	});

	it("dashes only dashed and custom strokes", () => {
		expect(strokeDash(base)).toBeNull();
		expect(strokeDash({ ...base, dash: [4, 2] })).toBeNull();
		expect(strokeDash({ ...base, style: "dashed", dash: [6] })).toEqual([6, 6]);
		expect(strokeDash({ ...base, style: "dashed", dash: [6, 2, 1] })).toEqual([6, 2]);
		expect(strokeDash({ ...base, style: "custom", dash: [4, 2, 1] })).toEqual([4, 2, 1, 4, 2, 1]);
		expect(strokeDash({ ...base, style: "custom", dash: [0, 0] })).toBeNull();
		expect(defaultDash(1)).toEqual([4, 4]);
		expect(parseDash("4, 2 1 2")).toEqual([4, 2, 1, 2]);
		expect(parseDash("a")).toBeNull();
	});

	it("takes stroke options from agents and checks them", () => {
		const ed = new Editor(emptyFile(), measurer);
		applyAgentOps(ed, [{ op: "create", type: "rect", ref: "r", props: { x: 0, y: 0, width: 40, height: 20, strokes: [{ color: "#ff0000", width: 2, align: "outside", dash: [4, 2] }] } }] as never);
		const n = [...ed.doc.nodes.values()].find((x) => x.type === "rect")!;
		expect(n.strokes[0]).toMatchObject({ align: "outside", style: "dashed", dash: [4, 2] });
		expect(() => applyAgentOps(ed, [{ op: "update", id: n.id, props: { strokes: [{ color: "#ff0000", align: "middle" }] } }] as never)).toThrow(/align/);
	});

	it("exports aligned, dashed strokes to SVG and CSS", () => {
		const ed = new Editor(emptyFile(), measurer);
		applyAgentOps(ed, [{ op: "create", type: "frame", ref: "f", props: { name: "Card", x: 0, y: 0, width: 40, height: 20, strokes: [{ color: "#ff0000", width: 2, align: "inside", join: "round", style: "dashed", dash: [4, 2] }] } }] as never);
		const n = [...ed.doc.nodes.values()].find((x) => x.type === "frame")!;
		const svg = exportSvg(ed.doc, [n.id], measurer);
		expect(svg).toContain('stroke-width="4"');
		expect(svg).toContain('stroke-dasharray="4 2"');
		expect(svg).toContain('stroke-linejoin="round"');
		expect(svg).toMatch(/<clipPath id="s\d+">/);
		const { css } = toCode(ed.doc, n.id);
		expect(css).toContain("outline: 2px dashed #ff0000;");
		expect(css).toContain("outline-offset: -2px;");
	});

	const cssOf = (name: string, strokes: object[]) => {
		const ed = new Editor(emptyFile(), measurer);
		applyAgentOps(ed, [{ op: "create", type: "frame", ref: "f", props: { name, x: 0, y: 0, width: 40, height: 20, strokes } }] as never);
		return toCode(ed.doc, [...ed.doc.nodes.values()].find((x) => x.type === "frame")!.id).css;
	};

	it("writes a centred border as one outline, without half shadows", () => {
		const css = cssOf("Card", [{ color: "#ff0000", width: 1 }]);
		expect(css).toContain("outline: 1px solid #ff0000;");
		expect(css).toContain("outline-offset: -0.5px;");
		expect(css).not.toContain("box-shadow");
		// The top stroke takes the outline; one below it is still drawn.
		const two = cssOf("Card", [{ color: "#ff0000", width: 4 }, { color: "#0000ff", width: 2 }]);
		expect(two).toContain("outline: 2px solid #0000ff;");
		expect(two).toContain("box-shadow: inset 0 0 0 2px #ff0000, 0 0 0 2px #ff0000;");
	});

	it("leaves a button's outline for keyboard focus", () => {
		const css = cssOf("Button", [{ color: "#ff0000", width: 1 }]);
		expect(css).toContain("box-shadow: inset 0 0 0 1px #ff0000;");
		expect(css).not.toContain("outline: 1px");
	});

	it("exports an arrow with each attribute once, so the SVG is valid", () => {
		const ed = new Editor(emptyFile(), measurer);
		const id = ed.createNode("line", { x: 0, y: 0, width: 100, height: 0 }, { lineEnd: "arrow" }).id;
		const path = /<path [^>]*>/.exec(exportSvg(ed.doc, [id], measurer))?.[0] ?? "";
		const names = [...path.matchAll(/ ([a-z-]+)="/g)].map((m) => m[1]);
		expect(names).toContain("stroke");
		expect(path).toContain('fill="none"');
		expect(new Set(names).size).toBe(names.length);
	});
});
