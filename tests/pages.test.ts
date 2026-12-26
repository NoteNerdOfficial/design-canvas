import { describe, expect, it } from "vitest";
import { applyAgentOps } from "../src/engine/agent";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { TextMeasurer } from "../src/engine/text";
import { collections } from "../src/engine/variables";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };

function editor() {
	const ed = new Editor(emptyFile(), measurer);
	ed.createNode("rect", { x: 0, y: 0, width: 50, height: 50 });
	return ed;
}

describe("pages", () => {
	it("adds a page after the current one and shows it", () => {
		const ed = editor();
		const first = ed.pageId;
		const id = ed.addPage();
		expect(ed.doc.pages).toEqual([first, id]);
		expect(ed.pageId).toBe(id);
		expect(ed.page.name).toBe("Page 2");
		expect(ed.page.children).toHaveLength(0);
		ed.showPage(first);
		expect(ed.page.children).toHaveLength(1);
	});

	it("stops a glide when the page changes or the view is moved", () => {
		const ed = editor();
		const first = ed.pageId;
		const second = ed.addPage();
		ed.showPage(first);
		// Frames run by hand; a cancelled one never runs.
		const queue = new Map<number, (now: number) => void>();
		let next = 1;
		const clock = { request: (cb: (now: number) => void) => (queue.set(next, cb), next++), cancel: (id: number) => void queue.delete(id) };
		const run = (now: number) => {
			const due = [...queue.values()];
			queue.clear();
			for (const cb of due) cb(now);
		};
		const box = { x: 2000, y: 2000, width: 50, height: 50 };
		ed.glideToRect(box, 64, 1, clock);
		run(0);
		run(100);
		ed.showPage(second);
		const there = { ...ed.camera };
		run(400);
		expect(ed.camera).toEqual(there);
		ed.glideToRect(box, 64, 1, clock);
		run(0);
		ed.setCamera({ x: 1, y: 2, zoom: 1 });
		run(400);
		expect(ed.camera).toEqual({ x: 1, y: 2, zoom: 1 });
		// Left alone, it arrives.
		ed.glideToRect(box, 64, 1, clock);
		run(0);
		run(400);
		expect(ed.camera).toEqual(ed.cameraFor(box, 64, 1));
	});

	it("undo and redo bring pages back and away, and show the page they touch", () => {
		const ed = editor();
		const first = ed.pageId;
		const id = ed.addPage("Flows");
		ed.createNode("ellipse", { x: 0, y: 0, width: 10, height: 10 });
		ed.showPage(first);
		ed.undo(); // the ellipse, on Flows
		expect(ed.pageId).toBe(id);
		ed.undo(); // the page itself
		expect(ed.doc.pages).toEqual([first]);
		expect(ed.pageId).toBe(first);
		ed.redo();
		expect(ed.doc.pages).toEqual([first, id]);
		expect(ed.doc.must(id).name).toBe("Flows");
	});

	it("renames, reorders and deletes pages, keeping variables on the first page", () => {
		const ed = editor();
		const first = ed.pageId;
		applyAgentOps(ed, [{ op: "add_variable", type: "color", name: "accent", values: { Light: "#7c5cff" } }]);
		const second = ed.addPage();
		ed.renamePage(second, "Flows");
		expect(ed.doc.must(second).name).toBe("Flows");
		ed.movePage(second, 0);
		expect(ed.doc.pages).toEqual([second, first]);
		expect(collections(ed.doc)[0].variables[0].name).toBe("accent");
		ed.deletePage(second);
		expect(ed.doc.pages).toEqual([first]);
		expect(collections(ed.doc)[0].variables[0].name).toBe("accent");
		ed.deletePage(first); // the last page stays
		expect(ed.doc.pages).toEqual([first]);
		ed.undo();
		expect(ed.doc.pages).toEqual([second, first]);
		expect(ed.doc.must(second).name).toBe("Flows");
	});

	it("duplicates a page with its components, and instances point at the copies", () => {
		const ed = new Editor(emptyFile(), measurer);
		const r = applyAgentOps(ed, [
			{ op: "create", type: "frame", ref: "card", props: { name: "Card", width: 100, height: 60 } },
			{ op: "create_component", id: "$card" },
			{ op: "create_instance", main: "$card", x: 200, y: 0, ref: "copy" },
		]);
		const id = ed.duplicatePage(ed.pageId) as string;
		expect(ed.pageId).toBe(id);
		expect(ed.page.name).toBe("Page 1 copy");
		const [main, inst] = ed.page.children.map((c) => ed.doc.must(c));
		expect(main.isComponent).toBe(true);
		expect(main.id).not.toBe(r.created.card);
		expect(inst.instanceOf).toBe(main.id);
	});

	it("keeps a page's view when switching away and back", () => {
		const ed = editor();
		const first = ed.pageId;
		ed.setCamera({ x: 123, y: 45, zoom: 2 });
		ed.addPage();
		ed.showPage(first);
		expect(ed.camera).toEqual({ x: 123, y: 45, zoom: 2 });
	});
});

describe("pages for agents", () => {
	it("renames a page and sets its background, and nothing else", () => {
		const ed = new Editor(emptyFile(), measurer);
		const page = ed.pageId;
		applyAgentOps(ed, [{ op: "update", id: page, props: { name: "  Checkout  ", fill: "#f4f4f6" } }]);
		expect(ed.page.name).toBe("Checkout");
		expect(ed.page.fills[0]).toMatchObject({ type: "solid", color: "#f4f4f6" });
		expect(() => applyAgentOps(ed, [{ op: "update", id: page, props: { x: 10 } }])).toThrow(/only name, fill or fills/);
		expect(() => applyAgentOps(ed, [{ op: "update", id: page, props: { name: " " } }])).toThrow(/needs a name/);
		ed.undo();
		expect(ed.page.name).toBe("Page 1");
	});
});
