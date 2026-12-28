import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { dropPiece } from "../src/engine/flow-kit";

describe("the note chip", () => {
	it("shows on a linked layer under the pointer, and leaves a selected one to the note button", () => {
		const ed = new Editor(emptyFile(), { measure: (t: string, s: { fontSize: number }) => t.length * s.fontSize * 0.5 });
		dropPiece(ed, "button", { x: 0, y: 0 });
		const id = ed.page.children[0];
		ed.select([id]);
		ed.addLink("Brief");
		ed.select([]);
		expect(ed.linkBadgeRect(id)).toBeNull();
		ed.hover = id;
		const r = ed.linkBadgeRect(id) ?? { x: NaN, y: NaN };
		expect(r.x).not.toBeNaN();
		expect(ed.linkBadgeAt({ x: r.x + 5, y: r.y + 5 })).toBe(id);
		ed.select([id]);
		expect(ed.linkBadgeRect(id)).toBeNull();
		expect(ed.linkBadgeAt({ x: r.x + 5, y: r.y + 5 })).toBeNull();
	});
});
