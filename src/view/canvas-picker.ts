import { type App, FuzzySuggestModal, type TFile } from "obsidian";

/** Picks a canvas file from the vault. */
export class CanvasPicker extends FuzzySuggestModal<TFile> {
	constructor(app: App, private readonly choose: (file: TFile) => void) {
		super(app);
		this.setPlaceholder("Choose a canvas to bring in");
		this.emptyStateText = "There are no canvases in this vault.";
	}

	getItems(): TFile[] {
		return this.app.vault.getFiles().filter((f) => f.extension === "canvas").sort((a, b) => b.stat.mtime - a.stat.mtime);
	}

	getItemText(file: TFile): string {
		return file.path;
	}

	onChooseItem(file: TFile): void {
		this.choose(file);
	}
}
