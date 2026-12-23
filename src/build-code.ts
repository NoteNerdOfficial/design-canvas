import { Modal, Notice, Platform, TFile, setIcon } from "obsidian";
import type { Editor } from "./engine/editor";
import { codeBrief } from "./mcp/handoff";
import { TEAM_MODELS } from "./mcp/team-brief";
import { dropdown } from "./view/popover";
import { type TeamHost, launchAgents, terminusApi } from "./team";

/** True when the path is a folder on this computer. */
function isFolder(path: string): boolean {
	if (!Platform.isDesktopApp || !path) return false;
	// Electron's require, present on desktop only; checked above.
	const load = (window as unknown as { require?: (id: string) => unknown }).require;
	if (!load) return false;
	try {
		const fs = load("fs") as { statSync(p: string): { isDirectory(): boolean } };
		return fs.statSync(path).isDirectory();
	} catch {
		return false;
	}
}

/** A folder typed with ~ or quotes, as a plain full path. */
function cleanFolder(input: string): string {
	let p = input.trim().replace(/^(["'])(.*)\1$/, "$2");
	const home = (window as unknown as { process?: { env?: Record<string, string | undefined> } }).process?.env?.HOME;
	if (home && (p === "~" || p.startsWith("~/"))) p = home + p.slice(1);
	return p.length > 1 ? p.replace(/[\\/]+$/, "") : p;
}

/**
 * Builds a frame in the user's codebase: asks for the codebase folder and
 * anything to add, then starts an agent in Terminus with that folder open
 * to it, or copies the prompt to give an agent of the user's own.
 */
export class BuildCodeModal extends Modal {
	private folder: string;
	private extra = "";
	private model: string;
	private starting = false;

	constructor(
		private readonly host: TeamHost,
		private readonly ed: Editor,
		private readonly file: TFile,
		private readonly frameId: string,
	) {
		super(host.app);
		this.folder = host.codeFolder;
		this.model = TEAM_MODELS.some((m) => m.value === host.model) ? host.model : "";
	}

	onOpen(): void {
		this.modalEl.addClass("dc-team-modal");
		this.setTitle("Build in code");
		this.render();
	}

	private prompt(): string {
		const n = this.ed.doc.must(this.frameId);
		return codeBrief({ design: this.file.path, frameId: n.id, frameName: n.name, folder: cleanFolder(this.folder) || "(the codebase's folder)", extra: this.extra });
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("dc-team");
		const n = this.ed.doc.must(this.frameId);
		const chips = contentEl.createDiv({ cls: "dc-team-frames" });
		const chip = chips.createDiv({ cls: "dc-team-frame" });
		setIcon(chip.createSpan({ cls: "dc-team-frame-icon" }), n.isComponent ? "component" : "frame");
		chip.createSpan({ cls: "dc-team-frame-name", text: n.name });
		chip.createSpan({ cls: "dc-team-frame-size", text: `${Math.round(n.width)} × ${Math.round(n.height)}` });

		contentEl.createDiv({
			cls: "dc-team-note-steps",
			text: "An agent looks around your codebase, then builds the frame in its own framework and style, reusing its components and tokens. It gets a picture of the frame, the notes behind it and generated code to work from, and compares its result with the picture.",
		});

		contentEl.createEl("label", { cls: "dc-team-label", text: "Codebase folder", attr: { for: "dc-code-folder" } });
		const folder = contentEl.createEl("input", { cls: "dc-team-input", type: "text", attr: { id: "dc-code-folder", placeholder: "~/code/my-app", spellcheck: "false" } });
		folder.value = this.folder;
		const status = contentEl.createDiv({ cls: "dc-team-field-hint" });
		const check = () => {
			const p = cleanFolder(this.folder);
			const ok = isFolder(p);
			status.setText(!p ? "The folder of the app to build it in." : ok ? "Found the folder." : "No folder at that path on this computer.");
			status.toggleClass("is-error", !!p && !ok);
			return ok;
		};
		folder.addEventListener("input", () => {
			this.folder = folder.value;
			check();
			sync();
		});

		const api = terminusApi(this.app);
		if (api) {
			const modelRow = contentEl.createDiv({ cls: "dc-team-head dc-team-model" });
			modelRow.createSpan({ cls: "dc-team-label", text: "Model" });
			dropdown<string>(
				modelRow,
				TEAM_MODELS,
				(v) => {
					this.model = v;
					void this.host.setModel(v);
				},
				{ title: "Model for the agent. Default uses the model Claude Code is set to.", cls: "dc-team-lean" },
			).set(this.model);
		}

		contentEl.createEl("label", { cls: "dc-team-label", text: "Anything to add", attr: { for: "dc-code-extra" } });
		const extra = contentEl.createEl("textarea", { cls: "dc-team-brief", attr: { id: "dc-code-extra", rows: "2", placeholder: "Optional. For example: put it at /settings and reuse our card component." } });
		extra.value = this.extra;
		extra.addEventListener("input", () => (this.extra = extra.value));

		const foot = this.modalEl.querySelector(".dc-team-foot") ?? this.modalEl.createDiv({ cls: "dc-team-foot" });
		foot.empty();
		const where = foot.createDiv({ cls: "dc-team-where" });
		const on = TEAM_MODELS.find((m) => m.value === this.model && m.value);
		where.createSpan({
			text: api
				? `One Claude Code session${on ? ` on ${on.label}` : ""} in Terminus, with the codebase folder open to it. Design tools run without asking; changes to your code ask first.`
				: "To start the agent here, install or update Terminus. Or copy the prompt for an agent of your own that has the design-canvas tools connected.",
		});
		const buttons = foot.createDiv({ cls: "dc-team-buttons" });
		const copy = buttons.createEl("button", { text: "Copy prompt" });
		copy.addEventListener("click", () => {
			if (cleanFolder(this.folder)) void this.host.setCodeFolder(cleanFolder(this.folder));
			void navigator.clipboard.writeText(this.prompt()).then(() => new Notice("Prompt copied. Give it to an agent that has the design-canvas tools connected."));
		});
		const go = api ? buttons.createEl("button", { cls: "mod-cta", text: "Start building" }) : null;
		const sync = () => {
			if (go) go.disabled = this.starting || !isFolder(cleanFolder(this.folder));
		};
		const start = async () => {
			if (!go || this.starting || !check()) return;
			this.starting = true;
			go.disabled = true;
			go.setText("Starting…");
			try {
				const dir = cleanFolder(this.folder);
				await this.host.setCodeFolder(dir);
				if (!(await this.host.ensureServer())) throw new Error("The agent server couldn't start. Check its port in settings.");
				await launchAgents(this.host, this.file, `Build ${n.name}`, [{ name: `Build ${n.name}`, frames: [n.id], prompt: this.prompt(), args: ["--add-dir", dir] }], this.model);
				new Notice(`Started an agent in Terminus to build ${n.name}.`);
				this.close();
			} catch (err) {
				new Notice(`Couldn't start the agent: ${err instanceof Error ? err.message : String(err)}`);
				this.starting = false;
				this.render();
			}
		};
		go?.addEventListener("click", () => void start());
		extra.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
				e.preventDefault();
				void start();
			}
		});
		check();
		sync();
		window.setTimeout(() => (this.folder ? extra : folder).focus(), 0);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
