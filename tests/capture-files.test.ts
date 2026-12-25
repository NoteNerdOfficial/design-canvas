import { describe, expect, it } from "vitest";
import { assetName, captureFolderFor, freeName, siteFolder } from "../src/engine/capture-files";

describe("captured image files", () => {
	it("keeps a folder per site", () => {
		expect(siteFolder("https://www.example.com/pricing?x=1")).toBe("example.com");
		expect(siteFolder("http://localhost:3000/")).toBe("localhost-3000");
		expect(siteFolder("file:///home/me/My%20site/landing.v2.html")).toBe("landing.v2");
		expect(siteFolder("file:///home/me/.html")).toBe("page");
		expect(siteFolder("nonsense")).toBe("page");
	});

	it("names a picture by its own file, or its label when that says nothing", () => {
		const url = (value: string, label?: string) => assetName({ kind: "url", value, label });
		expect(url("https://example.com/img/hero-team.jpg?w=800", "Our team")).toBe("hero-team");
		expect(url("https://example.com/_next/image?url=%2Fpics%2Foffice%20view.png&w=640")).toBe("office view");
		expect(url("https://example.com/i/aB3kd92JdKqLmN0pQr.jpg", "Our Team")).toBe("our-team");
		expect(url("https://example.com/i/0f8fad5bd9cb469fa165.png")).toBe("0f8fad5bd9cb469fa165");
		expect(url("https://example.com/internationalisation-guide.png", "x")).toBe("internationalisation-guide");
		expect(url("data:image/png;base64,AAAA")).toBe("image");
		expect(url("https://example.com/..%2F..%2Fsecret.png")).toBe("secret");
		expect(url("https://example.com/con.png")).toBe("con-file");
	});

	it("reads the capture folder setting for a design", () => {
		const at = (t: string, design = "Work/Designs/App v1.2.design") => captureFolderFor(t, design, "example.com");
		expect(at("Captures/{{site}}")).toBe("Work/Designs/Captures/example.com");
		expect(at("")).toBe("Work/Designs/Captures/example.com");
		expect(at("{{design}} assets")).toBe("Work/Designs/App v1.2 assets");
		expect(at("../assets/")).toBe("Work/assets");
		expect(at("/Assets/{{ Site }}")).toBe("Assets/example.com");
		expect(at("/")).toBe("");
		expect(at("Captures", "App.design")).toBe("Captures");
		expect(() => at("../../../x")).toThrow(/outside the vault/);
		expect(() => at("/.hidden")).toThrow(/dot/);
		expect(() => at("a:b")).toThrow(/a:b/);
	});

	it("names an icon by its label", () => {
		expect(assetName({ kind: "svg", value: "<svg/>", label: "Open menu" })).toBe("open-menu");
		expect(assetName({ kind: "svg", value: "<svg/>", label: "  /: " })).toBe("icon");
	});

	it("finds a free name whatever the case", () => {
		expect(freeName("hero", "jpg", new Set())).toBe("hero.jpg");
		expect(freeName("Hero", "jpg", new Set(["hero.jpg", "hero-2.jpg"]))).toBe("Hero-3.jpg");
		expect(freeName("icon", "svg", new Set(["icon-1.svg"]))).toBe("icon-2.svg");
	});
});
