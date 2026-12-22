import { describe, expect, it } from "vitest";
import { DOWNLOADABLE_SETS, downloadedSvg, packSet } from "../src/view/icon-sets";
import { parseIconSvg } from "../src/engine/icons";

const raw = {
	prefix: "x",
	width: 24,
	height: 24,
	icons: {
		home: { body: '<g fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12l9-9l9 9"/></g>' },
		wide: { body: '<path fill="currentColor" d="M0 0h32v16H0z"/>', width: 32, height: 16 },
		gone: { body: "<path d='M0 0'/>", hidden: true },
	},
	aliases: { house: { parent: "home" }, "home-flipped": { parent: "home", hFlip: true } },
};

describe("downloaded icon sets", () => {
	it("packs a set, keeping sizes and plain aliases", () => {
		const s = packSet(DOWNLOADABLE_SETS[0], raw);
		expect(Object.keys(s.icons).sort()).toEqual(["home", "house", "wide"]);
		expect(s.icons.wide).toEqual(['<path fill="currentColor" d="M0 0h32v16H0z"/>', 32, 16]);
	});

	it("turns icons back into SVG the canvas can draw", () => {
		const s = packSet(DOWNLOADABLE_SETS[0], raw);
		const d = parseIconSvg(downloadedSvg(s, "house") ?? "");
		expect(d.box).toEqual([0, 0, 24, 24]);
		expect(d.shapes[0]).toMatchObject({ stroked: true, filled: false, width: 2 });
		expect(parseIconSvg(downloadedSvg(s, "wide") ?? "").box).toEqual([0, 0, 32, 16]);
		expect(downloadedSvg(s, "nope")).toBeNull();
	});

	it("refuses something that isn't a set", () => {
		expect(() => packSet(DOWNLOADABLE_SETS[0], { hello: 1 })).toThrow();
	});
});
