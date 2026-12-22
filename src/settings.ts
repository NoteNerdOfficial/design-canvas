import { App, Notice, Platform, PluginSettingTab, Setting } from "obsidian";
import type DesignCanvasPlugin from "./main";
import { showConnectionCheck } from "./connection-check";
import { DEFAULT_VIEW_OPTIONS, ViewOptions } from "./engine/editor";
import type { StoredAgent } from "./team";
import { openWelcome } from "./welcome";

export interface DesignCanvasSettings {
	mcpEnabled: boolean;
	mcpPort: number;
	mcpToken: string;
	templateFolder: string;
	/** Floating panels the user collapsed, and the left panel's open tab. */
	panels: { left: boolean; right: boolean; tab: string; leftWidth?: number };
	/** Show a character on the canvas that follows what an agent is doing. */
	agentCompanion: boolean;
	/** Vault folder of imported icons: SVG files, one subfolder per set. */
	iconFolder: string;
	/** Snapping and grids, the same in every design. */
	view: ViewOptions;
	/** Agents started for a job in Terminus, each with its own token. */
	agents: StoredAgent[];
	/** The welcome design was offered once, after install. */
	welcomeOffered: boolean;
}

export const DEFAULT_SETTINGS: DesignCanvasSettings = {
	mcpEnabled: false,
	mcpPort: 7860,
	mcpToken: "",
	templateFolder: "",
	panels: { left: true, right: true, tab: "layers" },
	agentCompanion: true,
	view: DEFAULT_VIEW_OPTIONS,
	iconFolder: "Design icons",
	agents: [],
	welcomeOffered: false,
};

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

		new Setting(containerEl)
			.setName("Welcome design")
			.setDesc("Samples of every effect and shader fill, layout, components, tokens and agents, with things to try. Made in your vault the first time you open it.")
			.addButton((b) => b.setButtonText("Open").onClick(() => void openWelcome(this.plugin)));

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

		if (!Platform.isDesktopApp) return;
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
}
