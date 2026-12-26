import { describe, expect, it } from "vitest";
import { isNewer } from "../src/engine/version";

describe("isNewer", () => {
	it("compares by number, not by letter", () => {
		expect(isNewer("0.10.0", "0.9.9")).toBe(true);
		expect(isNewer("1.0.0", "0.9.9")).toBe(true);
		expect(isNewer("0.6.1", "0.6.0")).toBe(true);
		expect(isNewer("0.6.0", "0.6.0")).toBe(false);
		expect(isNewer("0.5.9", "0.6.0")).toBe(false);
	});
	it("ignores what isn't a release", () => {
		for (const v of ["", "v0.7.0", "0.7.0-beta", "latest"]) expect(isNewer(v, "0.6.0")).toBe(false);
	});
});
