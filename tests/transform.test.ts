import { describe, expect, it } from "vitest";
import { applyAgentOps } from "../src/engine/agent";
import { toCode } from "../src/engine/code";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { exportSvg } from "../src/engine/export";
import { arcPathData, pointInArc, radiiOf } from "../src/engine/shapes";
import { TextMeasurer } from "../src/engine/text";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };

function build(ops: Parameters<typeof applyAgentOps>[1]) {
	const ed = new Editor(emptyFile(), measurer);
	const r = applyAgentOps(ed, ops);
	return { ed, c: r.created };
}

describe("flip and rotate", () => {
	it("flips a frame left to right, mirroring its children and keeping its place", () => {
		const { ed, c } = build([
			{ op: "create", type: "frame", ref: "f", props: { x: 100, y: 50, width: 200, height: 100 } },
			{ op: "create", type: "rect", ref: "r", parent: "$f", props: { x: 10, y: 20, width: 40, height: 30 } },
			{ op: "create", type: "line", ref: "l", parent: "$f", props: { x: 0, y: 90, width: 50, lineEnd: "arrow" } },
		]);
		ed.select([c.f]);
		ed.flipSelection("x");
		const f = ed.doc.must(c.f);
		expect([f.x, f.y, f.rotation]).toEqual([100, 50, 0]);
		const r = ed.doc.must(c.r);
		expect([r.x, r.y]).toEqual([150, 20]);
		const l = ed.doc.must(c.l);
		expect(l.lineStart).toBe("arrow");
		expect(l.lineEnd).toBeUndefined();
		ed.undo();
		expect(ed.doc.must(c.r).x).toBe(10);
	});

	it("flips top to bottom as a half turn of a left-to-right flip", () => {
		const { ed, c } = build([{ op: "create", type: "path", ref: "p", props: { x: 0, y: 0, width: 100, height: 50, points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] } }]);
		ed.select([c.p]);
		ed.flipSelection("y");
		const p = ed.doc.must(c.p);
		expect(Math.abs(p.rotation)).toBe(180);
		const b = ed.doc.worldBounds(c.p);
		expect([b.x, b.y, b.width, b.height].map((v) => Math.round(v) + 0)).toEqual([0, 0, 100, 50]);
	});

	it("mirrors several layers across their shared centre, and swaps arrow ends of lines", () => {
		const { ed, c } = build([
			{ op: "create", type: "rect", ref: "a", props: { x: 0, y: 0, width: 10, height: 10 } },
			{ op: "create", type: "rect", ref: "b", props: { x: 90, y: 0, width: 10, height: 30 } },
		]);
		ed.select([c.a, c.b]);
		ed.flipSelection("x");
		expect(ed.doc.must(c.a).x).toBe(90);
		expect(ed.doc.must(c.b).x).toBe(0);
	});

	it("turns the selection by 90 degrees about its centre", () => {
		const { ed, c } = build([{ op: "create", type: "rect", ref: "a", props: { x: 0, y: 0, width: 100, height: 20 } }]);
		ed.select([c.a]);
		ed.rotateSelectionBy(90);
		expect(ed.doc.must(c.a).rotation).toBe(90);
		const b = ed.doc.worldBounds(c.a);
		expect([Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]).toEqual([40, -40, 20, 100]);
	});

	it("reverses a horizontal auto layout when flipped", () => {
		const { ed, c } = build([
			{ op: "create", type: "frame", ref: "row", props: { width: 300, height: 50, layout: { direction: "horizontal", gap: 10, padding: { left: 4, right: 20 } } } },
			{ op: "create", type: "rect", ref: "a", parent: "$row", props: { width: 10, height: 10 } },
			{ op: "create", type: "rect", ref: "b", parent: "$row", props: { width: 10, height: 10 } },
		]);
		ed.select([c.row]);
		ed.flipSelection("x");
		const row = ed.doc.must(c.row);
		expect(row.children).toEqual([c.b, c.a]);
		expect(row.layout?.padding.left).toBe(20);
	});
});

describe("corner radii, arcs and space around", () => {
	it("draws each corner with its own radius, in SVG and code", () => {
		const { ed, c } = build([{ op: "create", type: "rect", ref: "r", props: { width: 100, height: 40, cornerRadii: [0, 12, 12, 0] } }]);
		const n = ed.doc.must(c.r);
		expect(radiiOf(n)).toEqual([0, 12, 12, 0]);
		expect(exportSvg(ed.doc, [c.r], measurer)).toContain("A12 12 0 0 1 100 12");
		const code = toCode(ed.doc, c.r);
		expect(code.css).toContain("border-radius: 0px 12px 12px 0px;");
		// Radii are capped at half the shorter side.
		expect(radiiOf({ ...n, cornerRadii: [50, 50, 50, 50] })).toEqual([20, 20, 20, 20]);
		expect(() => applyAgentOps(ed, [{ op: "update", id: c.r, props: { cornerRadii: [1, 2] as never } }])).toThrow(/four radii/);
	});

	it("makes rings and pie slices from ellipses", () => {
		const ring = { width: 100, height: 100, arcStart: 0, arcSweep: 360, arcInner: 0.5 };
		expect(pointInArc({ x: 50, y: 50 }, ring)).toBe(false);
		expect(pointInArc({ x: 90, y: 50 }, ring)).toBe(true);
		const quarter = { width: 100, height: 100, arcStart: 0, arcSweep: 90, arcInner: 0 };
		expect(pointInArc({ x: 70, y: 70 }, quarter)).toBe(true); // below right: clockwise from 3 o'clock
		expect(pointInArc({ x: 30, y: 30 }, quarter)).toBe(false);
		const d = arcPathData(quarter);
		expect(d.startsWith("M100 50")).toBe(true);
		expect(d).toContain("L50 50");
		expect(arcPathData(ring).match(/M/g)?.length).toBe(2);
	});

	it("spaces items around in auto layout", () => {
		const { ed, c } = build([
			{ op: "create", type: "frame", ref: "row", props: { width: 300, height: 50, sizing: { h: "fixed", v: "fixed" }, layout: { direction: "horizontal", gap: 0, padding: 0, justify: "space-around" } } },
			{ op: "create", type: "rect", ref: "a", parent: "$row", props: { width: 50, height: 10 } },
			{ op: "create", type: "rect", ref: "b", parent: "$row", props: { width: 50, height: 10 } },
		]);
		// 200 px left over, 100 around each item: 50 before the first, 100 between, 50 after the last.
		expect(ed.doc.must(c.a).x).toBe(50);
		expect(ed.doc.must(c.b).x).toBe(200);
	});
});
