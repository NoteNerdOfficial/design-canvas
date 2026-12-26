import { describe, expect, it } from "vitest";
import { ZOOM_MIN, atRest, maxZoom, wheelFactor, zoomAt } from "../src/engine/zoom";

const REST = { s: 1, x: 0, y: 0 };

describe("zoom", () => {
	it("keeps the point under the cursor in place", () => {
		const start = { s: 1.5, x: -40, y: 12 };
		const v = zoomAt(start, 2, 200, 90, 8);
		// The same spot of the picture, before and after.
		expect((200 - v.x) / v.s).toBeCloseTo((200 - start.x) / start.s);
		expect((90 - v.y) / v.s).toBeCloseTo((90 - start.y) / start.s);
	});

	it("stops at its limits without drifting", () => {
		const far = zoomAt(REST, 100, 50, 50, 8);
		expect(far.s).toBe(8);
		expect(zoomAt(far, 2, 10, 10, 8)).toEqual(far);
		expect(zoomAt(REST, 0.01, 0, 0, 8).s).toBe(ZOOM_MIN);
	});

	it("reaches past life size however small the design is shown", () => {
		expect(maxZoom(0.05)).toBe(80);
		expect(maxZoom(1)).toBe(8);
	});

	it("reads the wheel, capped to a notch", () => {
		expect(wheelFactor(-100, 0)).toBeCloseTo(1.284, 2);
		expect(wheelFactor(-1000, 0)).toBe(wheelFactor(-50, 0));
		expect(wheelFactor(3, 1)).toBeLessThan(1);
	});

	it("knows when nothing has moved", () => {
		expect(atRest(REST)).toBe(true);
		expect(atRest({ s: 1, x: 3, y: 0 })).toBe(false);
	});
});
