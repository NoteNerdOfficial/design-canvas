import { Notice, Plugin, TFile, TFolder, normalizePath } from "obsidian";
import { emptyFile } from "./engine/document";
import { Camera } from "./engine/editor";
import { McpHttpServer } from "./mcp/server";
import { AGENT_GUIDE, createTools } from "./mcp/tools";
import { DEFAULT_SETTINGS, DesignCanvasSettingTab, DesignCanvasSettings, newToken } from "./settings";
import { CaptureView, VIEW_TYPE_CAPTURE } from "./view/CaptureView";
import { DESIGN_EXTENSION, DesignView, VIEW_TYPE_DESIGN } from "./view/DesignView";

export default class DesignCanvasPlugin extends Plugin {
	/** Last camera per file path, kept for the session. */
	readonly cameras = new Map<string, Camera>();
	settings: DesignCanvasSettings = { ...DEFAULT_SETTINGS };
	private mcp: McpHttpServer | null = null;
	private mcpError = "";
	/** The design used most recently, the default target for captures. */
	lastDesignPath: string | null = null;

	async onload(): Promise<void> {
		this.settings = { ...DEFAULT_SETTINGS, ...((await this.loadData()) as Partial<DesignCanvasSettings> | null) };
		if (!this.settings.mcpToken) {
			this.settings.mcpToken = newToken();
			await this.saveSettings();
		}
		this.addSettingTab(new DesignCanvasSettingTab(this.app, this));
		this.app.workspace.onLayoutReady(() => void this.restartMcp());

		this.registerView(VIEW_TYPE_DESIGN, (leaf) => new DesignView(leaf, this));
		this.registerExtensions([DESIGN_EXTENSION], VIEW_TYPE_DESIGN);

		this.addRibbonIcon("pen-tool", "New design", () => void this.createDesign());

		this.registerView(VIEW_TYPE_CAPTURE, (leaf) => new CaptureView(leaf, this));
		this.addCommand({ id: "capture-website", name: "Capture website", callback: () => void this.openCapture() });
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", (leaf) => {
				if (leaf?.view instanceof DesignView && leaf.view.file) this.lastDesignPath = leaf.view.file.path;
			}),
		);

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

	/** Opens (or shows) the website capture tab. */
	async openCapture(): Promise<CaptureView> {
		const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_CAPTURE)[0];
		const leaf = existing ?? this.app.workspace.getLeaf("tab");
		if (!existing) await leaf.setViewState({ type: VIEW_TYPE_CAPTURE, active: true });
		this.app.workspace.setActiveLeaf(leaf, { focus: true });
		if (!(leaf.view instanceof CaptureView)) throw new Error("Could not open the capture tab.");
		return leaf.view;
	}

	onunload(): void {
		this.mcp?.stop();
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	/** Starts, restarts or stops the agent server to match the settings. */
	async restartMcp(): Promise<void> {
		this.mcp?.stop();
		this.mcpError = "";
		if (!this.settings.mcpEnabled) return;
		this.mcp ??= new McpHttpServer(createTools({ app: this.app, createDesign: (path) => this.createDesign(undefined, path, false) }), {
			name: "design-canvas",
			version: this.manifest.version,
			instructions: AGENT_GUIDE,
		});
		try {
			await this.mcp.start(this.settings.mcpPort, this.settings.mcpToken);
		} catch (err) {
			this.mcpError = err instanceof Error ? err.message : String(err);
			new Notice(`Design Canvas could not start the agent server: ${this.mcpError}`);
		}
	}

	mcpStatus(): string {
		if (!this.settings.mcpEnabled) return "Off.";
		if (this.mcpError) return `Not running: ${this.mcpError}`;
		return this.mcp?.running ? `Running at http://127.0.0.1:${this.settings.mcpPort}/mcp` : "Starting…";
	}

	private withView(checking: boolean, fn: (view: DesignView) => void): boolean {
		const view = this.app.workspace.getActiveViewOfType(DesignView);
		if (!view) return false;
		if (!checking) fn(view);
		return true;
	}

	/**
	 * Creates an empty design and opens it: at a given vault path, or as an
	 * untitled design next to the active file (or in a folder).
	 */
	async createDesign(folder?: TFolder, at?: string, focus = true): Promise<TFile> {
		let path: string;
		if (at) {
			path = normalizePath(at.endsWith(`.${DESIGN_EXTENSION}`) ? at : `${at}.${DESIGN_EXTENSION}`);
			if (this.app.vault.getAbstractFileByPath(path)) throw new Error(`${path} already exists`);
			const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
			if (dir && !this.app.vault.getAbstractFileByPath(dir)) await this.app.vault.createFolder(dir);
		} else {
			const parent = folder ?? this.app.fileManager.getNewFileParent(this.app.workspace.getActiveFile()?.path ?? "");
			const dir = parent.isRoot() ? "" : `${parent.path}/`;
			path = normalizePath(`${dir}Untitled design.${DESIGN_EXTENSION}`);
			for (let i = 1; this.app.vault.getAbstractFileByPath(path); i++) {
				path = normalizePath(`${dir}Untitled design ${i}.${DESIGN_EXTENSION}`);
			}
		}
		const file: TFile = await this.app.vault.create(path, JSON.stringify(emptyFile(), null, "\t") + "\n");
		await this.app.workspace.getLeaf(true).openFile(file, { active: focus });
		return file;
	}
}
