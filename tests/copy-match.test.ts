import { describe, expect, it } from "vitest";
import { describeFrom, matchPart } from "../src/engine/copy-match";

describe("matching copy to layers", () => {
	const parts = [
		{ from: { link: "Copy", property: "pay label" }, label: "pay label" },
		{ from: { link: "Copy#Hero" }, label: "Hero" },
		{ from: { link: "Copy#^foot-note" }, label: "^foot-note" },
	];
	it("matches layer names loosely", () => {
		expect(matchPart(parts, "Pay Label")?.label).toBe("pay label");
		expect(matchPart(parts, "hero")?.label).toBe("Hero");
		expect(matchPart(parts, "Foot note")?.label).toBe("^foot-note");
		expect(matchPart(parts, "Summary")).toBeUndefined();
	});
	it("describes links briefly", () => {
		expect(describeFrom({ link: "Folder/Copy deck#Hero" })).toBe("Copy deck › Hero");
		expect(describeFrom({ link: "Copy deck", property: "price" })).toBe("Copy deck · price");
		expect(describeFrom({ link: "Copy deck#^tag" })).toBe("Copy deck › tag");
	});
});
