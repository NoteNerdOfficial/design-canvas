import { describe, expect, it } from "vitest";
import { sizedSvg } from "../src/engine/svg-size";

describe("sizedSvg", () => {
	it("adds a size from the viewBox", () => {
		expect(sizedSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 86.3 24.5"><path/></svg>')).toBe('<svg width="86.3" height="24.5" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 86.3 24.5"><path/></svg>');
	});
	it("replaces a lone width so both match", () => {
		expect(sizedSvg('<svg width="100%" viewBox="0,0,10,20"/>')).toBe('<svg width="10" height="20" viewBox="0,0,10,20"/>');
	});
	it("leaves sized or viewBox-less SVGs alone", () => {
		const sized = '<svg width="16" height="16" viewBox="0 0 16 16"/>';
		expect(sizedSvg(sized)).toBe(sized);
		expect(sizedSvg("<svg><path/></svg>")).toBe("<svg><path/></svg>");
	});
});
