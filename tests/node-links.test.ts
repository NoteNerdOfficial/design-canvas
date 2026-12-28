import { describe, expect, it } from "vitest";
import { applyAgentOps } from "../src/engine/agent";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { linksOf, setLinks } from "../src/engine/node-links";
import { linkTitle } from "../src/engine/references";

const setup = () => {
	const ed = new Editor(emptyFile(), { measure: (t: string) => t.length * 10 });
	const make = (props = {}) => ed.createNode("rect", { x: 0, y: 0, width: 10, height: 10 }, props).id;
	return { ed, make, links: (id: string) => linksOf(ed.doc.must(id)) };
};

describe("a layer's links", () => {
	it("can be several, added and removed one at a time", () => {
		const { ed, make, links } = setup();
		const id = make({ link: "Brief" });
		ed.select([id]);
		ed.addLink("Research");
		ed.addLink("Spec#Buttons");
		ed.addLink("Research");
		expect(links(id)).toEqual(["Brief", "Research", "Spec#Buttons"]);
		// Taking the first away moves the next one up.
		ed.removeLink("Brief");
		expect(ed.doc.must(id)).toMatchObject({ link: "Research", links: ["Spec#Buttons"] });
		ed.removeLink("Research");
		expect(ed.doc.must(id).links).toBeUndefined();
		ed.undo();
		expect(links(id)).toEqual(["Research", "Spec#Buttons"]);
	});

	it("keep what each layer had when one is added to a mixed selection", () => {
		const { ed, make, links } = setup();
		const [a, b] = [make({ link: "A" }), make()];
		ed.select([a, b]);
		ed.addLink("Brief");
		expect([links(a), links(b)]).toEqual([["A", "Brief"], ["Brief"]]);
	});

	it("all follow a note that is renamed", () => {
		const { ed, make, links } = setup();
		const id = make({ link: "Brief", links: ["Old#Part", "Old"] });
		ed.applyReferenceFix({ image: () => null, link: (l) => (l.startsWith("Old") ? l.replace("Old", "New") : null) });
		expect(links(id)).toEqual(["Brief", "New#Part", "New"]);
	});

	it("are one or a list for agents", () => {
		const { ed, make, links } = setup();
		const id = make();
		const set = (link: unknown) => applyAgentOps(ed, [{ op: "update", id, props: { link: link as never } }]);
		set(["Brief", "Spec"]);
		expect(links(id)).toEqual(["Brief", "Spec"]);
		set("Only");
		expect(links(id)).toEqual(["Only"]);
		expect(() => set([1])).toThrow(/link text/);
		set(null);
		expect(ed.doc.must(id).link).toBeUndefined();
	});

	it("read as names", () => {
		expect(linkTitle("Folder/Brief#Goals")).toBe("Brief › Goals");
		expect(linkTitle("https://www.example.com/a/")).toBe("example.com/a");
		const n = {} as Parameters<typeof setLinks>[0];
		setLinks(n, [" A ", "", "A"]);
		expect(n).toEqual({ link: "A" });
	});
});
