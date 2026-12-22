import { App, FileSystemAdapter, Modal, Notice, Setting, TFile, normalizePath } from "obsidian";
import type { AgentIdentity } from "./mcp/protocol";
import { MAX_TEAM, TEAM_COLORS, type TeamMember, type TeamMode, teamBrief } from "./mcp/team-brief";
import type { Editor } from "./engine/editor";

/**
 * Several agents on one design at once, started in Terminus: each gets its
 * own token, a colour, a terminal and the frames it may change.
 */

/** An agent started for a job, as saved in settings so its token keeps working across restarts for a while. */
export interface StoredAgent extends AgentIdentity {
	token: string;
	/** Its terminal's id in Terminus, to bring it forward. */
	terminal: string | null;
	created: number;
}

/** Agents' tokens stop working after this long. */
export const AGENT_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

interface TerminusApi {
	version: number;
	startAgents(spec: {
		group: { name: string; note?: string };
		agents: { name: string; prompt: string; args?: string[]; color?: string }[];
	}): Promise<{ groupId: string; terminals: { name: string; id: string }[] }>;
	showTerminal?(id: string): Promise<boolean>;
}

/** Terminus's API, when it's installed, turned on and new enough to start agents. */
export function terminusApi(app: App): TerminusApi | null {
	const plugins = (app as unknown as { plugins?: { getPlugin(id: string): { api?: unknown } | null } }).plugins;
	const api = plugins?.getPlugin("terminus")?.api as TerminusApi | undefined;
	return api && api.version >= 2 && typeof api.startAgents === "function" ? api : null;
}

/** What the plugin offers the dialog. */
export interface TeamHost {
	readonly app: App;
	readonly manifestDir: string;
	serverUrl(): string;
	/** Turns the agent server on if it's off; resolves to whether it's running. */
	ensureServer(): Promise<boolean>;
	addAgents(agents: StoredAgent[]): Promise<void>;
}

function randomId(): string {
	const b = new Uint8Array(6);
	window.crypto.getRandomValues(b);
	return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

function randomToken(): string {
	const b = new Uint8Array(16);
	window.crypto.getRandomValues(b);
	return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** The frames a job can use: the selected top-level frames (or components) of the page. */
export function teamFrames(ed: Editor): string[] {
	return ed.topSelection().filter((id) => {
		const n = ed.doc.get(id);
		return !!n && (n.type === "frame" || n.isComponent === true) && n.parent === ed.pageId;
	});
}

/** Copies a frame for each variation, side by side to its right. Returns the copies. */
function makeVariationFrames(ed: Editor, frameId: string, count: number): string[] {
	const src = ed.doc.must(frameId);
	const copies: string[] = [];
	ed.transact("Make frames for variations", (tx) => {
		for (let k = 1; k <= count; k++) {
			const [copy] = ed.duplicate(tx, [frameId], { x: (src.width + 80) * k, y: 0 });
			tx.update(copy, { name: `${src.name} · Variation ${k}` });
			copies.push(copy);
		}
	});
	ed.select(copies);
	return copies;
}

export async function startTeam(host: TeamHost, ed: Editor, file: TFile, o: { mode: TeamMode; count: number; brief: string; frames: string[] }): Promise<void> {
	const api = terminusApi(host.app);
	if (!api) throw new Error("Terminus isn't installed, turned on, or new enough.");
	if (!(await host.ensureServer())) throw new Error("The agent server couldn't start. Check its port in settings.");
	const adapter = host.app.vault.adapter;
	if (!(adapter instanceof FileSystemAdapter)) throw new Error("Starting agents needs the desktop app.");

	const frameIds = o.mode === "variations" ? makeVariationFrames(ed, o.frames[0], o.count) : o.frames.slice(0, MAX_TEAM);
	const members: TeamMember[] = frameIds.map((id, i) => ({
		name: o.mode === "variations" ? `Variation ${i + 1}` : ed.doc.must(id).name,
		frameId: id,
		frameName: ed.doc.must(id).name,
	}));
	const dir = normalizePath(`${host.manifestDir}/agents`);
	if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
	const agents: StoredAgent[] = [];
	const launches = [];
	for (const [i, m] of members.entries()) {
		const color = TEAM_COLORS[i % TEAM_COLORS.length];
		const agent: StoredAgent = { id: randomId(), name: m.name, color: color.value, file: file.path, frames: [m.frameId], token: randomToken(), terminal: null, created: Date.now() };
		// Each agent connects with its own token, from a configuration file only it is started with.
		const config = { mcpServers: { "design-canvas": { type: "http", url: host.serverUrl(), headers: { Authorization: `Bearer ${agent.token}` } } } };
		const rel = `${dir}/${agent.id}.json`;
		await adapter.write(rel, JSON.stringify(config, null, 2));
		agents.push(agent);
		launches.push({
			name: m.name,
			color: color.name,
			prompt: teamBrief({ mode: o.mode, file: file.path, brief: o.brief, member: m, index: i, members }),
			args: ["--mcp-config", adapter.getFullPath(rel), "--allowedTools", "mcp__design-canvas"],
		});
	}
	await host.addAgents(agents);
	const what = o.mode === "variations" ? "variations" : "split";
	const res = await api.startAgents({ group: { name: `${file.basename} ${what}`, note: file.path }, agents: launches });
	for (const [i, t] of res.terminals.entries()) if (agents[i]) agents[i].terminal = t.id;
	await host.addAgents([]);
	new Notice(`Started ${res.terminals.length} agent${res.terminals.length === 1 ? "" : "s"} in Terminus.`);
}

export class TeamModal extends Modal {
	private mode: TeamMode;
	private count = 3;
	private brief = "";

	constructor(
		private readonly host: TeamHost,
		private readonly ed: Editor,
		private readonly file: TFile,
	) {
		super(host.app);
		this.mode = teamFrames(ed).length > 1 ? "split" : "variations";
	}

	onOpen(): void {
		this.setTitle("Send to agents in Terminus");
		this.render();
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("dc-team");
		const frames = teamFrames(this.ed);
		const api = terminusApi(this.app);
		if (!api) {
			contentEl.createEl("p", { text: "Agents start in Terminus, which runs Claude Code in Obsidian's terminal tabs. Install or update it, turn it on, then try again." });
			new Setting(contentEl).addButton((b) => b.setButtonText("Close").onClick(() => this.close()));
			return;
		}
		if (!frames.length) {
			contentEl.createEl("p", { text: "Select a frame on the page first: agents work on frames, one each." });
			new Setting(contentEl).addButton((b) => b.setButtonText("Close").onClick(() => this.close()));
			return;
		}
		const names = frames.map((id) => `“${this.ed.doc.must(id).name}”`);
		new Setting(contentEl)
			.setName("Work")
			.addDropdown((d) =>
				d
					.addOption("variations", "Make variations")
					.addOption("split", "Split the work by frame")
					.setValue(this.mode)
					.onChange((v) => {
						this.mode = v as TeamMode;
						this.render();
					}),
			);
		if (this.mode === "variations") {
			new Setting(contentEl)
				.setName("Agents")
				.setDesc(`Each gets a copy of ${names[0]} next to it, and its own direction.`)
				.addSlider((s) =>
					s
						.setLimits(2, MAX_TEAM, 1)
						.setValue(this.count)
						.setDynamicTooltip()
						.onChange((v) => {
							this.count = v;
							summary.setText(this.summary(frames.length));
						}),
				);
		} else if (frames.length < 2) {
			contentEl.createEl("p", { cls: "setting-item-description", text: "Select two or more frames to split the work: each agent takes one." });
		}
		const briefEl = contentEl.createEl("textarea", { cls: "dc-team-brief", attr: { rows: "4", placeholder: "What should they do? For example: make the sign-up screens feel calmer and more premium." } });
		briefEl.value = this.brief;
		briefEl.addEventListener("input", () => (this.brief = briefEl.value));
		const summary = contentEl.createEl("p", { cls: "setting-item-description", text: this.summary(frames.length) });
		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText("Start in Terminus")
					.setCta()
					.setDisabled(this.mode === "split" && frames.length < 2)
					.onClick(async () => {
						b.setDisabled(true).setButtonText("Starting…");
						try {
							await startTeam(this.host, this.ed, this.file, { mode: this.mode, count: this.count, brief: this.brief, frames });
							this.close();
						} catch (err) {
							new Notice(`Couldn't start the agents: ${err instanceof Error ? err.message : String(err)}`);
							b.setDisabled(false).setButtonText("Start in Terminus");
						}
					}),
			);
		window.setTimeout(() => briefEl.focus(), 0);
	}

	private summary(frames: number): string {
		const n = this.mode === "variations" ? this.count : Math.min(frames, MAX_TEAM);
		return `Opens a Terminus group with ${n} Claude Code session${n === 1 ? "" : "s"}, each with its own colour on the canvas. Each may change only its own frame. Questions and permission prompts show in Terminus's agent inbox.`;
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
