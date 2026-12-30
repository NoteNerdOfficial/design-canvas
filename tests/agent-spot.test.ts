import { describe, expect, it } from "vitest";
import { agentSpot } from "../src/engine/agent-spot";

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
