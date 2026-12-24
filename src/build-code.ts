import { Modal, Notice, Platform, setIcon, setTooltip } from "obsidian";
import { exportPng } from "./engine/export";
import type { DesignView } from "./view/DesignView";
import type { Editor } from "./engine/editor";
import { type CodeMatch, codeBrief } from "./mcp/handoff";
import { TEAM_MODELS } from "./mcp/team-brief";
import { dropdown } from "./view/popover";
import { TERMINUS_FIX, type TeamHost, fixTerminus, launchAgents, terminusApi, terminusState, whenTerminusReady } from "./team";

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

/** What the agent does, in order. */
const STEPS: ((frame: string, match: CodeMatch) => string)[] = [
	() => "Reads your codebase: its framework, components and tokens",
	(frame, match) => (match === "design" ? `Builds ${frame} to look exactly like the design, in your code's conventions` : `Builds ${frame} with your components and tokens`),
	(_, match) => (match === "design" ? "Checks the result against the picture above" : "Checks it against the picture and lists where it differs"),
];

/** The two answers to "where the design and your code differ". */
const MATCHES: { value: CodeMatch; label: string; desc: string }[] = [
	{ value: "codebase", label: "Keep your codebase's look", desc: "Your components and tokens stay as they are; the design gives the layout and content." },
	{ value: "design", label: "Match the design exactly", desc: "Its colours, sizes and shapes win; new styles are added where your components differ." },
];

/**
 * Builds a frame in the user's codebase: asks for the codebase folder and
 * anything to add, then starts an agent in Terminus with that folder open
 * to it, or copies the prompt to give an agent of the user's own.
 */
export class BuildCodeModal extends Modal {
	private folder: string;
	private extra = "";
	private model: string;
	private match: CodeMatch;
	private starting = false;
	private preview: string | null = null;

	constructor(
		private readonly host: TeamHost,
		private readonly view: DesignView,
		private readonly frameId: string,
	) {
		super(host.app);
		this.folder = host.codeFolder;
		this.match = host.codeMatch === "design" ? "design" : "codebase";
		this.model = TEAM_MODELS.some((m) => m.value === host.model) ? host.model : "";
	}

	private get ed(): Editor {
		return this.view.editor;
	}

	onOpen(): void {
		this.modalEl.addClass("dc-build-modal");
		this.setTitle("Build in your codebase");
		this.render();
		void this.loadPreview();
	}

	private stopWatching: () => void = () => {};

	onClose(): void {
		this.stopWatching();
		this.contentEl.empty();
		if (this.preview) URL.revokeObjectURL(this.preview);
	}

	/** A small picture of the frame for the dialog's head. */
	private async loadPreview(): Promise<void> {
		const n = this.ed.doc.get(this.frameId);
		if (!n) return;
		const scale = Math.min(2, 192 / Math.max(1, n.width, n.height));
		try {
			const png = await exportPng(this.ed.doc, [n.id], this.view.measurer, scale, this.view.images, "image/png", this.view.shaders);
			this.preview = URL.createObjectURL(new Blob([png], { type: "image/png" }));
			const img = this.contentEl.querySelector<HTMLImageElement>(".dc-build-thumb img");
			if (img) {
				img.src = this.preview;
				img.parentElement?.removeClass("is-loading");
			}
		} catch {
			// The dialog works without its picture.
		}
	}

	private prompt(): string {
		const n = this.ed.doc.must(this.frameId);
		return codeBrief({ design: this.view.file?.path ?? "", frameId: n.id, frameName: n.name, folder: cleanFolder(this.folder) || "(the codebase's folder)", extra: this.extra, match: this.match });
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("dc-build");
		const n = this.ed.doc.must(this.frameId);
		const api = terminusApi(this.app);

		// The frame, as a picture with its name.
		const head = contentEl.createDiv({ cls: "dc-build-frame" });
		const thumb = head.createDiv({ cls: "dc-build-thumb" });
		if (!this.preview) thumb.addClass("is-loading");
		const img = thumb.createEl("img", { attr: { alt: "" } });
		if (this.preview) img.src = this.preview;
		const about = head.createDiv({ cls: "dc-build-about" });
		about.createDiv({ cls: "dc-build-name", text: n.name });
		about.createDiv({ cls: "dc-build-meta", text: `${Math.round(n.width)} × ${Math.round(n.height)} · ${this.view.file?.basename ?? ""}` });

		// What the agent does.
		const steps = contentEl.createEl("ol", { cls: "dc-build-steps", attr: { "aria-label": "What the agent does" } });
		const stepEls = STEPS.map(() => steps.createEl("li"));
		const showSteps = () => STEPS.forEach((step, i) => stepEls[i].setText(step(n.name, this.match)));
		showSteps();

		// Where.
		const field = contentEl.createDiv({ cls: "dc-build-field" });
		field.createEl("label", { cls: "dc-build-label", text: "Codebase", attr: { for: "dc-code-folder" } });
		const box = field.createDiv({ cls: "dc-build-input" });
		setIcon(box.createSpan({ cls: "dc-build-input-icon" }), "folder");
		const folder = box.createEl("input", { type: "text", attr: { id: "dc-code-folder", placeholder: "~/code/my-app", spellcheck: "false", "aria-describedby": "dc-code-folder-hint" } });
		folder.value = this.folder;
		const state = box.createSpan({ cls: "dc-build-input-state" });
		const hint = field.createDiv({ cls: "dc-build-hint", attr: { id: "dc-code-folder-hint" } });
		const check = () => {
			const p = cleanFolder(this.folder);
			const ok = isFolder(p);
			box.toggleClass("is-ok", ok);
			box.toggleClass("is-error", !!p && !ok);
			state.empty();
			if (p) setIcon(state, ok ? "check" : "circle-alert");
			hint.setText(!p ? "The folder of the app to build it in." : !ok ? "There's no folder at that path on this computer." : api ? "The first time, Claude Code asks you to trust this folder." : "");
			return ok;
		};

		// Which look wins. Instructions below can still say otherwise.
		const look = contentEl.createEl("fieldset", { cls: "dc-build-field dc-build-match" });
		look.createEl("legend", { cls: "dc-build-label", text: "Where the design and your code differ" });
		const choices = look.createDiv({ cls: "dc-build-choices" });
		for (const m of MATCHES) {
			const choice = choices.createEl("label", { cls: "dc-build-choice" });
			const radio = choice.createEl("input", { type: "radio", attr: { name: "dc-code-match", value: m.value } });
			radio.checked = this.match === m.value;
			choice.toggleClass("is-on", radio.checked);
			const text = choice.createDiv({ cls: "dc-build-choice-text" });
			text.createDiv({ cls: "dc-build-choice-label", text: m.label });
			text.createDiv({ cls: "dc-build-choice-desc", text: m.desc });
			radio.addEventListener("change", () => {
				if (!radio.checked) return;
				this.match = m.value;
				void this.host.setCodeMatch(m.value);
				for (const c of Array.from(choices.children)) c.toggleClass("is-on", c === choice);
				showSteps();
			});
		}

		// Anything else.
		const notes = contentEl.createDiv({ cls: "dc-build-field" });
		const lab = notes.createEl("label", { cls: "dc-build-label", attr: { for: "dc-code-extra" } });
		lab.appendText("Instructions");
		lab.createSpan({ cls: "dc-build-optional", text: "Optional" });
		const extra = notes.createEl("textarea", { cls: "dc-build-extra", attr: { id: "dc-code-extra", rows: "2", placeholder: "For example: put it at /settings and use the design's colours for the buttons." } });
		extra.value = this.extra;
		notes.createDiv({ cls: "dc-build-hint", text: "Where these differ from the choice above, they win." });
		extra.addEventListener("input", () => (this.extra = extra.value));

		// How: Terminus and its model, or the prompt to copy.
		const foot = this.modalEl.querySelector(".dc-build-foot") ?? this.modalEl.createDiv({ cls: "dc-build-foot" });
		foot.empty();
		const where = foot.createDiv({ cls: "dc-build-where" });
		if (api) {
			where.createSpan({ cls: "dc-build-dot" });
			where.createSpan({ text: "Terminus" });
			// No label beside it here, so the default says what it is.
			dropdown<string>(
				where,
				TEAM_MODELS.map((m) => (m.value ? m : { ...m, label: "Default model" })),
				(v) => {
					this.model = v;
					void this.host.setModel(v);
				},
				{ title: "Model for the agent. Default uses the model Claude Code is set to.", cls: "dc-build-model" },
			).set(this.model);
			setTooltip(where, "The agent runs as a Claude Code session in Terminus. Design tools run without asking; changes to your code ask first.");
		} else {
			// Without Terminus: say so, offer the one step that fixes it, and carry on once it's ready.
			const state = terminusState(this.app);
			const fix = TERMINUS_FIX[state === "ready" ? "old" : state];
			where.addClass("is-off");
			const line = where.createSpan();
			line.appendText(`${fix.why} `);
			const link = line.createEl("a", { cls: "dc-build-link", text: fix.action, href: "#" });
			link.addEventListener("click", (e) => {
				e.preventDefault();
				void fixTerminus(this.app, state);
			});
			line.appendText(" to start the agent here, or copy the prompt for an agent of your own.");
			this.stopWatching();
			this.stopWatching = whenTerminusReady(this.app, () => this.render());
		}
		const buttons = foot.createDiv({ cls: "dc-build-buttons" });
		const copy = buttons.createEl("button", { text: "Copy prompt", cls: api ? "" : "mod-cta" });
		setTooltip(copy, "For an agent that has the design-canvas tools connected");
		copy.addEventListener("click", () => {
			if (cleanFolder(this.folder)) void this.host.setCodeFolder(cleanFolder(this.folder));
			void navigator.clipboard.writeText(this.prompt()).then(() => new Notice("Prompt copied. Give it to an agent that has the design-canvas tools connected."));
		});
		const go = api ? buttons.createEl("button", { cls: "mod-cta", text: this.starting ? "Starting…" : "Start building" }) : null;
		const sync = () => {
			if (go) go.disabled = this.starting || !isFolder(cleanFolder(this.folder));
		};
		folder.addEventListener("input", () => {
			this.folder = folder.value;
			check();
			sync();
		});
		const start = async () => {
			if (!go || this.starting || !check()) return;
			this.starting = true;
			go.disabled = true;
			go.setText("Starting…");
			try {
				const dir = cleanFolder(this.folder);
				await this.host.setCodeFolder(dir);
				if (!(await this.host.ensureServer())) throw new Error("The agent server couldn't start. Check its port in settings.");
				const file = this.view.file;
				if (!file) throw new Error("The design has no file.");
				// Started in the codebase (Terminus 1.0.68 and up), Claude Code reads its CLAUDE.md and settings.
				// The folder is opened to it as well, for a Terminus that can't start it there.
				const cwd = (terminusApi(this.app)?.version ?? 0) >= 3 ? { cwd: dir } : {};
				await launchAgents(this.host, file, `Build ${n.name}`, [{ name: `Build ${n.name}`, frames: [n.id], prompt: this.prompt(), args: ["--add-dir", dir], ...cwd }], this.model);
				new Notice(`Started an agent in Terminus to build ${n.name}.`);
				this.close();
			} catch (err) {
				new Notice(`Couldn't start the agent: ${err instanceof Error ? err.message : String(err)}`);
				this.starting = false;
				this.render();
			}
		};
		go?.addEventListener("click", () => void start());
		for (const el of [folder, extra] as HTMLElement[])
			el.addEventListener("keydown", (e: KeyboardEvent) => {
				if (e.key === "Enter" && (e.metaKey || e.ctrlKey || el === folder)) {
					e.preventDefault();
					void start();
				}
			});
		check();
		sync();
		window.setTimeout(() => (this.folder ? extra : folder).focus(), 0);
	}
}
