import { Plugin, TFile, TFolder, normalizePath } from "obsidian";
import { emptyFile } from "./engine/document";
import { Camera } from "./engine/editor";
import { DESIGN_EXTENSION, DesignView, VIEW_TYPE_DESIGN } from "./view/DesignView";

export default class DesignCanvasPlugin extends Plugin {
	/** Last camera per file path, kept for the session. */
	readonly cameras = new Map<string, Camera>();

	async onload(): Promise<void> {
		this.registerView(VIEW_TYPE_DESIGN, (leaf) => new DesignView(leaf, this));
		this.registerExtensions([DESIGN_EXTENSION], VIEW_TYPE_DESIGN);

		this.addRibbonIcon("pen-tool", "New design", () => void this.createDesign());

		this.addCommand({
			id: "new-design",
			name: "Create new design",
			callback: () => void this.createDesign(),
		});
		this.addCommand({
			id: "export-png",
			name: "Export selection as PNG",
			checkCallback: (checking) => this.withView(checking, (v) => void v.exportSelection("png")),
		});
		this.addCommand({
			id: "export-svg",
			name: "Export selection as SVG",
			checkCallback: (checking) => this.withView(checking, (v) => void v.exportSelection("svg")),
		});
		this.addCommand({
			id: "zoom-to-fit",
			name: "Zoom to fit",
			checkCallback: (checking) => this.withView(checking, (v) => v.editor.zoomToFit()),
		});

		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file) => {
				if (!(file instanceof TFolder)) return;
				menu.addItem((item) =>
					item
						.setTitle("New design")
						.setIcon("pen-tool")
						.onClick(() => void this.createDesign(file)),
				);
			}),
		);
		this.addCommand({
			id: "edit-variables",
			name: "Edit variables",
			checkCallback: (checking) => this.withView(checking, (v) => v.openVariables()),
		});
		this.addCommand({
			id: "place-image",
			name: "Place image from vault",
			checkCallback: (checking) => this.withView(checking, (v) => void v.placeImage()),
		});
		this.registerEvent(
			this.app.vault.on("rename", (file, oldPath) => {
				// Open designs keep pointing at images that move or get renamed.
				for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_DESIGN)) {
					const view = leaf.view;
					if (view instanceof DesignView) view.editor.renameImagePath(oldPath, file.path);
				}
				const cam = this.cameras.get(oldPath);
				if (cam) {
					this.cameras.delete(oldPath);
					this.cameras.set(file.path, cam);
				}
			}),
		);
	}

	private withView(checking: boolean, fn: (view: DesignView) => void): boolean {
		const view = this.app.workspace.getActiveViewOfType(DesignView);
		if (!view) return false;
		if (!checking) fn(view);
		return true;
	}

	/** Creates an empty design next to the active file (or in a folder) and opens it. */
	async createDesign(folder?: TFolder): Promise<void> {
		const parent = folder ?? this.app.fileManager.getNewFileParent(this.app.workspace.getActiveFile()?.path ?? "");
		const dir = parent.isRoot() ? "" : `${parent.path}/`;
		let path = normalizePath(`${dir}Untitled design.${DESIGN_EXTENSION}`);
		for (let i = 1; this.app.vault.getAbstractFileByPath(path); i++) {
			path = normalizePath(`${dir}Untitled design ${i}.${DESIGN_EXTENSION}`);
		}
		const file: TFile = await this.app.vault.create(path, JSON.stringify(emptyFile(), null, "\t") + "\n");
		await this.app.workspace.getLeaf(true).openFile(file);
	}
}
