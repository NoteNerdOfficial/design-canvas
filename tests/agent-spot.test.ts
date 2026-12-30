import { describe, expect, it } from "vitest";
import { agentSpot, awaySpot } from "../src/engine/agent-spot";

describe("where an agent's character stands", () => {
	const work = { x: 0, y: 0, width: 300, height: 400 };
	const view = (x: number, y: number) => ({ x, y, width: 1000, height: 800 });

	it("is by the corner of its work, however the view has moved", () => {
		expect(agentSpot(work, view(-200, -200), 1, null)).toEqual({ x: 24, y: 24 });
		for (const [x, y] of [[3000, 0], [-3000, 0], [0, 3000], [0, -3000]]) expect(agentSpot(work, view(x, y), 1, { x: 24, y: 24 })).toEqual({ x: 24, y: 24 });
		expect(agentSpot(work, view(3000, 0), 1, null)).toEqual({ x: 24, y: 24 });
	});

	it("is on the part in view when its corner isn't, and stays once it is on it", () => {
		const big = { x: 0, y: 0, width: 5000, height: 5000 };
		const there = agentSpot(big, view(2000, 2000), 1, null);
		expect(there).toEqual({ x: 2024, y: 2024 });
		expect(agentSpot(big, view(2600, 2300), 1, there)).toEqual(there);
	});

	it("is always on the work", () => {
		for (const zoom of [0.1, 0.5, 1, 4]) for (let x = -1200; x <= 1200; x += 130) for (let y = -1200; y <= 1200; y += 130) {
			const p = agentSpot(work, view(x, y), zoom, null);
			expect(p.x >= 0 && p.x <= 300 && p.y >= 0 && p.y <= 400).toBe(true);
		}
		const tiny = agentSpot({ x: 10, y: 10, width: 4, height: 4 }, view(0, 0), 1, null);
		expect(tiny).toEqual({ x: 12, y: 12 });
	});
});

describe("the marker for a character out of sight", () => {
	const view = { x: 200, y: 0, width: 1000, height: 800 };
	const size = { width: 100, height: 28 };

	it("isn't there while the character is in view, even partly", () => {
		for (const at of [{ x: 700, y: 400 }, { x: 160, y: 400 }, { x: 1190, y: 790 }]) expect(awaySpot(view, at, size)).toBeNull();
	});

	it("is at the edge on the character's side, inside the view and pointing to it", () => {
		const round = (p: ReturnType<typeof awaySpot>) => p && { x: Math.round(p.x), y: Math.round(p.y), angle: Math.round(p.angle) };
		expect(round(awaySpot(view, { x: 9000, y: 388 }, size))).toEqual({ x: 1138, y: 388, angle: 0 });
		expect(round(awaySpot(view, { x: -9000, y: 388 }, size))).toMatchObject({ x: 262, y: 388 });
		expect(round(awaySpot(view, { x: 700, y: -500 }, size))).toEqual({ x: 700, y: 74, angle: -90 });
		for (let a = 0; a < 360; a += 7) {
			const p = awaySpot(view, { x: 700 + 5000 * Math.cos((a * Math.PI) / 180), y: 400 + 5000 * Math.sin((a * Math.PI) / 180) }, size)!;
			expect(p.x > 261.9 && p.x < 1138.1 && p.y > 73.9 && p.y < 702.1).toBe(true);
		}
	});

	it("still has a place in a view too small for it", () => {
		const p = awaySpot({ x: 0, y: 0, width: 60, height: 60 }, { x: 500, y: 500 }, size)!;
		expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
	});
});
