import { App, Modal } from "obsidian";
import type { Editor } from "../engine/editor";
import { flowFrames, topFrameOf } from "../engine/prototype";
import { readingOrder, renameAll, type RenameOptions } from "../engine/rename";

/** Renames several layers at once, with a live preview of the new names. */
export class RenameLayersModal extends Modal {
	private opts: RenameOptions = { pattern: "", find: "", replace: "", start: 1 };

	constructor(app: App, private readonly editor: Editor, private readonly ids: string[]) {
		super(app);
	}

	/** The layers in reading order, so numbers run the way they are seen. */
	private ordered(): { id: string; name: string }[] {
		const doc = this.editor.doc;
		const items = this.ids.filter((id) => doc.get(id)).map((id) => ({ id, name: doc.must(id).name, ...doc.worldBounds(id) }));
		// Frame by frame, in the frames' own reading order, then within each frame.
		const page = doc.pageOf(this.ids[0])?.id;
		const frames = page ? flowFrames(doc, page) : [];
		const rank = (id: string) => {
			const i = frames.indexOf(topFrameOf(doc, id) ?? "");
			return i < 0 ? frames.length : i;
		};
		return readingOrder(items).sort((a, b) => rank(a.id) - rank(b.id));
	}

	onOpen(): void {
		this.titleEl.setText(`Rename ${this.ids.length} layers`);
		this.modalEl.addClass("dc-rename");
		const c = this.contentEl;
		const field = (label: string, placeholder: string, key: keyof RenameOptions, hint?: string) => {
			const row = c.createDiv({ cls: "dc-rename-row" });
			row.createEl("label", { text: label });
			const input = row.createEl("input", { type: key === "start" ? "number" : "text", attr: { placeholder, spellcheck: "false" } });
			if (key === "start") input.value = "1";
			input.addEventListener("input", () => {
				(this.opts as Record<string, unknown>)[key] = key === "start" ? Number(input.value) : input.value;
				preview();
			});
			if (hint) row.createDiv({ cls: "dc-rename-hint", text: hint });
			return input;
		};
		const first = field("Name", "Card $n", "pattern", "$n is the number, $name the current name. Leave empty to keep names.");
		field("Find", "Text to replace", "find");
		field("Replace with", "", "replace");
		field("Start at", "1", "start");
		const list = c.createDiv({ cls: "dc-rename-preview" });
		const buttons = c.createDiv({ cls: "modal-button-container" });
		const ok = buttons.createEl("button", { cls: "mod-cta", text: "Rename" });
		buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
		const preview = () => {
			const items = this.ordered();
			const next = renameAll(items.map((i) => i.name), this.opts);
			list.empty();
			items.slice(0, 8).forEach((item, i) => {
				const row = list.createDiv({ cls: "dc-rename-item" });
				row.createSpan({ cls: "dc-rename-old", text: item.name });
				row.createSpan({ cls: "dc-rename-arrow", text: "→" });
				row.createSpan({ cls: "dc-rename-new", text: next[i] });
			});
			if (items.length > 8) list.createDiv({ cls: "dc-rename-more", text: `and ${items.length - 8} more` });
			ok.disabled = next.every((n, i) => n === items[i].name);
		};
		ok.addEventListener("click", () => {
			const items = this.ordered();
			const next = new Map(items.map((item, i) => [item.id, renameAll(items.map((x) => x.name), this.opts)[i]]));
			this.editor.updateNodes(items.map((i) => i.id), (n) => (n.name = next.get(n.id) ?? n.name), undefined, "Rename layers");
			this.close();
		});
		this.scope.register([], "Enter", () => {
			if (!ok.disabled) ok.click();
			return false;
		});
		preview();
		window.setTimeout(() => first.focus(), 0);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
