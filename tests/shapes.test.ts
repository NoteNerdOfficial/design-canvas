import { describe, expect, it } from "vitest";
import { applyAgentOps } from "../src/engine/agent";
import { toCode } from "../src/engine/code";
import { emptyFile } from "../src/engine/document";
import { Editor, toolLayerType } from "../src/engine/editor";
import { exportSvg } from "../src/engine/export";
import { findLayers } from "../src/engine/find";
import { arrowHead, pathData, pointInPolygon, polygonPoints } from "../src/engine/shapes";
import { TextMeasurer } from "../src/engine/text";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };

describe("polygons, stars and arrows", () => {
	it("fits a polygon's corners to its box", () => {
		const tri = polygonPoints({ width: 100, height: 80, pointCount: 3 });
		expect(tri).toHaveLength(3);
		expect(tri[0]).toEqual({ x: 50, y: 0 });
		expect(Math.max(...tri.map((p) => p.y))).toBeCloseTo(80);
		expect(Math.min(...tri.map((p) => p.x))).toBeCloseTo(0);
		expect(Math.max(...tri.map((p) => p.x))).toBeCloseTo(100);
	});

	it("makes a star with inner corners", () => {
		const star = polygonPoints({ width: 100, height: 100, pointCount: 5, innerRadius: 0.4 });
		expect(star).toHaveLength(10);
		expect(pointInPolygon({ x: 50, y: 55 }, star)).toBe(true);
		// Between two points of the star is outside it.
		expect(pointInPolygon({ x: 20, y: 15 }, star)).toBe(false);
	});

	it("draws arrowheads from the stroke width", () => {
		const [a, tip, b] = arrowHead({ width: 200, strokes: [{ color: "#000000", opacity: 1, width: 2, visible: true }] }, "end");
		expect(tip).toEqual({ x: 200, y: 0 });
		expect(a.x).toBe(192);
		expect(b.y).toBeCloseTo(-a.y);
	});

	it("maps drawing tools to layer types", () => {
		expect(toolLayerType("star")).toBe("polygon");
		expect(toolLayerType("arrow")).toBe("line");
		expect(toolLayerType("note")).toBe("frame");
		expect(toolLayerType("hand")).toBeNull();
	});

	it("exports stars and arrows to SVG and code, and agents can make them", () => {
		const ed = new Editor(emptyFile(), measurer);
		const r = applyAgentOps(ed, [
			{ op: "create", type: "frame", ref: "f", props: { name: "Board", width: 400, height: 300 } },
			{ op: "create", type: "polygon", parent: "$f", ref: "s", props: { name: "Badge", x: 10, y: 10, width: 60, height: 60, pointCount: 5, innerRadius: 0.5, fill: "#ffcc00" } },
			{ op: "create", type: "line", parent: "$f", ref: "a", props: { name: "Pointer", x: 100, y: 100, width: 120, height: 0, lineEnd: "arrow", stroke: { color: "#111111", width: 2 } } },
		]);
		const star = ed.doc.must(r.created.s);
		expect(pathData(star)).toMatch(/^M30 0 L/);
		const svg = exportSvg(ed.doc, [r.created.f], measurer);
		expect(svg).toContain('stroke-linecap="round"');
		expect(svg.match(/<path /g)?.length).toBe(2);
		const code = toCode(ed.doc, r.created.f);
		expect(code.markup).toContain('<svg class="badge"');
		expect(code.markup).toContain('<svg class="pointer"');
		expect(() => applyAgentOps(ed, [{ op: "update", id: r.created.a, props: { lineEnd: "dot" as never } }])).toThrow(/none.*arrow/);
	});
});

describe("find", () => {
	it("finds layers by name first, then by text", () => {
		const ed = new Editor(emptyFile(), measurer);
		applyAgentOps(ed, [
			{ op: "create", type: "frame", ref: "f", props: { name: "Checkout", width: 400, height: 300 } },
			{ op: "create", type: "text", parent: "$f", props: { name: "Heading", text: "Pay now" } },
			{ op: "create", type: "rect", parent: "$f", props: { name: "Pay button", width: 100, height: 40 } },
		]);
		const found = findLayers(ed.doc, ed.pageId, "pay");
		expect(found.map((f) => [f.node.name, f.inText, f.path.join("/")])).toEqual([
			["Pay button", false, "Checkout"],
			["Heading", true, "Checkout"],
		]);
		expect(findLayers(ed.doc, ed.pageId, "  ")).toEqual([]);
	});
});
