import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { TextMeasurer } from "../src/engine/text";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };

describe("copy names", () => {
	it("numbers copies of top-level frames and keeps names inside frames", () => {
		const ed = new Editor(emptyFile(), measurer);
		const home = ed.createNode("frame", { x: 0, y: 0, width: 100, height: 100 });
		ed.rename(home.id, "Home");
		const card = ed.createNode("rect", { x: 10, y: 10, width: 20, height: 20 }, {}, home.id);
		ed.rename(card.id, "Card");
		ed.select([home.id]);
		ed.duplicateSelection();
		expect(ed.selectedNodes()[0].name).toBe("Home 2");
		ed.duplicateSelection();
		expect(ed.selectedNodes()[0].name).toBe("Home 3");
		// The copy's children keep their names.
		expect(ed.doc.must(ed.selectedNodes()[0].children[0]).name).toBe("Card");
		ed.select([card.id]);
		ed.duplicateSelection();
		expect(ed.selectedNodes()[0].name).toBe("Card");
		// Names with special characters still count up.
		ed.rename(home.id, "Sign in (v1)");
		ed.select([home.id]);
		ed.duplicateSelection();
		expect(ed.selectedNodes()[0].name).toBe("Sign in (v1) 2");
	});
});
