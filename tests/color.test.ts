import { describe, expect, it } from "vitest";
import { hexToHsv, hsvToHex, topColors } from "../src/engine/color";

describe("colour conversions", () => {
	it("round-trips hex through HSV", () => {
		for (const hex of ["#000000", "#ffffff", "#ff0000", "#6d4aff", "#22d3ee", "#7f7f7f", "#123456"]) expect(hsvToHex(hexToHsv(hex))).toBe(hex);
		expect(hexToHsv("#ff0000")).toEqual({ h: 0, s: 1, v: 1 });
		expect(hexToHsv("#00ff00").h).toBe(120);
	});
	it("ranks the colours used most", () => {
		expect(topColors(["#FFF000", "#000000", "#fff000", "nope", "#000000", "#000000"])).toEqual(["#000000", "#fff000"]);
	});
});
