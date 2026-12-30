import { describe, expect, it } from "vitest";
import { bentRoute } from "../src/engine/flow-bends";
import { crosses, sidePoint } from "../src/engine/flow-route";
import { steer } from "../src/engine/flow-steer";
import type { Point, Rect } from "../src/engine/geometry";
import type { JoinSide } from "../src/engine/types";

const SIDES: JoinSide[] = ["top", "right", "bottom", "left"];
const LEVEL = (s: JoinSide) => s === "left" || s === "right";
/** The same numbers every time. */
const dice = (seed: number) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const rightAngled = (p: Point[]) => p.every((q, i) => !i || Math.min(Math.abs(q.x - p[i - 1].x), Math.abs(q.y - p[i - 1].y)) < 0.01);
const apart = (r: Rect, all: Rect[], by: number) => all.every((q) => r.x > q.x + q.width + by || r.x + r.width + by < q.x || r.y > q.y + q.height + by || r.y + r.height + by < q.y);
const scatter = (roll: () => number, count: number, by: number) => {
	const all: Rect[] = [];
	for (let i = 0; i < 4000 && all.length < count; i++) {
		const r = { x: Math.round(roll() * 4000), y: Math.round(roll() * 3000), width: 100 + Math.round(roll() * 300), height: 80 + Math.round(roll() * 400) };
		if (apart(r, all, by)) all.push(r);
	}
	return all;
};

describe("connectors that steer themselves", () => {
	it("never run through a box while there is a way round", () => {
		const roll = dice(7);
		for (let k = 0; k < 60; k++) {
			const [a, b, ...others] = scatter(roll, 3 + Math.floor(roll() * 30), 24);
			const at = { fromSide: roll() < 0.5 ? SIDES[Math.floor(roll() * 4)] : undefined, toSide: roll() < 0.5 ? SIDES[Math.floor(roll() * 4)] : undefined };
			const p = steer(a, b, at, others);
			expect(rightAngled(p)).toBe(true);
			for (let i = 1; i < p.length; i++) for (const r of [a, b, ...others]) expect(crosses(p[i - 1], p[i], r)).toBe(false);
			if (at.fromSide) expect(p[0]).toEqual(sidePoint(a, at.fromSide));
			if (at.toSide) expect(p.at(-1)).toEqual(sidePoint(b, at.toSide));
		}
	});

	it("still give a line when boxes overlap, touch or cover an end", () => {
		const a = { x: 0, y: 0, width: 100, height: 100 };
		for (const b of [{ ...a }, { ...a, x: 50 }, { ...a, x: 100 }, { ...a, x: 101 }, { ...a, y: 100 }]) {
			const p = steer(a, b, {}, [{ x: 90, y: -20, width: 60, height: 60 }]);
			expect(p.length).toBeGreaterThan(1);
			expect(p.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y))).toBe(true);
			expect(rightAngled(p)).toBe(true);
		}
	});

	it("pass the places they are led through", () => {
		const roll = dice(11);
		for (let k = 0; k < 30; k++) {
			const [a, b, ...others] = scatter(roll, 20, 40);
			const via = [0, 1].map(() => ({ x: Math.round(roll() * 4000), y: Math.round(roll() * 3000), axis: roll() < 0.5 ? ("x" as const) : ("y" as const) }));
			const p = steer(a, b, { via }, others);
			expect(rightAngled(p)).toBe(true);
			for (const v of via.filter((v) => ![a, b, ...others].some((r) => crosses(v, v, r)))) expect(p.some((q, i) => i > 0 && Math.min(q.x, p[i - 1].x) <= v.x && Math.max(q.x, p[i - 1].x) >= v.x && Math.min(q.y, p[i - 1].y) <= v.y && Math.max(q.y, p[i - 1].y) >= v.y)).toBe(true);
		}
	});

	it("pass over a place that something covers", () => {
		const [a, b] = [{ x: 0, y: 0, width: 100, height: 100 }, { x: 800, y: 0, width: 100, height: 100 }];
		const at = { via: [{ x: 450, y: 300, axis: "y" as const }] };
		const cover = { x: 350, y: 200, width: 200, height: 200 };
		expect(steer(a, b, at, []).some((p) => p.y === 300)).toBe(true);
		expect(steer(a, b, at, [cover])).toEqual(steer(a, b, {}, [cover]));
	});

	it("keep up with a drag on a page of many frames", () => {
		const all = scatter(dice(3), 120, 24);
		expect(all.length).toBeGreaterThan(50);
		const t = performance.now();
		for (let k = 0; k < 10; k++) steer(all[k], all[all.length - 1 - k], {}, all);
		expect((performance.now() - t) / 10).toBeLessThan(150);
	});
});

describe("connectors bent by hand", () => {
	it("leave and arrive the right way wherever their layers go", () => {
		const roll = dice(5);
		for (let k = 0; k < 3000; k++) {
			const box = (): Rect => ({ x: Math.round(roll() * 1000), y: Math.round(roll() * 1000), width: 100, height: 60 });
			const [a, b] = [box(), box()];
			const [from, to] = [SIDES[Math.floor(roll() * 4)], SIDES[Math.floor(roll() * 4)]];
			const count = (LEVEL(from) === LEVEL(to) ? 1 : 0) + 2 * Math.floor(roll() * 3);
			const p = bentRoute(a, b, { from, to, runs: Array.from({ length: count }, () => Math.round(roll() * 1000)) });
			expect(rightAngled(p)).toBe(true);
			expect(p[0]).toEqual(sidePoint(a, from));
			expect(p.at(-1)).toEqual(sidePoint(b, to));
			if (!apart(a, [b], 60)) continue;
			const way = (s: JoinSide, q: Point, r: Point) => (s === "right" ? r.x - q.x : s === "left" ? q.x - r.x : s === "bottom" ? r.y - q.y : q.y - r.y);
			expect(way(from, p[0], p[1])).toBeGreaterThan(0);
			expect(way(to, p.at(-1)!, p.at(-2)!)).toBeGreaterThan(0);
		}
	});
});
