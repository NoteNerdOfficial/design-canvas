import { AbstractInputSuggest, App, Modal, Notice, Setting, TFile, TFolder, normalizePath, prepareFuzzySearch } from "obsidian";
import { availablePath } from "./notes";
import { emptyFile } from "../engine/document";
import { DESIGN_EXTENSION } from "./DesignView";

/**
 * New design in…: the second way to start a design, for when where it lives
 * matters. A name, a folder (next to the open note by default), its own
 * folder if wanted, and a brief note beside it that embeds it, so the design
 * and its context start out together. Plain New design never asks.
 */

class FolderSuggest extends AbstractInputSuggest<TFolder> {
	constructor(app: App, private readonly input: HTMLInputElement, private readonly chose: (path: string) => void) {
		super(app, input);
	}
	protected getSuggestions(query: string): TFolder[] {
		const match = prepareFuzzySearch(query.trim());
		const all = this.app.vault.getAllLoadedFiles().filter((f): f is TFolder => f instanceof TFolder);
		return all
			.map((f) => ({ f, m: query.trim() ? match(f.path || "/") : { score: 0 } }))
			.filter((x) => x.m)
			.sort((a, b) => (b.m?.score ?? 0) - (a.m?.score ?? 0))
			.slice(0, 50)
			.map((x) => x.f);
	}
	renderSuggestion(f: TFolder, el: HTMLElement): void {
		el.setText(f.isRoot() ? "/" : f.path);
	}
	selectSuggestion(f: TFolder): void {
		this.input.value = f.isRoot() ? "/" : f.path;
		this.chose(this.input.value);
		this.close();
	}
}

export interface NewDesignHost {
	readonly app: App;
	createDesign(folder?: TFolder, at?: string, focus?: boolean): Promise<TFile>;
}

/** Where a new design and its brief go, worked out from the choices: pure, so it can be shown before anything is made. */
export function planNewDesign(app: App, o: { name: string; folder: string; ownFolder: boolean; brief: boolean }): { folder: string; design: string; brief: string | null } {
	const name = o.name.replace(/[\\/:*?"<>|#^[\]]/g, " ").trim() || "Untitled design";
	const base = o.folder.trim() === "/" ? "" : normalizePath(o.folder.trim() || "/").replace(/^\/$/, "");
	let folder = base;
	if (o.ownFolder) {
		folder = normalizePath(base ? `${base}/${name}` : name);
		for (let i = 2; app.vault.getAbstractFileByPath(folder); i++) folder = normalizePath(base ? `${base}/${name} ${i}` : `${name} ${i}`);
	}
	const design = availablePath(app, folder, name, DESIGN_EXTENSION);
	const brief = o.brief ? availablePath(app, folder, `${design.split("/").pop()!.replace(/\.design$/, "")} brief`, "md") : null;
	return { folder, design, brief };
}

export class NewDesignModal extends Modal {
	private name = "";
	private folder: string;
	private ownFolder = false;
	private brief = false;
	private where!: HTMLElement;

	constructor(private readonly host: NewDesignHost) {
		super(host.app);
		// Next to what you're working on: the open note's folder, else Obsidian's folder for new files.
		const active = host.app.workspace.getActiveFile();
		const parent = active?.parent ?? host.app.fileManager.getNewFileParent("");
		this.folder = parent.isRoot() ? "/" : parent.path;
	}

	onOpen(): void {
		this.setTitle("New design in…");
		this.modalEl.addClass("dc-new-design-modal");
		const { contentEl } = this;
		new Setting(contentEl).setName("Name").addText((t) => {
			t.setPlaceholder("Checkout").onChange((v) => {
				this.name = v;
				this.update();
			});
			t.inputEl.addEventListener("keydown", (e) => {
				if (e.key === "Enter") {
					e.preventDefault();
					void this.create();
				}
			});
			window.setTimeout(() => t.inputEl.focus(), 0);
		});
		new Setting(contentEl)
			.setName("Folder")
			.setDesc("Starts as the folder of the note you're in.")
			.addText((t) => {
				t.setValue(this.folder).onChange((v) => {
					this.folder = v;
					this.update();
				});
				new FolderSuggest(this.app, t.inputEl, (v) => {
					this.folder = v;
					this.update();
				});
			});
		new Setting(contentEl)
			.setName("Put it in its own folder")
			.setDesc("Its decisions, copy and brief then gather in that folder too.")
			.addToggle((t) =>
				t.setValue(this.ownFolder).onChange((v) => {
					this.ownFolder = v;
					this.update();
				}),
			);
		new Setting(contentEl)
			.setName("Start a brief note")
			.setDesc("A note beside the design that embeds it: the place for goals, copy and links.")
			.addToggle((t) =>
				t.setValue(this.brief).onChange((v) => {
					this.brief = v;
					this.update();
				}),
			);
		this.where = contentEl.createDiv({ cls: "dc-new-design-where" });
		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) => b.setButtonText("Create").setCta().onClick(() => void this.create()));
		this.update();
	}

	private plan() {
		return planNewDesign(this.app, { name: this.name, folder: this.folder, ownFolder: this.ownFolder, brief: this.brief });
	}

	private update(): void {
		const p = this.plan();
		this.where.empty();
		this.where.createSpan({ text: "Creates " });
		this.where.createEl("code", { text: p.design });
		if (p.brief) {
			this.where.createSpan({ text: " and " });
			this.where.createEl("code", { text: p.brief });
		}
	}

	private async create(): Promise<void> {
		const p = this.plan();
		try {
			const vault = this.app.vault;
			if (p.folder) for (let at = "", parts = p.folder.split("/"), k = 0; k < parts.length; k++) {
				at = at ? `${at}/${parts[k]}` : parts[k];
				if (!vault.getAbstractFileByPath(at)) await vault.createFolder(at);
			}
			// With a brief, the pair opens side by side below; on its own, the design opens as New design does.
			const design = p.brief ? await vault.create(p.design, `${JSON.stringify(emptyFile(), null, "\t")}\n`) : await this.host.createDesign(undefined, p.design, true);
			if (p.brief) {
				const title = design.basename;
				const note = await vault.create(p.brief, `# ${title}\n\n## Goal\n\n\n\n## Copy\n\n\n\n## Links\n\n- \n\n![[${design.path}]]\n`);
				// The brief beside the design: write on the left, design on the right.
				await this.app.workspace.getLeaf("tab").openFile(note, { state: { mode: "source" } });
				await this.app.workspace.getLeaf("split", "vertical").openFile(design);
			}
			this.close();
		} catch (err) {
			new Notice(`Couldn't create the design: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
