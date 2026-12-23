import { describe, expect, it } from "vitest";
import { inflateSync } from "node:zlib";
import { buildPdf, deflate, splitRgba } from "../src/engine/pdf";

const text = (b: Uint8Array) => Buffer.from(b).toString("latin1");

describe("pdf", () => {
	it("splits pixels and drops an all-opaque alpha", () => {
		const opaque = splitRgba(new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]));
		expect([...opaque.rgb]).toEqual([1, 2, 3, 4, 5, 6]);
		expect(opaque.alpha).toBeNull();
		const clear = splitRgba(new Uint8Array([1, 2, 3, 128]));
		expect([...(clear.alpha ?? [])]).toEqual([128]);
	});

	it("writes a page per picture with a valid cross-reference table", async () => {
		const px = splitRgba(new Uint8Array([255, 0, 0, 255, 0, 255, 0, 0]));
		const rgb = await deflate(px.rgb);
		const alpha = await deflate(px.alpha!);
		const pdf = buildPdf(
			[
				{ width: 72, height: 36, pixelWidth: 2, pixelHeight: 1, rgb, alpha },
				{ width: 100, height: 50, pixelWidth: 2, pixelHeight: 1, rgb },
			],
			{ title: "Café deck" },
		);
		const s = text(pdf);
		expect(s.startsWith("%PDF-1.4")).toBe(true);
		expect(s.trimEnd().endsWith("%%EOF")).toBe(true);
		expect(s).toContain("/Count 2");
		expect(s).toContain("/MediaBox [0 0 72 36]");
		expect((s.match(/\/SMask/g) ?? []).length).toBe(1);
		// The title isn't ASCII, so it is stored as UTF-16.
		expect(s).toContain("/Title <FEFF");

		// Every xref entry points at the start of its object.
		const xrefAt = Number(/startxref\n(\d+)/.exec(s)![1]);
		expect(s.slice(xrefAt, xrefAt + 4)).toBe("xref");
		const rows = s.slice(xrefAt).split("\n").slice(3);
		const size = Number(/\/Size (\d+)/.exec(s)![1]);
		for (let id = 1; id < size; id++) {
			const off = Number(rows[id - 1].slice(0, 10));
			expect(s.slice(off, off + `${id} 0 obj`.length)).toBe(`${id} 0 obj`);
		}

		// The picture data round-trips.
		expect([...inflateSync(Buffer.from(rgb))]).toEqual([255, 0, 0, 0, 255, 0]);
	});

	it("refuses an empty document", () => {
		expect(() => buildPdf([])).toThrow();
	});
});
