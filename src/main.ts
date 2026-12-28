import { HistoryView, VIEW_TYPE_HISTORY, openHistory } from "./view/HistoryView";
import { Keymap, Notice, Platform, Plugin, TAbstractFile, WorkspaceLeaf, TFile, TFolder, normalizePath } from "obsidian";
import { Updates } from "./updates";
import { setIconProvider } from "./engine/icons";
import { NewDesignModal } from "./view/new-design-modal";
import { inFontFolder, loadCustomFonts, unloadCustomFonts } from "./view/fonts";
import { dropFontCanvases } from "./engine/font-canvas";
import { registerPanelIcons } from "./view/stroke-icons";
import { AGENT_LIFETIME_MS, NoteDesignModal, TeamModal, type TeamHost, launchAgents, terminusApi } from "./team";
import { BuildCodeModal } from "./build-code";
import type { AgentIdentity } from "./mcp/protocol";
import { groupFor } from "./engine/agent-place";
import { listGroups } from "./terminus-sessions";
import type { AgentPlaces } from "./view/send-targets";
import { IconSetsModal, iconSvg, importIcons, inIconFolder, loadImportedIcons } from "./view/icon-library";
import { emptyFile } from "./engine/document";
import { Camera, ViewOptions } from "./engine/editor";
import { McpHttpServer } from "./mcp/server";
import { AGENT_GUIDE, createTools } from "./mcp/tools";
import { DEFAULT_SETTINGS, DesignCanvasSettingTab, DesignCanvasSettings, newToken } from "./settings";
import { CaptureView, VIEW_TYPE_CAPTURE } from "./view/CaptureView";
import { DESIGN_EXTENSION, DesignView, VIEW_TYPE_DESIGN } from "./view/DesignView";
import { GalleryView, VIEW_TYPE_GALLERY } from "./view/GalleryView";
import { closeMenus, PopMenu } from "./view/popover";
import { shortAge } from "./engine/gallery";
import { registerDesignEmbeds } from "./view/embed";
import { newDesignFromTemplate, noteToDesign, saveAsTemplate, updateReferences } from "./view/notes";
import { DesignFile } from "./engine/types";
import { offerWelcome, openWelcome } from "./welcome";
import { DesignGit } from "./git";

export default class DesignCanvasPlugin extends Plugin {
	/** Last camera per file path, kept for the session. */
	readonly cameras = new Map<string, Camera>();
	settings: DesignCanvasSettings = { ...DEFAULT_SETTINGS };
	private mcp: McpHttpServer | null = null;
	private mcpError = "";
	/** The design used most recently, the default target for captures. */
	lastDesignPath: string | null = null;

	/** Shows a design's Git history, drawn, in a tab. */
	showHistory(file: TFile): void {
		void openHistory(this, file);
	}

	readonly updates = new Updates(this, () => this.redrawDesigns());

	async onload(): Promise<void> {
		// Icon layers draw from the app's icon library.
		setIconProvider(iconSvg);
		// The plugin's own icons, for the toolbar and panels.
		registerPanelIcons();
		const saved = (await this.loadData()) as Partial<DesignCanvasSettings> | null;
		this.settings = {
			...DEFAULT_SETTINGS,
			...saved,
			panels: { ...DEFAULT_SETTINGS.panels, ...saved?.panels },
			view: { ...DEFAULT_SETTINGS.view, ...saved?.view, grid: { ...DEFAULT_SETTINGS.view.grid, ...saved?.view?.grid } },
		};
		// Tokens of agents started for a job stop working after a week; their configuration files go too.
		const fresh = this.settings.agents.filter((a) => Date.now() - a.created < AGENT_LIFETIME_MS);
		if (fresh.length !== this.settings.agents.length) {
			for (const a of this.settings.agents.filter((x) => !fresh.includes(x))) void this.app.vault.adapter.remove(normalizePath(`${this.manifest.dir}/agents/${a.id}.json`)).catch(() => undefined);
			this.settings.agents = fresh;
			await this.saveSettings();
		}
		if (!this.settings.mcpToken) {
			this.settings.mcpToken = newToken();
			await this.saveSettings();
		}
		this.addSettingTab(new DesignCanvasSettingTab(this.app, this));
		this.app.workspace.onLayoutReady(() => {
			this.updates.start();
			void this.restartMcp();
			void this.reloadIcons();
			void this.reloadFonts();
			void offerWelcome(this);
			void DesignGit.userName(this.app).then((name) => (this.gitName = name));
			// Added once the workspace is ready, so a new icon joins the end of the ribbon like other plugins' icons.
			this.addRibbonIcon("pen-tool", "Design Canvas", (evt) => this.ribbonMenu(evt));
		});
		// Icons added to, changed in or removed from the icon folder show up straight away.
		let iconTimer = 0;
		let fontTimer = 0;
		const iconsChanged = (file: TAbstractFile, oldPath?: string) => {
			if (inFontFolder(file, oldPath)) {
				window.clearTimeout(fontTimer);
				fontTimer = window.setTimeout(() => void this.reloadFonts(), 300);
			}
			if (!inIconFolder(file, oldPath)) return;
			window.clearTimeout(iconTimer);
			iconTimer = window.setTimeout(() => void this.reloadIcons(), 300);
		};
		for (const ev of ["create", "modify", "delete"] as const) this.registerEvent(this.app.vault.on(ev as "create", (f) => iconsChanged(f)));
		this.registerEvent(this.app.vault.on("rename", (f, old) => iconsChanged(f, old)));
		this.addCommand({
			id: "build-in-code",
			name: "Build the selected frame in your codebase",
			checkCallback: (checking) =>
				this.withView(checking, (v) => {
					const sel = v.editor.topSelection();
					if (sel.length === 1) this.buildInCode(v, sel[0]);
					else new Notice("Select one frame to build in code.");
				}, true),
		});
		this.addCommand({ id: "ask-agent", name: "Ask an agent for changes: click layers to write requests", checkCallback: (checking) => this.withView(checking, (v) => v.askAgents(), true) });
		this.addCommand({ id: "toggle-agent-pins", name: "Show or hide agent pins", checkCallback: (checking) => this.withView(checking, (v) => v.toggleAgentPins()) });
		this.addCommand({ id: "send-to-agents", name: "Send selected frames to agents in Terminus", checkCallback: (checking) => this.withView(checking, (v) => this.openTeam(v), true) });
		this.addCommand({ id: "open-welcome", name: "Open welcome design", callback: () => void openWelcome(this) });
		this.addCommand({ id: "import-icons", name: "Import icons", callback: () => void importIcons(this.app) });
		this.addCommand({ id: "icon-sets", name: "Download icon sets", callback: () => new IconSetsModal(this.app).open() });

		this.registerView(VIEW_TYPE_DESIGN, (leaf) => new DesignView(leaf, this));
		this.registerView(VIEW_TYPE_HISTORY, (leaf) => new HistoryView(leaf, this));
		this.registerExtensions([DESIGN_EXTENSION], VIEW_TYPE_DESIGN);
		this.registerView(VIEW_TYPE_GALLERY, (leaf) => new GalleryView(leaf, this));
		// Shader programs open as plain text, so they can be edited beside the design.
		const registry = (this.app as unknown as { viewRegistry?: { isExtensionRegistered?(ext: string): boolean } }).viewRegistry;
		const free = ["glsl", "frag"].filter((ext) => !registry?.isExtensionRegistered?.(ext));
		if (free.length) {
			try {
				this.registerExtensions(free, "markdown");
			} catch {
				// Another plugin took them first; the files still work as shaders.
			}
		}

		registerDesignEmbeds(this);
		this.addCommand({ id: "new-design-from-template", name: "Create new design from template", callback: () => newDesignFromTemplate(this) });
		this.addCommand({
			id: "save-as-template",
			name: "Save design as template",
			checkCallback: (checking) => this.withView(checking, (v) => void saveAsTemplate(this, v)),
		});
		this.addCommand({
			id: "note-to-design",
			name: "Turn note into design",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || file.extension !== "md") return false;
				if (!checking) void noteToDesign(this, file);
				return true;
			},
		});

		// Website capture needs the desktop app's web views.
		if (Platform.isDesktopApp) {
			this.registerView(VIEW_TYPE_CAPTURE, (leaf) => new CaptureView(leaf, this));
			this.addCommand({ id: "capture-website", name: "Capture website", callback: () => void this.openCapture() });
		}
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
		this.addCommand({ id: "paste-replace", name: "Paste to replace selected layers", checkCallback: (checking) => this.withView(checking, (v) => void v.pasteReplace()) });
		this.addCommand({ id: "copy-properties", name: "Copy properties of selected layer", checkCallback: (checking) => this.withView(checking, (v) => v.copyProperties()) });
		this.addCommand({ id: "paste-properties", name: "Paste properties to selected layers", checkCallback: (checking) => this.withView(checking, (v) => v.pasteProperties()) });
		this.addCommand({ id: "go-back", name: "Go back to where you were in the design", checkCallback: (checking) => this.withView(checking, (v) => v.goBack()) });
		this.addCommand({ id: "go-to-main-component", name: "Go to main component", checkCallback: (checking) => this.withView(checking, (v) => v.goToMain()) });
		this.addCommand({ id: "swap-instance", name: "Swap selected instance", checkCallback: (checking) => this.withView(checking, (v) => v.libraries.swap(), true) });
		this.addCommand({ id: "push-to-main-component", name: "Push instance changes to main component", checkCallback: (checking) => this.withView(checking, (v) => v.pushToMain(), true) });
		this.addCommand({ id: "select-instances", name: "Select all instances of a component", checkCallback: (checking) => this.withView(checking, (v) => v.selectInstances()) });
		this.addCommand({ id: "link-library", name: "Link a library", checkCallback: (checking) => this.withView(checking, (v) => v.libraries.link(), true) });
		this.addCommand({ id: "review-library-updates", name: "Review library updates", checkCallback: (checking) => this.withView(checking, (v) => void v.libraries.reviewAny(), true) });
		this.addCommand({ id: "toggle-comment-pins", name: "Show or hide pins on the canvas", checkCallback: (checking) => this.withView(checking, (v) => v.togglePins()) });
		this.addCommand({ id: "version-history", name: "Show version history", checkCallback: (checking) => this.withView(checking, (v) => v.showHistory()) });
		this.addCommand({ id: "rename-layers", name: "Rename selected layers", checkCallback: (checking) => this.withView(checking, (v) => v.renameLayers()) });
		this.addCommand({
			id: "select-matching",
			name: "Select matching layers",
			checkCallback: (checking) =>
				this.withView(checking, (v) => {
					const id = v.editor.selection[0];
					if (!id) return void new Notice("Select a layer first.");
					const r = v.containerEl.getBoundingClientRect();
					v.selectMatchingMenu(id, { x: r.left + r.width / 2 - 100, y: r.top + 120 });
				}),
		});
		this.addCommand({ id: "play-prototype", name: "Play prototype", checkCallback: (checking) => this.withView(checking, (v) => v.play()) });
		this.addCommand({ id: "open-gallery", name: "Open all designs", callback: () => void this.openGallery() });
		this.addCommand({ id: "new-design-in", name: "Create new design in…", callback: () => new NewDesignModal(this).open() });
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
			id: "show-code",
			name: "Show selection as code",
			checkCallback: (checking) => this.withView(checking, (v) => v.showCode()),
		});
		this.addCommand({
			id: "toggle-panels",
			name: "Hide or show panels and toolbar",
			checkCallback: (checking) => this.withView(checking, (v) => v.togglePanels(), true),
		});
		this.addCommand({
			id: "toggle-agent-character",
			name: "Hide or show the agent character",
			callback: () => void this.toggleAgentCompanion(),
		});
		this.addCommand({
			id: "import-svg",
			name: "Import SVG as layers",
			checkCallback: (checking) => this.withView(checking, (v) => void v.pickSvg(), true),
		});
		this.addCommand({
			id: "add-design-system",
			name: "Add a design system",
			checkCallback: (checking) => this.withView(checking, (v) => v.openDesignSystems(), true),
		});
		this.addCommand({
			id: "add-page",
			name: "Add page",
			checkCallback: (checking) => this.withView(checking, (v) => v.addPage(), true),
		});
		this.addCommand({
			id: "next-page",
			name: "Go to next page",
			checkCallback: (checking) => this.withView(checking, (v) => v.stepPage(1), true),
		});
		this.addCommand({
			id: "previous-page",
			name: "Go to previous page",
			checkCallback: (checking) => this.withView(checking, (v) => v.stepPage(-1), true),
		});
		this.addCommand({
			id: "zoom-to-fit",
			name: "Zoom to fit",
			checkCallback: (checking) => this.withView(checking, (v) => v.editor.zoomToFit()),
		});

		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file) => {
				if (file instanceof TFile && file.extension === "md") {
					menu.addItem((item) => item.setTitle("Turn into design").setIcon("pen-tool").onClick(() => void noteToDesign(this, file)));
					if (Platform.isDesktopApp) menu.addItem((item) => item.setTitle("Design this in Terminus…").setIcon("square-terminal").onClick(() => this.designNote(file)));
					return;
				}
				if (!(file instanceof TFolder)) return;
				menu.addItem((item) =>
					item
						.setTitle("New design")
						.setIcon("pen-tool")
						.onClick(() => void this.createDesign(file)),
				);
				menu.addItem((item) => item.setTitle("New design from template").setIcon("layout-template").onClick(() => newDesignFromTemplate(this, file)));
			}),
		);
		if (Platform.isDesktopApp)
			this.addCommand({
				id: "design-note-in-terminus",
				name: "Design this note in Terminus",
				checkCallback: (checking) => {
					const f = this.app.workspace.getActiveFile();
					if (!f || f.extension !== "md") return false;
					if (!checking) this.designNote(f);
					return true;
				},
			});
		this.addCommand({
			id: "edit-variables",
			name: "Edit variables",
			checkCallback: (checking) => this.withView(checking, (v) => v.openVariables(), true),
		});
		this.addCommand({
			id: "place-image",
			name: "Place image from vault",
			checkCallback: (checking) => this.withView(checking, (v) => void v.placeImage(), true),
		});
		this.registerEvent(
			this.app.vault.on("rename", (file, oldPath) => {
				// Designs keep pointing at images and notes that move or get renamed.
				// Started with the app, this hears of a rename before the link index does, which would still find the old name.
				if (file instanceof TFile || file instanceof TFolder) window.setTimeout(() => void updateReferences(this.app, file, oldPath), 0);
				const cam = this.cameras.get(oldPath);
				if (cam) {
					this.cameras.delete(oldPath);
					this.cameras.set(file.path, cam);
				}
			}),
		);
	}

	/** Opens (or shows) the website capture tab. */
	/**
	 * Opens (or shows) the website capture tab. From a design it opens beside
	 * it, with that design chosen as where captures go.
	 */
	/** Reads the icon folder again and redraws open designs with its icons. */
	async reloadIcons(): Promise<void> {
		await loadImportedIcons(this.app, this.settings.iconFolder, () => {
			setIconProvider(iconSvg);
			for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_DESIGN)) if (leaf.view instanceof DesignView) leaf.view.redraw();
		});
	}

	/** Loads the font folder's fonts again and measures text in open designs with them. */
	async reloadFonts(): Promise<void> {
		await loadCustomFonts(this.app, this.settings.fontFolder, () => {
			for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_DESIGN)) {
				if (!(leaf.view instanceof DesignView)) continue;
				leaf.view.measurer.reset();
				leaf.view.redraw();
			}
		});
	}

	/** Changes snapping or grid preferences, for every open design. */
	async setViewOptions(patch: Partial<ViewOptions>): Promise<void> {
		const v = this.settings.view;
		this.settings.view = { ...v, ...patch, grid: { ...v.grid, ...patch.grid } };
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_DESIGN)) if (leaf.view instanceof DesignView) leaf.view.editor.setViewOptions(this.settings.view);
		await this.saveSettings();
	}

	/** Turns the agent character off or back on, everywhere. Agents keep working either way. */
	async toggleAgentCompanion(): Promise<void> {
		const on = !this.settings.agentCompanion;
		this.settings.agentCompanion = on;
		await this.saveSettings();
		if (!on) this.hideAgentCompanions();
		new Notice(on ? "Agent character shown." : "Agent character hidden. Agents keep working; press ⇧⌘\\ to bring it back.");
	}

	hideAgentCompanions(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_DESIGN)) if (leaf.view instanceof DesignView) leaf.view.hideAgentCompanion();
	}

	/** The ribbon icon's menu: start a design, reopen a recent one, or open the welcome design. */
	/** Shows every design in the vault, in the gallery tab if one is open. */
	async openGallery(): Promise<void> {
		const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_GALLERY)[0] ?? this.app.workspace.getLeaf("tab");
		if (leaf.view.getViewType() !== VIEW_TYPE_GALLERY) await leaf.setViewState({ type: VIEW_TYPE_GALLERY, active: true });
		this.app.workspace.setActiveLeaf(leaf, { focus: true });
	}

	/** Draws the open designs' panels again. */
	redrawDesigns(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_DESIGN)) if (leaf.view instanceof DesignView) leaf.view.redrawPanel();
	}

	/** Opens Design Canvas in Community plugins, where Obsidian checks for and installs updates. */
	openPluginPage(): void {
		window.open(`obsidian://show-plugin?id=${this.manifest.id}`);
	}

	/** The ribbon icon's menu: browse every design, start one, reopen a recent one, or open the welcome design. */
	private ribbonMenu(evt: MouseEvent): void {
		const menu = new PopMenu();
		const designs = this.app.vault.getFiles().filter((f) => f.extension === DESIGN_EXTENSION);
		menu.addItem((i) => i.setTitle("All designs").setIcon("layout-grid").setHint(String(designs.length)).onClick(() => void this.openGallery()));
		menu.addSeparator();
		menu.addHeading("New");
		menu.addItem((i) => i.setTitle("New design").setIcon("file-plus").onClick(() => void this.createDesign()));
		menu.addItem((i) => i.setTitle("New design in…").setIcon("folder-plus").onClick(() => new NewDesignModal(this).open()));
		menu.addItem((i) => i.setTitle("New design from template…").setIcon("layout-template").onClick(() => newDesignFromTemplate(this)));
		if (Platform.isDesktopApp) menu.addItem((i) => i.setTitle("Capture a website…").setIcon("globe").onClick(() => void this.openCapture()));
		const recent = designs.sort((a, b) => b.stat.mtime - a.stat.mtime).slice(0, 5);
		if (recent.length) {
			menu.addSeparator();
			menu.addHeading("Recent design files");
			for (const f of recent) {
				menu.addItem((i) =>
					i
						.setTitle(f.basename)
						.setIcon("pen-tool")
						.setHint(shortAge(f.stat.mtime, Date.now()))
						.onClick((e) => void this.app.workspace.getLeaf(!!e && Keymap.isModEvent(e)).openFile(f)),
				);
			}
		}
		menu.addSeparator();
		menu.addItem((i) => i.setTitle("Open welcome design").setIcon("sparkles").onClick(() => void openWelcome(this)));
		menu.showAtMouseEvent(evt);
	}

	async openCapture(target?: string): Promise<CaptureView> {
		let existing: WorkspaceLeaf | undefined = this.app.workspace.getLeavesOfType(VIEW_TYPE_CAPTURE)[0];
		// From a design, a capture tab in the same tab group would hide the design; open one beside it instead.
		const from = this.app.workspace.getActiveViewOfType(DesignView)?.leaf;
		if (existing && target && from && existing.parent === from.parent) {
			existing.detach();
			existing = undefined;
		}
		const leaf = existing ?? (target ? this.app.workspace.getLeaf("split", "vertical") : this.app.workspace.getLeaf("tab"));
		if (!existing) await leaf.setViewState({ type: VIEW_TYPE_CAPTURE, active: true });
		this.app.workspace.setActiveLeaf(leaf, { focus: true });
		if (!(leaf.view instanceof CaptureView)) throw new Error("Could not open the capture tab.");
		if (target) leaf.view.setTarget(target);
		return leaf.view;
	}

	onunload(): void {
		setIconProvider(null);
		unloadCustomFonts();
		dropFontCanvases();
		this.mcp?.stop();
		// Menus live on the document body, outside any view.
		closeMenus();
		activeDocument.querySelectorAll(".dc-pop").forEach((el) => el.remove());
	}

	/** The name in the vault's Git settings, used for comments until a name is set here. */
	gitName = "";

	/** Who comments and replies are signed as: the name set here, else the Git name, else "" (unsigned). */
	commentAuthor(): string {
		return this.settings.commentAuthor || this.gitName;
	}

	async setCommentAuthor(name: string): Promise<void> {
		this.settings.commentAuthor = name.trim();
		await this.saveSettings();
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	/** Starts, restarts or stops the agent server to match the settings. */
	async restartMcp(): Promise<void> {
		this.mcp?.stop();
		this.mcpError = "";
		// The server needs Node's http module, which only the desktop app has.
		if (!this.settings.mcpEnabled || !Platform.isDesktopApp) return;
		this.mcp ??= new McpHttpServer(
			createTools({ app: this.app, createDesign: (path) => this.createDesign(undefined, path, false), decisionFolder: () => this.decisionTemplateFolder(), captureFolder: () => this.captureFolder() }),
			{
				name: "design-canvas",
				version: this.manifest.version,
				instructions: AGENT_GUIDE,
			},
			(bearer) => this.agentFor(bearer),
		);
		try {
			await this.mcp.start(this.settings.mcpPort, this.settings.mcpToken);
		} catch (err) {
			this.mcpError = err instanceof Error ? err.message : String(err);
			new Notice(`Design Canvas could not start the agent server: ${this.mcpError}`);
		}
	}

	/** The agent a job token belongs to, while it's still good. */
	agentFor(bearer: string): AgentIdentity | null {
		const a = this.settings.agents.find((x) => x.token === bearer);
		if (!a || Date.now() - a.created >= AGENT_LIFETIME_MS) return null;
		return { id: a.id, name: a.name, color: a.color, file: a.file, frames: a.frames };
	}

	/** The Terminus terminal an agent runs in, if it was started there. */
	terminalOf(agentId: string): string | null {
		return this.settings.agents.find((a) => a.id === agentId)?.terminal ?? null;
	}

	async showAgentTerminal(agentId: string): Promise<void> {
		const id = this.terminalOf(agentId);
		const shown = id ? await terminusApi(this.app)?.showTerminal?.(id) : false;
		if (!shown) new Notice("That agent's terminal is closed.");
	}

	/** What the agent dialogs need from the plugin. */
	private teamHost(): TeamHost {
		return {
			app: this.app,
			manifestDir: this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`,
			serverUrl: () => `http://127.0.0.1:${this.settings.mcpPort}/mcp`,
			ensureServer: async () => {
				if (!this.settings.mcpEnabled) {
					this.settings.mcpEnabled = true;
					await this.saveSettings();
					await this.restartMcp();
				}
				return !!this.mcp?.running;
			},
			addAgents: async (agents) => {
				this.settings.agents.push(...agents);
				await this.saveSettings();
			},
			agents: () => this.settings.agents,
			places: (design) => this.agentPlaces(design),
			model: this.settings.teamModel,
			setModel: async (model) => {
				this.settings.teamModel = model;
				await this.saveSettings();
			},
			createDesign: (path) => this.createDesign(undefined, path, false),
			codeFolder: this.settings.codeFolder ?? "",
			setCodeFolder: async (folder) => {
				this.settings.codeFolder = folder;
				await this.saveSettings();
			},
			codeMatch: this.settings.codeMatch ?? "codebase",
			setCodeMatch: async (match) => {
				this.settings.codeMatch = match;
				await this.saveSettings();
			},
		};
	}

	/** Asks for a job for several agents, on the selected frames of the open design. */
	openTeam(view: DesignView): void {
		if (!view.file) return;
		new TeamModal(this.teamHost(), view.editor, view.file).open();
	}

	/** Asks where to build a frame in code, then starts an agent on it in Terminus or copies its prompt. */
	buildInCode(view: DesignView, frameId: string): void {
		if (!view.file) return;
		new BuildCodeModal(this.teamHost(), view, frameId).open();
	}

	/** Panel widths and size changed in settings: open designs follow. */
	applyPanelPrefs(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_DESIGN)) if (leaf.view instanceof DesignView) leaf.view.applyPanelPrefs();
	}

	/** Where new agents on a design open in Terminus: the group chosen for it while that is open, else its own, else a new one. */
	agentPlaces(design: string): AgentPlaces {
		const groups = Platform.isDesktopApp ? listGroups(this.app) : [];
		return {
			design,
			groups,
			current: groupFor(design, this.settings.agentPlaces?.[design], groups),
			model: this.settings.teamModel,
			set: (place) => {
				// Choices of groups that have closed since go.
				const kept = Object.entries(this.settings.agentPlaces ?? {}).filter(([, p]) => groups.some((g) => p === `group:${g.id}`));
				this.settings.agentPlaces = { ...Object.fromEntries(kept), [design]: place };
				void this.saveSettings();
			},
		};
	}

	/** Starts one agent in Terminus on a design, with requests as its first message, on a model or (empty) Claude Code's default. */
	async startRequestAgent(file: TFile, name: string, prompt: string, model: string): Promise<void> {
		const host = this.teamHost();
		if (!(await host.ensureServer())) throw new Error("The agent server couldn't start. Check its port in settings.");
		await launchAgents(host, file, `${file.basename} requests`, [{ name, frames: [], prompt }], { model, places: this.agentPlaces(file.path) });
	}

	/** Asks how to design a note, then starts an agent on it in Terminus. */
	designNote(note: TFile): void {
		new NoteDesignModal(this.teamHost(), note).open();
	}

	/** The folder captured images go in, as typed in the settings; null to follow Obsidian's attachment setting. */
	captureFolder(): string | null {
		return this.settings.captureLocation === "plugin" ? this.settings.captureFolder : null;
	}

	/** The folder files brought into a design go in, as typed in the settings; null to follow Obsidian's attachment setting. */
	importFolder(): string | null {
		return this.settings.importLocation === "plugin" ? this.settings.importFolder : null;
	}

	/** Folder of decision templates: the setting, else a Decisions folder inside the template folder. */
	decisionTemplateFolder(): string {
		return this.settings.decisionTemplateFolder.trim() || `${this.templateFolder()}/Decisions`;
	}

	/** Folder of design templates: the plugin setting, else the core Templates folder, else "Templates". */
	templateFolder(): string {
		if (this.settings.templateFolder.trim()) return this.settings.templateFolder.trim();
		const key = "internalPlugins";
		const internal = (this.app as unknown as Record<string, { getPluginById?: (id: string) => { instance?: { options?: { folder?: string } } } | null } | undefined>)[key];
		return internal?.getPluginById?.("templates")?.instance?.options?.folder?.trim() || "Templates";
	}

	mcpStatus(): string {
		if (!this.settings.mcpEnabled) return "Off.";
		if (this.mcpError) return `Not running: ${this.mcpError}`;
		return this.mcp?.running ? `Running at http://127.0.0.1:${this.settings.mcpPort}/mcp` : "Starting…";
	}

	private withView(checking: boolean, fn: (view: DesignView) => void, edits = false): boolean {
		const view = this.app.workspace.getActiveViewOfType(DesignView);
		if (!view || (edits && view.viewer)) return false;
		if (!checking) fn(view);
		return true;
	}

	/**
	 * Creates an empty design and opens it: at a given vault path, or as an
	 * untitled design next to the active file (or in a folder).
	 */
	async createDesign(folder?: TFolder, at?: string, focus = true, content?: DesignFile): Promise<TFile> {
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
		const file: TFile = await this.app.vault.create(path, JSON.stringify(content ?? emptyFile(), null, "\t") + "\n");
		await this.app.workspace.getLeaf(true).openFile(file, { active: focus });
		return file;
	}
}
