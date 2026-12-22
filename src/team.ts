import { App, FileSystemAdapter, Modal, Notice, TFile, normalizePath, setIcon } from "obsidian";
import { dropdown } from "./view/popover";
import type { AgentIdentity } from "./mcp/protocol";
import { MAX_TEAM, TEAM_COLORS, TEAM_MODELS, type TeamMember, type TeamMode, VARIATION_LEANS, modelArgs, teamBrief } from "./mcp/team-brief";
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
	/** The model picked last time, as a Claude Code alias; empty for Claude Code's default. */
	readonly model: string;
	setModel(model: string): Promise<void>;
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

export async function startTeam(host: TeamHost, ed: Editor, file: TFile, o: { mode: TeamMode; count: number; brief: string; frames: string[]; leans?: number[]; model?: string }): Promise<void> {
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
			prompt: teamBrief({ mode: o.mode, file: file.path, brief: o.brief, member: m, index: i, members, lean: o.mode === "variations" ? o.leans?.[i] : undefined }),
			args: [...modelArgs(o.model), "--mcp-config", adapter.getFullPath(rel), "--allowedTools", "mcp__design-canvas"],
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
	/** The direction picked for each variation, by index into VARIATION_LEANS. */
	private leans: number[] = Array.from({ length: MAX_TEAM }, (_, i) => i % (VARIATION_LEANS.length - 1));
	private starting = false;
	private model: string;

	constructor(
		private readonly host: TeamHost,
		private readonly ed: Editor,
		private readonly file: TFile,
	) {
		super(host.app);
		this.model = TEAM_MODELS.some((m) => m.value === host.model) ? host.model : "";
		this.mode = teamFrames(ed).length > 1 ? "split" : "variations";
	}

	onOpen(): void {
		this.modalEl.addClass("dc-team-modal");
		this.setTitle("Send to agents");
		this.render();
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("dc-team");
		const frames = teamFrames(this.ed);
		const api = terminusApi(this.app);
		if (!api || !frames.length) return this.renderBlocked(!api ? "terminus" : "frames");

		// What they'll work on.
		const chips = contentEl.createDiv({ cls: "dc-team-frames" });
		for (const id of frames.slice(0, 6)) {
			const n = this.ed.doc.must(id);
			const chip = chips.createDiv({ cls: "dc-team-frame" });
			setIcon(chip.createSpan({ cls: "dc-team-frame-icon" }), n.isComponent ? "component" : "frame");
			chip.createSpan({ cls: "dc-team-frame-name", text: n.name });
			chip.createSpan({ cls: "dc-team-frame-size", text: `${Math.round(n.width)} × ${Math.round(n.height)}` });
		}
		if (frames.length > 6) chips.createDiv({ cls: "dc-team-frame is-more", text: `+${frames.length - 6} more` });

		// The kind of work, as two cards.
		const modes = contentEl.createDiv({ cls: "dc-team-modes", attr: { role: "radiogroup", "aria-label": "Kind of work" } });
		const card = (mode: TeamMode, icon: string, title: string, desc: string, disabled: string | null) => {
			const b = modes.createEl("button", { cls: "dc-team-mode", attr: { role: "radio", "aria-checked": String(this.mode === mode) } });
			b.toggleClass("is-active", this.mode === mode);
			setIcon(b.createSpan({ cls: "dc-team-mode-icon" }), icon);
			const t = b.createSpan({ cls: "dc-team-mode-text" });
			t.createSpan({ cls: "dc-team-mode-title", text: title });
			t.createSpan({ cls: "dc-team-mode-desc", text: disabled ?? desc });
			if (disabled) b.disabled = true;
			b.addEventListener("click", () => {
				this.mode = mode;
				this.render();
			});
		};
		card("variations", "copy", "Variations", frames.length > 1 ? `Copies of “${this.ed.doc.must(frames[0]).name}”, one per agent, each in its own direction.` : "Copies of this frame beside it, one per agent, each in its own direction.", null);
		card("split", "columns-3", "Split the work", "Each selected frame goes to its own agent, kept consistent.", frames.length < 2 ? "Select two or more frames to split them between agents." : null);

		// The agents, one row each, in the colours their characters and terminals will have.
		const agentsHead = contentEl.createDiv({ cls: "dc-team-head" });
		agentsHead.createSpan({ cls: "dc-team-label", text: "Agents" });
		const n = this.mode === "variations" ? this.count : Math.min(frames.length, MAX_TEAM);
		if (this.mode === "variations") {
			const stepper = agentsHead.createDiv({ cls: "dc-team-stepper" });
			const step = (d: number, icon: string, label: string, disabled: boolean) => {
				const b = stepper.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
				setIcon(b, icon);
				b.disabled = disabled;
				b.addEventListener("click", () => {
					this.count = Math.max(2, Math.min(MAX_TEAM, this.count + d));
					this.render();
				});
			};
			step(-1, "minus", "Fewer agents", this.count <= 2);
			stepper.createSpan({ cls: "dc-team-count", text: String(this.count) });
			step(1, "plus", "More agents", this.count >= MAX_TEAM);
		} else agentsHead.createSpan({ cls: "dc-team-count", text: String(n) });
		const rows = contentEl.createDiv({ cls: "dc-team-agents" });
		for (let i = 0; i < n; i++) {
			const row = rows.createDiv({ cls: "dc-team-agent" });
			const dot = row.createSpan({ cls: "dc-team-dot" });
			dot.style.setProperty("--dc-team-color", TEAM_COLORS[i % TEAM_COLORS.length].value);
			if (this.mode === "variations") {
				row.createSpan({ cls: "dc-team-agent-name", text: `Variation ${i + 1}` });
				const d = dropdown<string>(
					row,
					VARIATION_LEANS.map((l, k) => ({ value: String(k), label: l.label })),
					(v) => (this.leans[i] = Number(v)),
					{ title: `Direction for variation ${i + 1}`, cls: "dc-team-lean" },
				);
				d.set(String(this.leans[i]));
			} else {
				row.createSpan({ cls: "dc-team-agent-name", text: this.ed.doc.must(frames[i]).name });
				row.createSpan({ cls: "dc-team-agent-note", text: `Agent ${i + 1}` });
			}
		}

		// The model they run on, remembered for next time.
		const modelRow = contentEl.createDiv({ cls: "dc-team-head dc-team-model" });
		modelRow.createSpan({ cls: "dc-team-label", text: "Model" });
		const pick = dropdown<string>(
			modelRow,
			TEAM_MODELS,
			(v) => {
				this.model = v;
				void this.host.setModel(v);
				this.render();
			},
			{ title: "Model for every agent. Default uses the model Claude Code is set to.", cls: "dc-team-lean" },
		);
		pick.set(this.model);

		// The brief.
		contentEl.createEl("label", { cls: "dc-team-label", text: "Brief", attr: { for: "dc-team-brief" } });
		const briefEl = contentEl.createEl("textarea", {
			cls: "dc-team-brief",
			attr: { id: "dc-team-brief", rows: "3", placeholder: this.mode === "variations" ? "What should the variations explore? For example: a calmer, more premium sign-up." : "What should each agent do with its frame? For example: apply the new brand colours." },
		});
		briefEl.value = this.brief;
		briefEl.addEventListener("input", () => (this.brief = briefEl.value));

		// Footer: where they run, and start.
		const foot = this.modalEl.querySelector(".dc-team-foot") ?? this.modalEl.createDiv({ cls: "dc-team-foot" });
		foot.empty();
		const where = foot.createDiv({ cls: "dc-team-where" });
		where.createSpan({ cls: "dc-team-ready" });
		const on = TEAM_MODELS.find((m) => m.value === this.model && m.value);
		where.createSpan({ text: `${n} Claude Code session${n === 1 ? "" : "s"}${on ? ` on ${on.label}` : ""} in a new Terminus group. Design tools run without asking; anything else asks in the agent inbox.` });
		const buttons = foot.createDiv({ cls: "dc-team-buttons" });
		buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
		const go = buttons.createEl("button", { cls: "mod-cta", text: this.starting ? "Starting…" : `Start ${n} agent${n === 1 ? "" : "s"}` });
		go.disabled = this.starting || (this.mode === "split" && frames.length < 2);
		const start = async () => {
			if (go.disabled) return;
			this.starting = true;
			go.disabled = true;
			go.setText("Starting…");
			try {
				await startTeam(this.host, this.ed, this.file, { mode: this.mode, count: this.count, brief: this.brief, frames, leans: this.leans, model: this.model });
				this.close();
			} catch (err) {
				new Notice(`Couldn't start the agents: ${err instanceof Error ? err.message : String(err)}`);
				this.starting = false;
				this.render();
			}
		};
		go.addEventListener("click", () => void start());
		briefEl.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
				e.preventDefault();
				void start();
			}
		});
		window.setTimeout(() => briefEl.focus(), 0);
	}

	/** Why nothing can start yet, and what to do about it. */
	private renderBlocked(why: "terminus" | "frames"): void {
		const box = this.contentEl.createDiv({ cls: "dc-team-blocked" });
		setIcon(box.createDiv({ cls: "dc-team-blocked-icon" }), why === "terminus" ? "terminal-square" : "frame");
		box.createDiv({ cls: "dc-team-blocked-title", text: why === "terminus" ? "Terminus is needed" : "Select a frame first" });
		box.createDiv({
			cls: "dc-team-blocked-text",
			text: why === "terminus" ? "Agents run as Claude Code sessions in Terminus. Install or update it from Community plugins, turn it on, then try again." : "Agents work on frames: select one to make variations of it, or several to split them between agents.",
		});
		this.modalEl.querySelector(".dc-team-foot")?.remove();
		const foot = this.modalEl.createDiv({ cls: "dc-team-foot" });
		foot.createDiv({ cls: "dc-team-where" });
		foot.createDiv({ cls: "dc-team-buttons" }).createEl("button", { text: "Close" }).addEventListener("click", () => this.close());
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
