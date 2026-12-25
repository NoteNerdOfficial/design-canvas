import { describe, expect, it } from "vitest";
import { INSPECT_PREFIX, readInspectMessage } from "../src/capture/inspector";

const say = (m: unknown) => readInspectMessage(INSPECT_PREFIX + JSON.stringify(m));

describe("messages from the page inspector", () => {
	it("reads a chosen element with its details", () => {
		const picked = { label: "h1.title", w: 710, h: 52, facts: [{ label: "Colour", value: "#111111", swatch: "rgb(17, 17, 17)" }, { label: "Padding", value: "8 16" }], hasParent: true };
		expect(say({ picked })).toEqual({ picked });
		expect(say({ changed: picked })).toEqual({ changed: picked });
		expect(say({ stopped: true })).toEqual({ stopped: true });
	});

	it("ignores what isn't the inspector's", () => {
		expect(readInspectMessage("hello")).toBeNull();
		expect(readInspectMessage(INSPECT_PREFIX + "{oops")).toBeNull();
		expect(say(null)).toBeNull();
		expect(say({ picked: { w: 1 } })).toBeNull();
	});

	it("keeps only safe parts of a message the page wrote itself", () => {
		const m = say({ picked: { label: "x".repeat(5000), w: "wide", h: 10.6, facts: [null, { label: "Colour", value: "red", swatch: "url(https://example.com/a.png)" }, ...Array(50).fill({ label: "A", value: "b" })] } });
		if (!m || !("picked" in m)) throw new Error("not read");
		expect(m.picked.label.length).toBe(200);
		expect(m.picked).toMatchObject({ w: 0, h: 11, hasParent: false });
		expect(m.picked.facts[0]).toEqual({ label: "Colour", value: "red" });
		expect(m.picked.facts.length).toBeLessThanOrEqual(20);
	});
});
