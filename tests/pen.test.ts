import { describe, expect, it } from "vitest";
import { applyAgentOps } from "../src/engine/agent";
import { toCode } from "../src/engine/code";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { exportSvg } from "../src/engine/export";
import { PenController } from "../src/engine/pen";
import { fittedPoints, pathBox, pathData } from "../src/engine/shapes";
import { TextMeasurer } from "../src/engine/text";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };
const origin = { x: 0, y: 0 };

function setup() {
	const ed = new Editor(emptyFile(), measurer);
	ed.setTool("pen");
	return { ed, pen: new PenController(ed) };
}

describe("pen tool", () => {
	it("clicks make corners and Enter finishes an open path", () => {
		const { ed, pen } = setup();
		for (const p of [{ x: 10, y: 10 }, { x: 110, y: 10 }, { x: 110, y: 60 }]) {
			pen.down(p, origin, false);
			pen.up();
		}
		expect(ed.pen?.points).toHaveLength(3);
		pen.key("Enter");
		const n = ed.selectedNodes()[0];
		expect(n.type).toBe("path");
		expect(n.closed).toBe(false);
		expect([n.x, n.y, n.width, n.height]).toEqual([10, 10, 100, 50]);
		expect(n.points?.map((p) => [p.x, p.y])).toEqual([[0, 0], [100, 0], [100, 50]]);
		expect(ed.pen).toBeNull();
		expect(ed.tool).toBe("move");
	});

	it("clicking the first point closes the path; dragging makes curves", () => {
		const { ed, pen } = setup();
		pen.down({ x: 0, y: 0 }, origin, false);
		pen.up();
		pen.down({ x: 100, y: 0 }, origin, false);
		pen.move({ x: 140, y: 40 }, false);
		pen.up();
		pen.down({ x: 50, y: 80 }, origin, false);
		pen.up();
		pen.down({ x: 1, y: 1 }, origin, false);
		const n = ed.selectedNodes()[0];
		expect(n.closed).toBe(true);
		expect(n.points?.[1].out).toEqual({ x: 40, y: 40 });
		expect(n.points?.[1].in).toEqual({ x: -40, y: -40 });
		// The curve bulges past the corner, and the box takes it in.
		expect(n.width).toBeGreaterThan(100);
		expect(pathData(n)).toContain("C");
		expect(pathData(n)).toContain("Z");
	});

	it("a single click alone makes nothing", () => {
		const { ed, pen } = setup();
		pen.down({ x: 0, y: 0 }, origin, false);
		pen.up();
		pen.key("Escape");
		expect(ed.page.children).toHaveLength(0);
	});

	it("edits points: dragging one moves it and refits the box, as one undo step", () => {
		const { ed, pen } = setup();
		for (const p of [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }]) {
			pen.down(p, origin, false);
			pen.up();
		}
		pen.key("Enter");
		const id = ed.selectedNodes()[0].id;
		pen.edit(id);
		expect(pen.down({ x: 100, y: 100 }, origin, false)).toBe(true);
		pen.move({ x: 100, y: 150 }, false);
		pen.up();
		const n = ed.doc.must(id);
		expect([n.x, n.y, n.width, n.height]).toEqual([0, 0, 100, 150]);
		pen.down({ x: -40, y: -40 }, origin, false); // empty space ends editing
		expect(pen.editId).toBeNull();
		ed.undo();
		expect(ed.doc.must(id).height).toBe(100);
	});

	it("double-clicking a point switches it between corner and curve", () => {
		const { ed, pen } = setup();
		for (const p of [{ x: 0, y: 0 }, { x: 50, y: 50 }, { x: 100, y: 0 }]) {
			pen.down(p, origin, false);
			pen.up();
		}
		pen.key("Enter");
		const id = ed.selectedNodes()[0].id;
		pen.edit(id);
		pen.doubleClick({ x: 50, y: 50 });
		expect(ed.doc.must(id).points?.[1].out).toBeTruthy();
		pen.doubleClick({ x: 50, y: 50 });
		expect(ed.doc.must(id).points?.[1].out).toBeUndefined();
	});
});

describe("path layers", () => {
	it("stretch with their box and export to SVG and code", () => {
		const ed = new Editor(emptyFile(), measurer);
		const r = applyAgentOps(ed, [
			{ op: "create", type: "frame", ref: "f", props: { name: "F", width: 200, height: 200 } },
			{ op: "create", type: "path", ref: "p", parent: "$f", props: { name: "Tick", x: 10, y: 10, width: 40, height: 20, points: [{ x: 0, y: 5 }, { x: 5, y: 10 }, { x: 15, y: 0 }], stroke: { color: "#16a34a", width: 3 } } },
		]);
		const n = ed.doc.must(r.created.p);
		const pts = fittedPoints(n);
		const want = [[0, 10], [40 / 3, 20], [40, 0]];
		pts.forEach((p, i) => {
			expect(p.x).toBeCloseTo(want[i][0]);
			expect(p.y).toBeCloseTo(want[i][1]);
		});
		const box = pathBox(pts, false);
		expect(box.width).toBeCloseTo(40);
		expect(box.height).toBeCloseTo(20);
		// Clicks land on the line, not the empty corner of its box.
		expect(ed.hitPath({ x: 15, y: 23.75 }).map((h) => h.id)).toContain(n.id);
		expect(ed.hitPath({ x: 15, y: 12 }).map((h) => h.id)).not.toContain(n.id);
		expect(exportSvg(ed.doc, [r.created.f], measurer)).toContain('<path d="M0 10 L13.33 20 L40 0"');
		expect(toCode(ed.doc, r.created.f).markup).toContain("<svg");
	});

	it("rejects bad points from agents", () => {
		const ed = new Editor(emptyFile(), measurer);
		expect(() => applyAgentOps(ed, [{ op: "create", type: "path", props: { points: [{ x: 0 }] as never } }])).toThrow(/expected/);
		expect(() => applyAgentOps(ed, [{ op: "create", type: "path", props: { points: [{ x: 0, y: 0, in: 3 }] as never } }])).toThrow(/offset/);
	});

	it("keeps a line's ends as it becomes a path, and shares them out when it is cut", () => {
		const { ed, pen } = setup();
		const id = ed.createNode("line", { x: 0, y: 0, width: 100, height: 0 }, { lineStart: "circle", lineEnd: "arrow" }).id;
		ed.select([id]);
		pen.edit(id);
		expect(ed.doc.must(id)).toMatchObject({ type: "path", lineStart: "circle", lineEnd: "arrow" });
		for (const mode of ["add", "cut"] as const) {
			pen.setMode(mode);
			pen.down({ x: 50, y: 0 }, origin, false);
			pen.up();
		}
		const pieces = ed.doc.must(ed.pageId).children.map((c) => ed.doc.must(c));
		expect(pieces.map((n) => [n.lineStart, n.lineEnd])).toEqual([["circle", "none"], ["none", "arrow"]]);
		ed.undo();
		expect(ed.doc.must(ed.pageId).children).toHaveLength(1);
		expect(ed.doc.must(id).lineEnd).toBe("arrow");
	});
});
