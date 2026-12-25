import { describe, expect, it } from "vitest";
import { toCode } from "../src/engine/code";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { featureGroups, readFont } from "../src/engine/font-info";
import { TextMeasurer, layoutText, lineLeft } from "../src/engine/text";
import { casedText, featureCss, sameText, withText } from "../src/engine/text-options";
import type { TextStyle } from "../src/engine/types";

// Every letter is 10 wide.
const measurer: TextMeasurer = { measure: (t) => t.length * 10, baseline: () => 5, capHeight: () => 12 };
const base: TextStyle = { fontFamily: "Inter", fontSize: 20, fontWeight: 400, lineHeight: 30, letterSpacing: 0, align: "left" };
const lay = (text: string, patch: Partial<TextStyle>, width: number | null = 100, height: number | null = null) => layoutText(text, { ...base, ...patch }, measurer, width, height);

describe("text options", () => {
	it("keeps only the options in use, and compares styles whatever their order", () => {
		expect(withText(base, { case: "upper", decoration: undefined, paragraphSpacing: 0, features: {} })).toEqual({ ...base, case: "upper" });
		expect(withText({ ...base, case: "upper" }, { case: null })).toEqual(base);
		expect(withText(base, { maxLines: 0 }).maxLines).toBe(0);
		expect(sameText({ ...base, italic: true, trim: true }, { ...base, trim: true, italic: true })).toBe(true);
		expect(featureCss({ ...base, features: { ss01: 1, 'x"; }': 1 } })).toBe('"ss01" 1');
	});

	it("sets case without changing the words kept", () => {
		expect(casedText("hello big-world", "title")).toBe("Hello Big-World");
		expect(lay("ab", { case: "upper" }).lines[0].text).toBe("AB");
	});

	it("spaces and indents paragraphs", () => {
		const l = lay("aa\nbb", { paragraphSpacing: 8, paragraphIndent: 15 });
		expect(l.lines.map((x) => [x.y, x.x])).toEqual([[0, 15], [38, 15]]);
		expect(l.height).toBe(68);
	});

	it("numbers list items and indents every line of them", () => {
		const l = lay("aaaa bbbb\ncc", { list: "number" });
		expect(l.lines.map((x) => [x.text, x.marker, x.x])).toEqual([["aaaa", "1.", 30], ["bbbb", undefined, 30], ["cc", "2.", 30]]);
	});

	it("cuts text off after a number of lines, or at the box", () => {
		expect(lay("aaaaaaaa bbbb cccc", { maxLines: 1 }, 80).lines.map((x) => x.text)).toEqual(["aaaaaaa…"]);
		expect(lay("aaaa bbbb cccc", { maxLines: 0 }, 60, 65).lines.map((x) => x.text)).toEqual(["aaaa", "bbbb…"]);
		expect(lay("aaaa", { maxLines: 2 }).lines[0].text).toBe("aaaa");
	});

	it("justifies all but a paragraph's last line", () => {
		const l = lay("aa bb cc dd", { align: "justify" }, 100);
		expect(l.lines[0]).toMatchObject({ text: "aa bb cc", space: 10 });
		expect(l.lines[1].space).toBeUndefined();
	});

	it("evens out lines when balanced", () => {
		expect(lay("aa bb cc dd", {}, 85).lines.map((x) => x.text)).toEqual(["aa bb cc", "dd"]);
		expect(lay("aa bb cc dd", { balance: true }, 85).lines.map((x) => x.text)).toEqual(["aa bb", "cc dd"]);
	});

	it("trims to the capitals and the baseline", () => {
		const l = lay("aa", { trim: true });
		expect(l.lines[0].y).toBe(-8);
		expect(l.height).toBe(12);
	});

	it("finds a line's left end for each alignment", () => {
		const line = lay("aa", {}).lines[0];
		expect([lineLeft(line, base, 100), lineLeft(line, { ...base, align: "center" }, 100), lineLeft(line, { ...base, align: "right" }, 100)]).toEqual([0, 40, 80]);
	});

	it("writes them as CSS, with list items of their own", () => {
		const ed = new Editor(emptyFile(), measurer);
		const t = ed.createNode("text", { x: 0, y: 0, width: 100, height: 60 }, { text: "one\ntwo", textStyle: { ...base, list: "bullet", decoration: "underline", features: { tnum: 1 } } });
		const { css, markup: html } = toCode(ed.doc, t.id);
		expect(css).toContain("text-decoration: underline;");
		expect(css).toContain('font-feature-settings: "tnum" 1;');
		expect(html.match(/display: list-item/g)).toHaveLength(2);
	});
});

/** A tiny font file: names, two substitution features and one axis. */
function font(): Uint8Array {
	const u16 = (...v: number[]) => v.flatMap((x) => [(x >> 8) & 255, x & 255]);
	const u32 = (...v: number[]) => v.flatMap((x) => [(x >>> 24) & 255, (x >> 16) & 255, (x >> 8) & 255, x & 255]);
	const str = (s: string) => [...s].map((c) => c.charCodeAt(0));
	const wide = (s: string) => str(s).flatMap((c) => [0, c]);
	const strings = ["Tester", "Open digits", "Slant"];
	let at = 0;
	const records = strings.flatMap((s, i) => {
		const r = u16(3, 1, 0x409, [1, 256, 257][i], s.length * 2, at);
		at += s.length * 2;
		return r;
	});
	const name = [...u16(0, 3, 6 + 36), ...records, ...strings.flatMap(wide)];
	// Feature list at 10: ss01 with a named parameter block, then zero.
	const gsub = [...u16(1, 0, 0, 10, 0), ...u16(2), ...str("ss01"), ...u16(14), ...str("zero"), ...u16(22), ...u16(4, 0), ...u16(0, 256), ...u16(0, 0)];
	const fvar = [...u16(1, 0, 16, 2, 1, 20, 0, 0), ...str("slnt"), ...u32(-10 * 65536, 0, 0), ...u16(0, 257)];
	const tables: [string, number[]][] = [["GSUB", gsub], ["fvar", fvar], ["name", name]];
	let offset = 12 + tables.length * 16;
	const dir: number[] = [];
	const body: number[] = [];
	for (const [tag, data] of tables) {
		dir.push(...str(tag), ...u32(0, offset, data.length));
		body.push(...data);
		offset += data.length;
	}
	return new Uint8Array([...u32(0x00010000), ...u16(tables.length, 0, 0, 0), ...dir, ...body]);
}

describe("font files", () => {
	it("reads the family, named features and axes", () => {
		const info = readFont(font())!;
		expect(info.family).toBe("Tester");
		expect([...info.features]).toEqual([["ss01", "Open digits"], ["zero", ""]]);
		expect(info.axes).toEqual([{ tag: "slnt", name: "Slant", min: -10, def: 0, max: 0 }]);
		expect(featureGroups(info).map((g) => [g.title, g.items.map((i) => i.label)])).toEqual([["Numbers", ["Slashed zero"]], ["Stylistic sets", ["Open digits"]]]);
	});

	it("gives nothing for a file that isn't a font", () => {
		expect(readFont(new Uint8Array([1, 2, 3]))).toBeNull();
		expect(readFont(font().slice(0, 70))).toBeNull();
	});
});
