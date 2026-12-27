import { describe, expect, it } from "vitest";
import { applyAgentOps } from "../src/engine/agent";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { exportSvg } from "../src/engine/export";
import { GradientController, gradientHit, gradientMarks } from "../src/engine/gradient-edit";
import { colorAt, gradientCss, gradientPoints, placeGradient, turnGradient } from "../src/engine/paint";
import type { GradientKind, GradientPaint } from "../src/engine/types";

const measurer = { measure: (t: string, s: { fontSize: number }) => t.length * s.fontSize * 0.5 };
const paint = (kind: GradientKind, over: Partial<GradientPaint> = {}): GradientPaint => ({
	type: "gradient",
	kind,
	angle: kind === "linear" ? 180 : 0,
	stops: [
		{ offset: 0, color: "#000000", opacity: 1 },
		{ offset: 1, color: "#ffffff", opacity: 1 },
	],
	opacity: 1,
	visible: true,
	...over,
});
const keys = { shift: false, free: true };

function setup(kind: GradientKind, over: Partial<GradientPaint> = {}) {
	const ed = new Editor(emptyFile(), measurer);
	const n = ed.createNode("rect", { x: 100, y: 50, width: 200, height: 100 }, { fills: [paint(kind, over)] });
	ed.select([n.id]);
	const picked: number[] = [];
	ed.gradientEdit = { id: n.id, index: 0, stop: 0, onStop: (k) => picked.push(k) };
	const c = new GradientController(ed);
	const g = () => ed.doc.must(n.id).fills[0] as GradientPaint;
	/** Drags from a mark on the screen to a point of the layer. */
	const drag = (from: { x: number; y: number }, to: { x: number; y: number }, k = keys) => {
		expect(c.down(from)).toBe(true);
		c.move({ x: 100 + to.x, y: 50 + to.y }, k);
		c.up();
	};
	return { ed, n, c, g, drag, picked, marks: () => gradientMarks(ed)! };
}

describe("a gradient's place", () => {
	it("fits the box until it is moved, and stretches with the layer after", () => {
		expect(gradientPoints(paint("radial"), 200, 100)).toEqual({ start: { x: 100, y: 50 }, end: { x: 200, y: 50 }, side: { x: 100, y: 100 } });
		const g = paint("linear");
		placeGradient(g, { start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, side: { x: 0, y: 100 } }, 200, 100);
		expect(g).toMatchObject({ angle: 90, handles: { start: { x: 0, y: 0 }, end: { x: 0.5, y: 0 } } });
		expect(gradientPoints(g, 400, 100).end).toEqual({ x: 200, y: 0 });
	});

	it("turns about its middle, or its centre", () => {
		const g = paint("linear");
		placeGradient(g, { start: { x: 0, y: 50 }, end: { x: 100, y: 50 }, side: { x: 0, y: 0 } }, 200, 100);
		turnGradient(g, 180, 200, 100);
		const p = gradientPoints(g, 200, 100);
		expect([p.start.x, p.start.y, p.end.x, p.end.y].map(Math.round)).toEqual([50, 0, 50, 100]);
	});

	it("mixes the colour at a spot", () => {
		expect(colorAt(paint("linear").stops, 0.5)).toEqual({ color: "#808080", opacity: 1 });
		expect(colorAt([{ offset: 0.4, color: "#ff0000", opacity: 1 }, { offset: 0.6, color: "#0000ff", opacity: 0 }], 0.9)).toEqual({ color: "#0000ff", opacity: 0 });
	});
});

describe("gradient handles on the canvas", () => {
	it("show only for the one layer being edited", () => {
		const { ed, n } = setup("linear");
		expect(gradientMarks(ed)?.stops).toHaveLength(2);
		ed.select([]);
		expect(gradientMarks(ed)).toBeNull();
		ed.select([n.id]);
		ed.gradientEdit = null;
		expect(gradientMarks(ed)).toBeNull();
	});

	it("stretch a linear gradient by its ends, in one undo step", () => {
		const { ed, g, drag, marks } = setup("linear");
		drag(marks().end, { x: 100, y: 50 });
		expect(g().handles).toEqual({ start: { x: 0.5, y: 0 }, end: { x: 0.5, y: 0.5 } });
		drag(marks().start, { x: 20, y: 50 });
		expect(g()).toMatchObject({ angle: 90, handles: { start: { x: 0.1, y: 0.5 } } });
		ed.undo();
		ed.undo();
		expect(g().handles).toBeUndefined();
	});

	it("move a radial gradient by its centre, stretch it by its end and narrow it by its side", () => {
		const { g, drag, marks } = setup("radial");
		drag(marks().start, { x: 0, y: 0 });
		expect(g().handles).toEqual({ start: { x: 0, y: 0 }, end: { x: 0.5, y: 0 }, side: { x: 0, y: 0.5 } });
		drag(marks().end, { x: 200, y: 0 });
		expect(g().handles).toMatchObject({ end: { x: 1, y: 0 }, side: { x: 0, y: 1 } });
		drag(marks().side, { x: 30, y: 20 });
		expect(g().handles).toMatchObject({ end: { x: 1, y: 0 }, side: { x: 0, y: 0.2 } });
	});

	it("turn an angular gradient by its end", () => {
		const { g, drag, marks } = setup("angular");
		drag(marks().end, { x: 150, y: 50 });
		expect(g()).toMatchObject({ angle: 90, handles: { start: { x: 0.5, y: 0.5 }, end: { x: 0.75, y: 0.5 }, side: { x: 0.5, y: 1 } } });
	});

	it("snap to the middle and the edges, and keep to 45° with Shift", () => {
		const { g, drag, marks } = setup("radial");
		drag(marks().start, { x: 4, y: 97 }, { shift: false, free: false });
		expect(g().handles?.start).toEqual({ x: 0, y: 1 });
		const l = setup("linear");
		l.drag(l.marks().end, { x: 160, y: 55 }, { shift: true, free: false });
		const p = gradientPoints(l.g(), 200, 100);
		expect(p.end.x - p.start.x).toBeCloseTo(p.end.y - p.start.y, 1);
	});

	it("move stops along the line, keep them in order, and follow the one picked", () => {
		const { g, drag, marks, picked } = setup("linear", { stops: [{ offset: 0, color: "#ff0000", opacity: 1 }, { offset: 0.5, color: "#00ff00", opacity: 1 }, { offset: 1, color: "#0000ff", opacity: 1 }] });
		drag(marks().stops[0].at, { x: 100, y: 75 });
		expect(g().stops.map((s) => [s.offset, s.color])).toEqual([[0.5, "#00ff00"], [0.75, "#ff0000"], [1, "#0000ff"]]);
		expect(picked[picked.length - 1]).toBe(1);
	});

	it("add a stop on the line in the colour there, and take away only the one picked", () => {
		const { c, g, marks } = setup("linear");
		const { start, end } = marks();
		expect(gradientHit(c["editor"], { x: start.x, y: (start.y + end.y) / 2 })).toEqual({ kind: "line" });
		c.down({ x: start.x, y: (start.y + end.y) / 2 });
		c.up();
		expect(g().stops[1]).toEqual({ offset: 0.5, color: "#808080", opacity: 1 });
		c.removeStop();
		expect(g().stops).toHaveLength(2);
		c.removeStop();
		expect(g().stops).toHaveLength(2);
	});

	it("puts everything back when cancelled, and stops at the start going round", () => {
		const { c, g, marks } = setup("angular");
		c.down(marks().end);
		c.move({ x: 0, y: 0 }, keys);
		expect(g().handles).toBeDefined();
		c.cancel();
		expect(g().handles).toBeUndefined();
		// The last stop, dragged on past the top, stays at the end.
		const { c: k, g: h, marks: m } = setup("angular", { stops: [{ offset: 0, color: "#000000", opacity: 1 }, { offset: 0.9, color: "#ffffff", opacity: 1 }] });
		k.down(m().stops[1].at);
		k.move({ x: 230, y: 60 }, keys);
		k.up();
		expect(h().stops[1].offset).toBe(1);
	});
});

describe("placed gradients elsewhere", () => {
	const place = (kind: GradientKind, handles: GradientPaint["handles"]) => paint(kind, { handles });

	it("become CSS that covers the same ground", () => {
		const box = { width: 200, height: 100 };
		expect(gradientCss(place("linear", { start: { x: 0.25, y: 0.5 }, end: { x: 0.75, y: 0.5 } }), box)).toBe("linear-gradient(90deg, #000000 25%, #ffffff 75%)");
		expect(gradientCss(place("radial", { start: { x: 0, y: 0 }, end: { x: 1, y: 0 }, side: { x: 0, y: 0.5 } }), box)).toBe("radial-gradient(100% 50% at 0% 0%, #000000 0%, #ffffff 100%)");
		expect(gradientCss(place("angular", { start: { x: 0.25, y: 0.5 }, end: { x: 0.5, y: 0.5 } }), box)).toBe("conic-gradient(from 90deg at 25% 50%, #000000 0%, #ffffff 100%)");
		// Stretched, an eighth of the way round no longer looks like an eighth.
		const wide = gradientCss(place("angular", { start: { x: 0.5, y: 0.5 }, end: { x: 1, y: 0.5 }, side: { x: 0.5, y: 0.75 } }), box);
		expect(wide).toMatch(/^conic-gradient\(from 90deg at 50% 50%, #000000 0%/);
		expect(wide).toContain("#202020 3.9%");
		expect(wide).toMatch(/#808080 50%.*#ffffff 100%\)$/);
	});

	it("export to SVG in place", () => {
		const { ed, n } = setup("radial", { handles: { start: { x: 0, y: 0 }, end: { x: 1, y: 0 }, side: { x: 0, y: 0.5 } } });
		expect(exportSvg(ed.doc, [n.id], measurer as never)).toContain('gradientTransform="matrix(200 0 0 50 0 0)"');
	});

	it("come from agents, checked", () => {
		const ed = new Editor(emptyFile(), measurer);
		const make = (handles: unknown) => applyAgentOps(ed, [{ op: "create", type: "rect", ref: "a", props: { fills: [{ ...paint("radial"), handles }] as never } }]);
		const id = make({ start: { x: 0, y: 1 }, end: { x: 1, y: 1 } }).created.a;
		expect(ed.doc.must(id).fills[0]).toMatchObject({ handles: { start: { x: 0, y: 1 }, end: { x: 1, y: 1 } } });
		expect(() => make({ start: { x: 0, y: 1 } })).toThrow(/handles.end/);
		expect(() => make({ start: { x: 0, y: 1 }, end: { x: 0, y: 1 } })).toThrow(/same point/);
	});
});
