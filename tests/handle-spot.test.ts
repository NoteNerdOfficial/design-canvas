import { describe, expect, it } from "vitest";
import { handleSpot } from "../src/engine/handle-spot";

const view = { left: 200, right: 1000 };

describe("handleSpot", () => {
	it("sits right of the selection when there is room", () => {
		expect(handleSpot({ left: 300, right: 500, top: 40 }, view)).toEqual({ x: 510, y: 40 });
	});
	it("stays clear of the right panel when the selection runs under it", () => {
		expect(handleSpot({ left: 300, right: 1200, top: 40 }, view)).toEqual({ x: 968, y: 50 });
	});
	it("moves inside the corner when the selection ends just before the panel", () => {
		expect(handleSpot({ left: 300, right: 990, top: 40 }, view)).toEqual({ x: 956, y: 50 });
	});
	it("goes left of a small selection beside the panel, rather than over it", () => {
		expect(handleSpot({ left: 950, right: 990, top: 40 }, view)).toEqual({ x: 916, y: 40 });
	});
	it("hides when the selection is under a panel", () => {
		expect(handleSpot({ left: 1010, right: 1200, top: 40 }, view)).toBeNull();
		expect(handleSpot({ left: 20, right: 180, top: 40 }, view)).toBeNull();
	});
});
