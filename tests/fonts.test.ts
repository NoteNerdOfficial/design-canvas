import { describe, expect, it } from "vitest";
import { fallbackFonts, fontString } from "../src/engine/text";

describe("font fallbacks", () => {
	it("keeps a missing font's kind", () => {
		expect(fallbackFonts("JetBrains Mono")).toContain("monospace");
		expect(fallbackFonts("Fira Code")).toContain("monospace");
		expect(fallbackFonts("Playfair Display")).toContain("serif");
		expect(fallbackFonts("Source Serif 4")).toContain("serif");
		expect(fallbackFonts("IBM Plex Sans")).toBe("system-ui, sans-serif");
		expect(fallbackFonts("Inter")).toBe("system-ui, sans-serif");
	});

	it("names the font first", () => {
		const s = fontString({ fontFamily: "JetBrains Mono", fontSize: 13, fontWeight: 400, lineHeight: null, letterSpacing: 0, align: "left" });
		expect(s).toBe('400 13px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace');
	});
});
