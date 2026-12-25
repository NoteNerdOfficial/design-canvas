import { glide } from "./glide";
import { App, Modal, Notice, normalizePath } from "obsidian";
import { CodeFormat, relativePath, toCode } from "../engine/code";
import { Doc } from "../engine/document";

/** Shows a layer as code, to copy or save as a page. */
export class CodeModal extends Modal {
	private format: CodeFormat = "html";

	constructor(app: App, private readonly design: Doc, private readonly id: string, private readonly designPath: string) {
		super(app);
	}

	private folder(): string {
		const i = this.designPath.lastIndexOf("/");
		return i < 0 ? "" : this.designPath.slice(0, i);
	}

	onOpen(): void {
		this.modalEl.addClass("dc-code-modal");
		this.setTitle(`Code for ${this.design.must(this.id).name}`);
		this.render();
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();
		const folder = this.folder();
		const code = toCode(this.design, this.id, { format: this.format, assetUrl: (p) => relativePath(folder, p) });
		const bar = contentEl.createDiv({ cls: "dc-code-bar" });
		const tabs = bar.createDiv({ cls: "dc-segmented" });
		for (const [f, label] of [["html", "HTML"], ["jsx", "JSX"]] as const) {
			const b = tabs.createEl("button", { text: label, cls: f === this.format ? "is-active" : "" });
			b.addEventListener("click", () => {
				this.format = f;
				this.render();
			});
		}
		glide(tabs, "code-format")();
		if (this.format === "html") {
			const save = bar.createEl("button", { text: "Save as page", cls: "mod-cta" });
			save.addEventListener("click", () => void this.savePage());
		}
		const block = (title: string, text: string) => {
			const head = contentEl.createDiv({ cls: "dc-code-head" });
			head.createSpan({ text: title });
			const copy = head.createEl("button", { text: "Copy" });
			copy.addEventListener("click", () => {
				void navigator.clipboard.writeText(text).then(() => new Notice(`${title} copied`));
			});
			const ta = contentEl.createEl("textarea", { cls: "dc-code" });
			ta.value = text;
			ta.readOnly = true;
			ta.spellcheck = false;
			ta.rows = Math.min(16, text.split("\n").length + 1);
		};
		block(this.format === "jsx" ? "JSX" : "HTML", code.markup);
		block("CSS", code.css);
		if (code.assets.length) contentEl.createDiv({ cls: "dc-hint", text: `Uses ${code.assets.length === 1 ? "1 image" : `${code.assets.length} images`} from the vault, linked relative to the design's folder.` });
	}

	/** Saves a standalone HTML page next to the design, with image links that work from there. */
	private async savePage(): Promise<void> {
		const folder = this.folder();
		const name = this.design.must(this.id).name.replace(/[\\/:*?"<>|#^[\]]/g, "-").trim() || "design";
		let path = normalizePath(`${folder ? `${folder}/` : ""}${name}.html`);
		for (let i = 1; this.app.vault.getAbstractFileByPath(path); i++) path = normalizePath(`${folder ? `${folder}/` : ""}${name} ${i}.html`);
		const code = toCode(this.design, this.id, { format: "html", assetUrl: (p) => relativePath(folder, p) });
		await this.app.vault.create(path, code.page);
		new Notice(`Saved ${path}`);
	}
}

/** A file name made from a layer's name. */
function safeName(name: string): string {
	return name.replace(/[\\/:*?"<>|#^[\]]/g, "-").trim() || "design";
}

function folderOf(path: string): string {
	const i = path.lastIndexOf("/");
	return i < 0 ? "" : path.slice(0, i);
}

/** The code as one piece of text to paste: HTML with its styles, or JSX followed by its CSS. */
export function codeText(design: Doc, id: string, designPath: string, format: CodeFormat): string {
	const folder = folderOf(designPath);
	const code = toCode(design, id, { format, assetUrl: (p) => relativePath(folder, p) });
	return format === "html" ? `<style>\n${code.css}</style>\n${code.markup}` : `${code.markup}\n\n/* ${safeName(design.must(id).name)}.css */\n${code.css}`;
}

/** Saves the code next to the design: a standalone HTML page, or a JSX file with its CSS file. */
export async function saveCode(app: App, design: Doc, id: string, designPath: string, format: CodeFormat): Promise<string> {
	const folder = folderOf(designPath);
	const base = safeName(design.must(id).name);
	const free = (ext: string) => {
		let path = normalizePath(`${folder ? `${folder}/` : ""}${base}.${ext}`);
		for (let i = 1; app.vault.getAbstractFileByPath(path); i++) path = normalizePath(`${folder ? `${folder}/` : ""}${base} ${i}.${ext}`);
		return path;
	};
	const code = toCode(design, id, { format, assetUrl: (p) => relativePath(folder, p) });
	if (format === "html") {
		const path = free("html");
		await app.vault.create(path, code.page);
		return path;
	}
	const jsx = free("jsx");
	const css = jsx.replace(/\.jsx$/, ".css");
	const name = css.split("/").pop() ?? "styles.css";
	await app.vault.create(jsx, `import "./${name}";\n\n${code.markup}\n`);
	await app.vault.create(css, code.css);
	return jsx;
}
