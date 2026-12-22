import { describe, expect, it } from "vitest";
import { canEditAsPath, cutAtPoint, cutSegment, insertPoint, nearestSegment, shapeToPoints, toggleBend } from "../src/engine/path-edit";
import { makeNode } from "../src/engine/document";
import { flattenPath } from "../src/engine/shapes";

const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];

describe("point editing", () => {
	it("turns shapes into points that look the same", () => {
		expect(shapeToPoints(makeNode("rect", { width: 20, height: 10 }))?.points).toHaveLength(4);
		const rounded = shapeToPoints(makeNode("rect", { width: 20, height: 10, cornerRadius: 4 }));
		expect(rounded?.points).toHaveLength(8);
		const ellipse = shapeToPoints(makeNode("ellipse", { width: 20, height: 10 }));
		const xs = flattenPath(ellipse!.points, true).map((p) => p.x);
		expect(Math.min(...xs)).toBeCloseTo(0);
		expect(Math.max(...xs)).toBeCloseTo(20);
		expect(shapeToPoints(makeNode("line", { width: 50 }))).toEqual({ closed: false, points: [{ x: 0, y: 0 }, { x: 50, y: 0 }] });
		expect(shapeToPoints(makeNode("polygon", { width: 30, height: 30, pointCount: 5 }))?.points).toHaveLength(5);
	});

	it("knows which layers can be edited as paths", () => {
		expect(canEditAsPath(makeNode("rect"))).toBe(true);
		expect(canEditAsPath(makeNode("ellipse", { arcSweep: 180 }))).toBe(false);
		expect(canEditAsPath(makeNode("text"))).toBe(false);
		expect(canEditAsPath(makeNode("rect", { sourceId: "x" }))).toBe(false);
	});

	it("adds a point on a segment", () => {
		const seg = nearestSegment(square, true, { x: 5, y: -1 });
		expect(seg).toMatchObject({ index: 0 });
		const r = insertPoint(square, true, seg!.index, seg!.t);
		expect(r.points).toHaveLength(5);
		expect(r.points[r.index]).toEqual({ x: 5, y: 0 });
	});

	it("keeps a curve's shape when adding a point on it", () => {
		const curve = [{ x: 0, y: 0, out: { x: 0, y: 10 } }, { x: 10, y: 0, in: { x: 0, y: 10 } }];
		const before = flattenPath(curve, false, 64);
		const r = insertPoint(curve, false, 0, 0.5);
		expect(r.points[1].x).toBeCloseTo(5);
		expect(r.points[1].y).toBeCloseTo(7.5);
		const after = flattenPath(r.points, false, 64);
		const maxY = (pts: { y: number }[]) => Math.max(...pts.map((p) => p.y));
		expect(maxY(after)).toBeCloseTo(maxY(before), 1);
	});

	it("bends a corner and straightens a curve", () => {
		const bent = toggleBend(square, true, 1);
		expect(bent[1].in && bent[1].out).toBeTruthy();
		expect(toggleBend(bent, true, 1)[1]).toEqual({ x: 10, y: 0 });
	});

	it("cuts a closed path open at a point", () => {
		const [open] = cutAtPoint(square, true, 2);
		expect(open.closed).toBe(false);
		expect(open.points.map((p) => [p.x, p.y])).toEqual([[10, 10], [0, 10], [0, 0], [10, 0], [10, 10]]);
	});

	it("splits an open path in two at a point, and at a segment", () => {
		const line = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }, { x: 15, y: 0 }];
		expect(cutAtPoint(line, false, 1).map((p) => p.points.length)).toEqual([2, 3]);
		expect(cutAtPoint(line, false, 0)).toHaveLength(1);
		expect(cutSegment(line, false, 1).map((p) => p.points.length)).toEqual([2, 2]);
		const [ring] = cutSegment(square, true, 3);
		expect(ring.points.map((p) => [p.x, p.y])).toEqual([[0, 0], [10, 0], [10, 10], [0, 10]]);
	});
});
