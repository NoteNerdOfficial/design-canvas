import { describe, expect, it } from "vitest";
import { fileUrl, normalizeUrl } from "../src/engine/capture-address";

describe("capture addresses", () => {
	it("keeps web addresses, https by default", () => {
		expect(normalizeUrl("example.com")).toBe("https://example.com/");
		expect(normalizeUrl("http://example.com/a")).toBe("http://example.com/a");
	});

	it("serves local and network servers over http, ports included", () => {
		expect(normalizeUrl("localhost:3000")).toBe("http://localhost:3000/");
		expect(normalizeUrl(":5173")).toBe("http://localhost:5173/");
		expect(normalizeUrl("8080")).toBe("http://localhost:8080/");
		expect(normalizeUrl(":3000/about?x=1")).toBe("http://localhost:3000/about?x=1");
		expect(normalizeUrl("192.168.1.20:5173/app")).toBe("http://192.168.1.20:5173/app");
		expect(normalizeUrl("mybox.local:8080")).toBe("http://mybox.local:8080/");
		expect(normalizeUrl("10.0.0.5")).toBe("http://10.0.0.5/");
	});

	it("turns paths into file links", () => {
		expect(normalizeUrl("/srv/site/index.html")).toBe("file:///srv/site/index.html");
		expect(normalizeUrl('"/srv/my site/a#b.html"')).toBe("file:///srv/my%20site/a%23b.html");
		expect(normalizeUrl("~/site/index.html", "/home/me")).toBe("file:///home/me/site/index.html");
		expect(normalizeUrl("C:\\site\\index.html")).toBe("file:///C:/site/index.html");
		expect(normalizeUrl("file:///tmp/x.html")).toBe("file:///tmp/x.html");
		expect(fileUrl("/a b/c.html")).toBe("file:///a%20b/c.html");
	});

	it("refuses other schemes and empty input", () => {
		expect(() => normalizeUrl("javascript:alert(1)")).toThrow();
		expect(() => normalizeUrl("ftp://x")).toThrow();
		expect(() => normalizeUrl("  ")).toThrow();
		expect(() => normalizeUrl("~/x.html")).toThrow();
	});
});
