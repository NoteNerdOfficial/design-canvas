import { addDecisionTemplate, decisionTemplates } from "./view/notes-panel";
import { App, Notice, Platform, PluginSettingTab, Setting, setIcon } from "obsidian";
import type DesignCanvasPlugin from "./main";
import { showConnectionCheck } from "./connection-check";
import { DEFAULT_VIEW_OPTIONS, type EditorMode, ViewOptions } from "./engine/editor";
import type { AgentPlace } from "./engine/agent-place";
import type { AgentRequest, RequestTarget } from "./engine/agent-requests";
import type { ReviewTab } from "./engine/review";
import type { StoredAgent } from "./team";
import { DEFAULT_CAPTURE_FOLDER, DEFAULT_IMPORT_FOLDER, captureFolderFor, importFolderFor } from "./engine/capture-files";
import { FolderSuggest } from "./view/folder-suggest";
import { openWelcome } from "./welcome";

export interface DesignCanvasSettings {
	mcpEnabled: boolean;
	mcpPort: number;
	mcpToken: string;
	templateFolder: string;
	/** Folder of decision templates; empty uses a Decisions folder in the template folder. */
	decisionTemplateFolder: string;
	/** Floating panels the user collapsed, and the left panel's open tab. */
	panels: { left: boolean; right: boolean; tab: string; leftWidth?: number; rightWidth?: number; /** Everything hidden for a clear canvas (⌘\\), whatever each panel is set to. */ hidden?: boolean; /** Which panels were open, and the left one's tab, when each mode was last left. */ modes?: Partial<Record<EditorMode, { left: boolean; right: boolean; tab: string }>>; folded?: Record<string, boolean>; /** The Kit tab's open list. */ kit?: string; /** The Pages section at the top of the Layers tab. */ pages?: { open?: boolean; height?: number } };
	/** Show a small map of the page in the canvas's corner. */
	minimap?: boolean;
	/** Show a character on the canvas that follows what an agent is doing. */
	agentCompanion: boolean;
	/** Vault folder of imported icons: SVG files, one subfolder per set. */
	iconFolder: string;
	/** Vault folder of the user's own fonts. */
	fontFolder: string;
	/** Whether captured images go where Obsidian puts attachments, or in captureFolder. */
	captureLocation: "obsidian" | "plugin";
	/** Folder for captured images when captureLocation is "plugin"; see captureFolderFor. */
	captureFolder: string;
	/** Whether files brought into a design go in importFolder, or where Obsidian puts attachments. */
	importLocation: "obsidian" | "plugin";
	/** Folder for files brought into a design when importLocation is "plugin"; see importFolderFor. */
	importFolder: string;
	/** Snapping and grids, the same in every design. */
	view: ViewOptions;
	/** Agents started for a job in Terminus, each with its own token. */
	agents: StoredAgent[];
	/** Look once a day for a later version. */
	checkUpdates: boolean;
	/** The latest version there was, and when that was looked up. */
	latestRelease?: { version: string; checked: number };
	/** The welcome design was offered once, after install. */
	welcomeOffered: boolean;
	/** Model for agents started in Terminus, as a Claude Code alias; empty uses Claude Code's own default. */
	teamModel: string;
	/** The codebase folder used last to build a frame in code, as a full path. */
	codeFolder?: string;
	/** Which look wins when building in code: the codebase's (default) or the design's. */
	codeMatch?: "codebase" | "design";
	/** The name put on comments and replies you write; empty leaves them unsigned. */
	commentAuthor: string;
	/** Pins show in every mode, not only in Review. */
	pinsEverywhere?: boolean;
	/** In Review, comment pins are hidden on the canvas. */
	commentPinsHidden?: boolean;
	/** Requests for agents, by design path: those waiting to be sent and those sent. */
	agentRequests?: Record<string, AgentRequest[]>;
	/** In Review, agent pins (requests waiting and sent) are hidden on the canvas. */
	agentPinsHidden?: boolean;
	/** Which threads Review lists: with agents (the default), between people, or all. */
	reviewTab?: ReviewTab;
	/** The ask box keeps requests in the list instead of sending them. */
	askListOnly?: boolean;
	/** Where requests go: a new agent in Terminus (default) or a copied prompt. */
	agentTarget?: RequestTarget;
	/** Which Terminus group new agents open in, by design path, where one was chosen. */
	agentPlaces?: Record<string, AgentPlace>;
	/** How big the panels' contents are drawn; regular when unset. */
	panelSize?: PanelSize;
	/** Which edge of the canvas the toolbar sits on; bottom when unset. */
	toolbarDock?: ToolbarDock;
}

export type ToolbarDock = "bottom" | "top" | "left" | "right";

export type PanelSize = "small" | "regular" | "large";

/** The panels' widths until the user changes them, by dragging an edge or in settings. */
export const DEFAULT_PANEL_WIDTH = { left: 280, right: 280 } as const;
/** The narrowest and widest a panel may be. */
export const PANEL_WIDTH_LIMITS = { left: { min: 200, max: 560 }, right: { min: 240, max: 560 } } as const;

export const DEFAULT_SETTINGS: DesignCanvasSettings = {
	mcpEnabled: false,
	mcpPort: 7860,
	mcpToken: "",
	templateFolder: "",
	decisionTemplateFolder: "",
	panels: { left: true, right: true, tab: "layers" },
	agentCompanion: true,
	checkUpdates: true,
	view: DEFAULT_VIEW_OPTIONS,
	iconFolder: "Design icons",
	fontFolder: "Design fonts",
	captureLocation: "obsidian",
	captureFolder: DEFAULT_CAPTURE_FOLDER,
	importLocation: "plugin",
	importFolder: DEFAULT_IMPORT_FOLDER,
	agents: [],
	welcomeOffered: false,
	teamModel: "",
	commentAuthor: "",
};

/** The author's other plugins, shown at the bottom of the settings. `icon` matches the plugin's own where it has one. */
const RELATED_PLUGINS: { name: string; desc: string; url: string; icon: string }[] = [
	{
		name: "Terminus",
		desc: "A real terminal with Claude Code support and an agent inbox. Send frames to several agents at once from a design's right-click menu, each in its own terminal, and review what they changed.",
		url: "https://community.obsidian.md/plugins/terminus",
		icon: "square-terminal",
	},
	{
		name: "AI Skills Manager",
		desc: "Browse, tag and turn on or off the skills, agents and commands your AI tools use. Keep the design skills your agents follow in one place.",
		url: "https://community.obsidian.md/plugins/ai-skills-manager",
		icon: "sparkles",
	},
	{
		name: "Vault Publisher",
		desc: "Publishes your vault as a static website, rendered by the app itself. Notes that embed a frame from a design publish with the picture in place.",
		url: "https://community.obsidian.md/plugins/vault-publisher",
		icon: "globe",
	},
	{
		name: "Linked Workspaces",
		desc: "Links outside folders, such as a project's code or a shared drive, into your vault and keeps them fresh, so designs sit next to the work they are for.",
		url: "https://community.obsidian.md/plugins/linked-workspaces",
		icon: "link",
	},
];

/** A random token for the agent server: 32 hex characters. */
export function newToken(): string {
	const bytes = new Uint8Array(16);
	window.crypto.getRandomValues(bytes);
	return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export class DesignCanvasSettingTab extends PluginSettingTab {
	constructor(app: App, private readonly plugin: DesignCanvasPlugin) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		const s = this.plugin.settings;
		containerEl.empty();

		// Which version this is. Updates come through Community plugins, which checks for them itself.
		new Setting(containerEl)
			.setName(`Design Canvas ${this.plugin.manifest.version}`)
			.setDesc(this.plugin.updates.available ? `Version ${this.plugin.updates.available} is available.` : "Obsidian installs updates from Community plugins.")
			.addButton((b) => b.setButtonText(this.plugin.updates.available ? "Update" : "Check for updates").onClick(() => this.plugin.openPluginPage()));

		new Setting(containerEl)
			.setName("Tell me about new versions")
			.setDesc("Looks up the latest version on GitHub once a day, and says so at the bottom of the properties panel. Nothing about you or your designs is sent.")
			.addToggle((t) =>
				t.setValue(s.checkUpdates).onChange(async (v) => {
					s.checkUpdates = v;
					await this.plugin.saveSettings();
					this.plugin.redrawDesigns();
					void this.plugin.updates.check();
				}),
			);

		new Setting(containerEl)
			.setName("Welcome design")
			.setDesc("Samples of every effect and shader fill, layout, components, tokens and agents, with things to try. Made in your vault the first time you open it.")
			.addButton((b) => b.setButtonText("Open").onClick(() => void openWelcome(this.plugin)));

		new Setting(containerEl).setName("Panels").setHeading();
		const width = (side: "left" | "right", name: string, desc: string) => {
			const key = side === "left" ? "leftWidth" : "rightWidth";
			const def = DEFAULT_PANEL_WIDTH[side];
			const lim = PANEL_WIDTH_LIMITS[side];
			const setting = new Setting(containerEl).setName(name).setDesc(`${desc} ${def} pixels unless you change it. Dragging a panel's edge changes it too.`);
			let slider: { setValue(v: number): unknown } | null = null;
			setting.addSlider((sl) =>
				(slider = sl)
					.setLimits(lim.min, lim.max, 4)
					.setValue(s.panels[key] ?? def)
					.onChange(async (v) => {
						s.panels[key] = v === def ? undefined : v;
						await this.plugin.saveSettings();
						this.plugin.applyPanelPrefs();
					}),
			);
			setting.addExtraButton((b) =>
				b
					.setIcon("rotate-ccw")
					.setTooltip(`Back to ${def} pixels`)
					.onClick(async () => {
						s.panels[key] = undefined;
						await this.plugin.saveSettings();
						this.plugin.applyPanelPrefs();
						slider?.setValue(def);
					}),
			);
		};
		width("left", "Layers panel width", "The left panel, with layers, assets and notes:");
		width("right", "Properties panel width", "The right panel, with design, prototype, inspect and agent tabs:");
		new Setting(containerEl)
			.setName("Panel size")
			.setDesc("How big text, fields and buttons are in the panels.")
			.addDropdown((d) =>
				d
					.addOptions({ small: "Small", regular: "Regular", large: "Large" })
					.setValue(s.panelSize ?? "regular")
					.onChange(async (v) => {
						s.panelSize = v === "regular" ? undefined : (v as PanelSize);
						await this.plugin.saveSettings();
						this.plugin.applyPanelPrefs();
					}),
			);

		new Setting(containerEl).setName("Templates").setHeading();
		new Setting(containerEl)
			.setName("Template folder")
			.setDesc("Designs in this folder are offered by the new design from template command. Leave empty to use the core templates folder.")
			.addText((t) =>
				t
					.setPlaceholder(this.plugin.templateFolder())
					.setValue(s.templateFolder)
					.onChange(async (v) => {
						s.templateFolder = v;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Decision templates")
			.setDesc(
				"New decision starts from a note in this folder: with several, you choose one. Placeholders: {{frame}}, {{design}}, {{designLink}}, {{title}}, {{date}} and {{date:YYYY-MM-DD}}. Every decision gets type: decision and a link to its design, whatever the template says.",
			)
			.addText((t) =>
				t
					.setPlaceholder(this.plugin.decisionTemplateFolder())
					.setValue(s.decisionTemplateFolder)
					.onChange(async (v) => {
						s.decisionTemplateFolder = v;
						await this.plugin.saveSettings();
					}),
			)
			.addButton((b) =>
				b
					.setButtonText("Add a template")
					.setTooltip("Writes the built-in template into the folder, to change as you like")
					.onClick(() => void addDecisionTemplate(this.plugin.app, this.plugin.decisionTemplateFolder()).then(() => this.display())),
			);
		{
			// Says what New decision will use, so an empty folder isn't a mystery.
			const found = decisionTemplates(this.plugin.app, this.plugin.decisionTemplateFolder());
			const note = containerEl.createDiv({ cls: "setting-item-description dc-decision-templates-found" });
			note.setText(
				found.length
					? `Found ${found.length === 1 ? "1 template" : `${found.length} templates`}: ${found.map((f) => f.basename).join(", ")}.`
					: `No templates in ${this.plugin.decisionTemplateFolder()} yet, so New decision uses the built-in one. Add a template to change it.`,
			);
		}

		new Setting(containerEl).setName("Comments").setHeading();
		new Setting(containerEl)
			.setName("Your name")
			.setDesc("Signs the comments and replies you write, so others syncing the vault can tell who said what. Leave it empty to use the name from your Git settings, if there is one. You can also change it from the menu at the top of Review.")
			.addText((t) =>
				t
					.setPlaceholder("Name")
					.setValue(s.commentAuthor)
					.onChange(async (v) => {
						s.commentAuthor = v.trim();
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl).setName("Icons").setHeading();
		new Setting(containerEl)
			.setName("Icon folder")
			.setDesc("Imported icons are kept here as SVG files. Each folder inside is an icon set; SVG files directly in it form My icons.")
			.addText((t) =>
				t
					.setPlaceholder("Design icons")
					.setValue(s.iconFolder)
					.onChange(async (v) => {
						s.iconFolder = v.trim() || "Design icons";
						await this.plugin.saveSettings();
						await this.plugin.reloadIcons();
					}),
			);

		new Setting(containerEl).setName("Fonts").setHeading();
		new Setting(containerEl)
			.setName("Font folder")
			.setDesc("Your own fonts are kept here as TTF, OTF, WOFF or WOFF2 files, and can be used in every design.")
			.addText((t) =>
				t
					.setPlaceholder("Design fonts")
					.setValue(s.fontFolder)
					.onChange(async (v) => {
						s.fontFolder = v.trim() || "Design fonts";
						await this.plugin.saveSettings();
						await this.plugin.reloadFonts();
					}),
			);

		this.displayImport(containerEl);
		if (Platform.isDesktopApp) this.displayCapture(containerEl);
		if (Platform.isDesktopApp) this.displayAgentServer(containerEl);
		this.displaySupport(containerEl);
	}

	/** Where files brought into a design are saved. */
	private displayImport(containerEl: HTMLElement): void {
		const s = this.plugin.settings;
		new Setting(containerEl).setName("Imported files").setHeading();
		this.saveLocation(containerEl, {
			name: "Where to save imported files",
			desc: "Images you paste or drop on a design, and pictures inside an SVG you import. A file that is already there is used again.",
			location: s.importLocation,
			setLocation: (v) => (s.importLocation = v),
			folderName: "Import folder",
			help: "assets → a folder beside the design · ../assets → up one level · /Assets → from the vault root. {{design}} is the design's name.",
			folder: s.importFolder,
			setFolder: (v) => (s.importFolder = v),
			fallback: DEFAULT_IMPORT_FOLDER,
			example: (design) => ({ says: "Importing into", at: importFolderFor(s.importFolder, design) }),
		});
	}

	/** Where captured images are saved. */
	private displayCapture(containerEl: HTMLElement): void {
		const s = this.plugin.settings;
		new Setting(containerEl).setName("Website capture").setHeading();
		this.saveLocation(containerEl, {
			name: "Where to save captured images",
			desc: "Where Obsidian puts attachments follows Files and links → Default location for new attachments, with a Captures folder there and a folder in it for each site.",
			location: s.captureLocation,
			setLocation: (v) => (s.captureLocation = v),
			folderName: "Capture folder",
			help: "Captures → a folder beside the design · ../assets → up one level · /Assets → from the vault root. {{site}} is the site's name and {{design}} the design's.",
			folder: s.captureFolder,
			setFolder: (v) => (s.captureFolder = v),
			fallback: DEFAULT_CAPTURE_FOLDER,
			example: (design) => ({ says: "Capturing example.com into", at: captureFolderFor(s.captureFolder, design, "example.com") }),
		});
	}

	/** A choice between Obsidian's attachments and a folder of the user's own, with an example of where files end up. */
	private saveLocation(
		containerEl: HTMLElement,
		o: {
			name: string;
			desc: string;
			location: "obsidian" | "plugin";
			setLocation: (v: "obsidian" | "plugin") => void;
			folderName: string;
			help: string;
			folder: string;
			setFolder: (v: string) => void;
			fallback: string;
			example: (design: string) => { says: string; at: string };
		},
	): void {
		new Setting(containerEl)
			.setName(o.name)
			.setDesc(o.desc)
			.addDropdown((d) =>
				d
					.addOption("obsidian", "Where Obsidian puts attachments")
					.addOption("plugin", "In the folder set below")
					.setValue(o.location)
					.onChange(async (v) => {
						o.setLocation(v === "plugin" ? "plugin" : "obsidian");
						folder.settingEl.toggle(v === "plugin");
						await this.plugin.saveSettings();
					}),
			);
		const folder = new Setting(containerEl).setName(o.folderName);
		folder.descEl.createDiv({ text: o.help });
		const example = folder.descEl.createDiv({ cls: "dc-setting-example" });
		const show = () => {
			const design = this.plugin.lastDesignPath ?? "Designs/App.design";
			example.empty();
			example.removeClass("is-error");
			try {
				const { says, at } = o.example(design);
				example.appendText(`${says} ${design.split("/").pop()?.replace(/\.[^.]*$/, "")} saves to `);
				example.createEl("code", { text: at || "the vault root" });
			} catch (err) {
				example.addClass("is-error");
				example.setText((err as Error).message);
			}
		};
		folder.addText((t) => {
			const set = async (v: string) => {
				o.setFolder(v.trim() || o.fallback);
				show();
				await this.plugin.saveSettings();
			};
			t.setPlaceholder(o.fallback)
				.setValue(o.folder.trim() || o.fallback)
				.onChange((v) => void set(v));
			// Always shows the folder in use, so an emptied box fills in again.
			t.inputEl.addEventListener("blur", () => {
				if (!t.getValue().trim()) t.setValue(o.fallback);
			});
			new FolderSuggest(this.app, t.inputEl, (v) => void set(v), true);
		});
		folder.settingEl.toggle(o.location === "plugin");
		show();
	}

	/** The agent server: on or off, its port and token, and how to connect an agent. */
	private displayAgentServer(containerEl: HTMLElement): void {
		const s = this.plugin.settings;
		new Setting(containerEl).setName("Agent server").setHeading();
		containerEl.createEl("p", {
			cls: "setting-item-description",
			text: "Lets coding agents read and edit your designs. The server only accepts connections from this computer and needs the token below.",
		});

		new Setting(containerEl)
			.setName("Enable agent server")
			.setDesc(this.plugin.mcpStatus())
			.addToggle((t) =>
				t.setValue(s.mcpEnabled).onChange(async (v) => {
					s.mcpEnabled = v;
					await this.plugin.saveSettings();
					await this.plugin.restartMcp();
					this.display();
				}),
			);

		new Setting(containerEl)
			.setName("Show the agent on the canvas")
			.setDesc("A small character walks to the layers an agent is reading or changing and says what it is doing.")
			.addToggle((t) =>
				t.setValue(s.agentCompanion).onChange(async (v) => {
					s.agentCompanion = v;
					await this.plugin.saveSettings();
					if (!v) this.plugin.hideAgentCompanions();
				}),
			);

		new Setting(containerEl)
			.setName("Port")
			.setDesc("Port on 127.0.0.1 the server listens on.")
			.addText((t) =>
				t.setValue(String(s.mcpPort)).onChange(async (v) => {
					const port = Number(v);
					if (!Number.isInteger(port) || port < 1024 || port > 65535) return;
					s.mcpPort = port;
					await this.plugin.saveSettings();
				}),
			)
			.addButton((b) =>
				b.setButtonText("Apply").onClick(async () => {
					await this.plugin.restartMcp();
					this.display();
				}),
			);

		new Setting(containerEl)
			.setName("Token")
			.setDesc("Agents send this with every request. Make a new one to cut off agents that have the old one.")
			.addText((t) => {
				t.setValue(s.mcpToken).setDisabled(true);
				t.inputEl.type = "password";
				t.inputEl.addClass("dc-token");
			})
			.addButton((b) =>
				b.setButtonText("Copy").onClick(async () => {
					await navigator.clipboard.writeText(s.mcpToken);
					new Notice("Token copied");
				}),
			)
			.addButton((b) =>
				b.setButtonText("New token").onClick(async () => {
					s.mcpToken = newToken();
					await this.plugin.saveSettings();
					await this.plugin.restartMcp();
					this.display();
				}),
			);

		const url = `http://127.0.0.1:${s.mcpPort}/mcp`;
		new Setting(containerEl)
			.setName("Connect an agent")
			.setDesc(`Endpoint: ${url}. Copy a command or configuration that adds this server to an agent that supports MCP over HTTP. The command adds it for every folder, so helper agents started anywhere can use it too.`)
			.addButton((b) =>
				b.setButtonText("Copy command").onClick(async () => {
					await navigator.clipboard.writeText(`claude mcp add --scope user --transport http design-canvas ${url} --header "Authorization: Bearer ${s.mcpToken}"`);
					new Notice("Command copied");
				}),
			)
			.addButton((b) =>
				b.setButtonText("Copy JSON").onClick(async () => {
					const json = { mcpServers: { "design-canvas": { type: "http", url, headers: { Authorization: `Bearer ${s.mcpToken}` } } } };
					await navigator.clipboard.writeText(JSON.stringify(json, null, 2));
					new Notice("Configuration copied");
				}),
			);

		new Setting(containerEl)
			.setName("Test the connection")
			.setDesc("Checks that the server answers, that your shell's proxy settings leave this computer out, and whether Claude Code sees the server. On a company network with a proxy, NO_PROXY should include 127.0.0.1 and localhost.")
			.addButton((b) =>
				b.setButtonText("Test connection").onClick(async () => {
					b.setDisabled(true);
					await showConnectionCheck(results, s.mcpPort, s.mcpToken);
					b.setDisabled(false);
				}),
			);
		const results = containerEl.createDiv({ cls: "dc-check-results" });
	}

	/** Buy me a coffee, then the author's other plugins that go well with this one. */
	private displaySupport(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("Support").setHeading();
		new Setting(containerEl)
			.setName("Buy me a coffee")
			.setDesc("Design Canvas is free and built by one person. If it saves you time, a coffee helps keep it going.")
			.addButton((b) => b.setButtonText("Buy me a coffee").onClick(() => window.open("https://buymeacoffee.com/notenerd", "_blank")));

		new Setting(containerEl).setName("Related plugins").setHeading();
		containerEl.createEl("p", { cls: "setting-item-description", text: "Other community plugins that pair well with Design Canvas." });
		for (const p of RELATED_PLUGINS) {
			const row = new Setting(containerEl)
				.setName(p.name)
				.setDesc(p.desc)
				.addButton((b) => b.setButtonText("View plugin").onClick(() => window.open(p.url, "_blank")));
			row.settingEl.addClass("dc-related-plugin");
			const tile = createDiv({ cls: "dc-related-plugin-icon", attr: { "aria-hidden": "true" } });
			setIcon(tile, p.icon);
			row.settingEl.prepend(tile);
		}
	}
}
