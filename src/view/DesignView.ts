import { handleSpot } from "../engine/handle-spot";
import { cssOf } from "../engine/inspect";
import { addInteraction } from "../engine/proto-edit";
import { DEFAULT_PANEL_WIDTH, PANEL_WIDTH_LIMITS, type ToolbarDock } from "../settings";
import { FileSystemAdapter, Menu, Notice, Platform, Scope, TFile, TextFileView, WorkspaceLeaf, normalizePath, setIcon, setTooltip } from "obsidian";
import { canRemoveComponent, instanceRootOf } from "../engine/components";
import { type Doc, emptyFile } from "../engine/document";
import { linkOf } from "../engine/libraries";
import { Camera, Editor, Place, Tool } from "../engine/editor";
import { exportPdf, exportPng, exportSvg, svgImageData } from "../engine/export";
import { Point } from "../engine/geometry";
import { Interaction } from "../engine/interaction";
import { ViewerInput } from "../engine/viewer-input";
import { handleKeyDown, handleKeyUp } from "../engine/keys";
import { Floater } from "./floater";
import { renderWords } from "./reply-text";
import { Renderer, Theme } from "../engine/render";
import { CanvasTextMeasurer } from "../engine/text";
import { isWebLink, linkTitle, splitLink } from "../engine/references";
import { infoOpen } from "./fields";
import { linksOf } from "../engine/node-links";
import { DesignFile } from "../engine/types";
import type DesignCanvasPlugin from "../main";
import { findTarget } from "../engine/find-target";
import { CodeModal, codeText, saveCode } from "./code-modal";
import { FindBox } from "./find";
import { PopMenu, closeMenus } from "./popover";
import type { PenEditMode } from "../engine/pen";
import type { ExportFormat, PanelMode } from "./properties";
import { PagesSection } from "./pages";
import { DesignSystemsModal } from "./design-systems-modal";
import { type SvgReport, describeImport, importSvg } from "../engine/svg-import";
import { importFolderFor } from "../engine/capture-files";
import { saveInFolder } from "./save-files";
import { canPickFromScreen, pickFromScreen } from "./color-picker";
import { AgentMarks } from "./agent-marks";
import { glide } from "./glide";
import { NotePeek, type PeekNote } from "./note-peek";
import { agentSpot } from "../engine/agent-spot";
import { AgentsAway } from "./agent-away";
import { AgentCompanion, Expression, Mood } from "./agent-companion";
import type { AgentIdentity } from "../mcp/protocol";
import { TERMINUS_FIX, fixTerminus, teamFrames, terminusState } from "../team";
import { listSessions, sendToSession } from "../terminus-sessions";
import { listSkills } from "../skills";
import { AgentRequests } from "./agent-requests";
import { modelOf, startsAgent } from "../engine/agent-requests";
import { client } from "../mcp/protocol";
import { unionRects } from "../engine/geometry";

/** The connected agent's name for the companion's bubble: "claude-code" reads "Claude Code". */
function agentName(): string {
	const raw = client.name.trim();
	if (!raw) return "Agent";
	return raw
		.split(/[-_\s]+/)
		.filter(Boolean)
		.map((w) => w[0].toUpperCase() + w.slice(1))
		.join(" ");
}
import { plainWords } from "../engine/comment-text";
import type { LastWord } from "../engine/review";
import { AssetsPanel, COMPONENT_DRAG_TYPE } from "./assets";
import { Libraries } from "./libraries";
import { LinkSuggest } from "./link-suggest";
import { VaultImages, isImageFile, naturalSize, pickImage, saveAttachment } from "./images";
import { VaultShaders } from "./shaders";
import { STARTER_SHADER, isShaderFile, replayShaders } from "../engine/shader";
import type { BooleanOp } from "../engine/types";
import { LayersPanel } from "./layers";
import { NotesPanel, startDecision } from "./notes-panel";
import { type CopiedProperties, copyProperties, pasteProperties } from "../engine/copy-properties";
import { chooseCopy, draggedCopyLink, linkFrameText } from "./copy-link";
import { StartCard, type StartAction } from "./start-card";
import { PlayModal, openPrototypeLink } from "./player";
import { RenameLayersModal } from "./rename-modal";
import { Minimap } from "./minimap";
import { CommentsLayer } from "./comments-layer";
import { LayerPicker, type Skill } from "./composer";
import { ReviewList } from "./review-list";
import { type ReviewTab, inTab } from "../engine/review";
import { MATCH_LABELS, matchOptions, matchingLayers } from "../engine/matching";
import { flowFrames, flowsOf, topFrameOf } from "../engine/prototype";
import { NoteTextSync } from "./note-sync";
import { decisionCounts, linkEnd } from "../notes-context";
import { type NoteTarget, linkCounts, noteTargets } from "../engine/frame-links";
import { VariablesModal } from "./variables-modal";
import { PropertiesPanel } from "./properties";
import { KitPanel, type KitView } from "./kit-panel";
import { KIT_DRAG_TYPE, KitPictures, placeFromKit } from "./kit-pictures";
import { WirePalette } from "./wire-palette";
import { MyKit } from "./my-kit";
import { FlowNotes } from "./flow-notes";
import { pieceOf } from "../engine/flow";
import { addNext, dropPiece } from "../engine/flow-kit";
import { canBeArea, isArea, topLayer } from "../engine/areas";
import { addSheets, sheetFor } from "../engine/flow-sheets";
import { FLOW_TEMPLATES, addTemplate } from "../engine/flow-templates";
import { pieceDef } from "../engine/kit-pieces";
import { connectorsToLinks, linkable, linksToConnectors } from "../engine/flow-links";
import { canvasToFlow, flowToCanvas, parseCanvas } from "../engine/json-canvas";
import { CanvasPicker } from "./canvas-picker";
import { splitLinkText } from "../engine/note-text";
import type { DNode, JoinSide } from "../engine/types";
import { availablePath } from "./notes";

/** The templates offered on an empty page; the Flow kit has the rest. */
const FLOW_ICONS: Record<string, string> = { "user-flow": "waypoints", "sign-up": "user-plus", "simple-wireframe": "shapes", wireframe: "smartphone", "handoff-set": "clipboard-list" };


/** The modes, in the order of the switch; each maps to what the right panel shows. */
const MODES: { id: string; mode: PanelMode; label: string; icon: string; what: string }[] = [
	{ id: "design", mode: "design", label: "Design", icon: "pencil-ruler", what: "draw and edit" },
	{ id: "review", mode: "agent", label: "Review", icon: "message-circle", what: "comments and requests for agents" },
	{ id: "flow", mode: "flow", label: "Flow", icon: "waypoints", what: "map user flows and annotate screens" },
	{ id: "prototype", mode: "prototype", label: "Prototype", icon: "workflow", what: "link screens and play them" },
	{ id: "dev", mode: "inspect", label: "Dev", icon: "code-xml", what: "measurements, tokens, code and export" },
];

export const VIEW_TYPE_DESIGN = "design-canvas-view";
export const DESIGN_EXTENSION = "design";

interface ToolDef {
	tool: Tool;
	icon: string;
	label: string;
	key?: string;
}

const NAV_TOOLS: ToolDef[] = [
	{ tool: "move", icon: "mouse-pointer-2", label: "Move", key: "V" },
	{ tool: "hand", icon: "hand", label: "Hand", key: "H" },
];
const SCALE_TOOL: ToolDef = { tool: "scale", icon: "scaling", label: "Scale: drag a handle to scale the layer and everything in it", key: "K" };

/** Shapes share one toolbar button; it shows the one used last. */
const SHAPE_TOOLS: ToolDef[] = [
	{ tool: "rect", icon: "square", label: "Rectangle", key: "R" },
	{ tool: "ellipse", icon: "circle", label: "Ellipse", key: "O" },
	{ tool: "polygon", icon: "triangle", label: "Polygon" },
	{ tool: "star", icon: "star", label: "Star" },
	{ tool: "line", icon: "minus", label: "Line", key: "L" },
	{ tool: "arrow", icon: "move-up-right", label: "Arrow", key: "⇧L" },
];

const tip = (t: ToolDef) => (t.key ? `${t.label} (${t.key})` : t.label);

interface DragManagerLike {
	draggable?: { type?: string; file?: unknown; files?: unknown[] } | null;
}

const IMAGE_MIME = /^image\/(png|jpe?g|gif|webp|svg\+xml|bmp|avif)$/;

/** Whether clipboard text is an SVG drawing. */
function looksLikeSvg(text: string): boolean {
	const t = text.trimStart().slice(0, 400).toLowerCase();
	return t.startsWith("<svg") || ((t.startsWith("<?xml") || t.startsWith("<!--") || t.startsWith("<!doctype svg")) && text.includes("<svg"));
}

export function parseFile(data: string): DesignFile {
	if (!data.trim()) return emptyFile();
	const parsed = JSON.parse(data) as Partial<DesignFile>;
	if (parsed.format !== "design-canvas" || typeof parsed.nodes !== "object" || !Array.isArray(parsed.pages)) {
		throw new Error("This is not a design file.");
	}
	return parsed as DesignFile;
}

export class DesignView extends TextFileView {
	/** The agent's answer last told, so two tabs on one design don't both tell it. */
	private static answered = "";
	editor: Editor;
	readonly measurer = new CanvasTextMeasurer();
	private renderer: Renderer | null = null;
	private interaction: Interaction | null = null;
	minimap: Minimap | null = null;
	comments: CommentsLayer | null = null;
	requests: AgentRequests | null = null;
	/** Turns clicks on layers into mentions while a request, comment or reply is being written. */
	private picker: LayerPicker | null = null;
	private commentButton: HTMLElement | null = null;
	private pinsButton: HTMLElement | null = null;
	private insertButton: HTMLElement | null = null;
	private startCard: (() => void) | null = null;
	/** The flow Play starts, by its frame; the first one until another is chosen. */
	private playFlow: string | null = null;
	/** When an edit was last refused, so the hint isn't repeated at every key press. */
	private blockedAt = 0;
	/** On phones and tablets designs open in a viewer: pan, zoom and follow links, no editing. */
	readonly viewer = Platform.isMobile;
	private viewerInput: ViewerInput | null = null;
	private layers: LayersPanel | null = null;
	private pagesSection: PagesSection | null = null;
	private props: PropertiesPanel | null = null;
	private toolbarEl: HTMLElement | null = null;
	private canvasEl: HTMLCanvasElement | null = null;
	private toolButtons = new Map<Tool, HTMLElement>();
	private shapeTool: Tool = "rect";
	private shapeButton: { el: HTMLElement; show: (tool: Tool) => void } | null = null;
	private findBox: FindBox | null = null;
	private assets: AssetsPanel | null = null;
	private libraryPanel: AssetsPanel | null = null;
	private notes: NotesPanel | null = null;
	private review: ReviewList | null = null;
	/** New pins ask an agent, rather than leaving a comment for people. Follows Review's tab, and the switch in the box. */
	private askAgent: boolean | null = null;
	/** Keeps text layers that take their words from notes in step with them. */
	readonly noteText: NoteTextSync;
	private zoomLabel: HTMLElement | null = null;
	/** Beside the zoom: sends away the agent characters on the canvas. */
	private agentsClear: HTMLElement | null = null;
	private panelEls: {
		left: HTMLElement;
		right: HTMLElement;
		title: HTMLElement;
		actions: HTMLElement;
		tabs: HTMLElement;
		bodies: Map<string, HTMLElement>;
		labels: Map<string, string>;
		restore?: HTMLElement;
		restoreRight?: HTMLElement;
	} | null = null;
	private stageEl: HTMLElement | null = null;
	/** One character per agent: "main" for one using the main token, else the agent's id. */
	/** Outlines on the layers agents are changing. */
	private agentMarks: AgentMarks | null = null;
	private companions = new Map<string, { c: AgentCompanion; world: { x: number; y: number } | null; name: string; color: string | null; work: string[] }>();
	/** Points to the characters that are out of sight. */
	private agentsAway: AgentsAway | null = null;
	/** The user moved the view while an agent worked, so the agent's steps don't move it any more. */
	private userSteers = false;
	/** The view is on its way to an agent the user asked for. */
	private goingToAgent = false;
	private systemsModal: DesignSystemsModal | null = null;
	/** Each panel text field's value when it was last applied or focused, to tell typing apart from applied values. */
	private readonly fieldValues = new WeakMap<HTMLInputElement, string>();
	private currentTab = "layers";
	private resizeObserver: ResizeObserver | null = null;
	private lastSaved = "";
	private loadError: string | null = null;
	private placedCamera = false;
	private pendingFrame: string | null = null;
	readonly images: VaultImages;
	readonly shaders: VaultShaders;
	private loaded = false;

	/** True once the file's contents are in the editor. */
	get isLoaded(): boolean {
		return this.loaded;
	}

	constructor(leaf: WorkspaceLeaf, private readonly plugin: DesignCanvasPlugin) {
		super(leaf);
		this.editor = new Editor(emptyFile(), this.measurer);
		this.editor.motion.still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		this.editor.noteAuthor = () => this.plugin.commentAuthor();
		this.noteText = new NoteTextSync(this.app, this.editor, () => this.file);
		this.flowNotes = new FlowNotes(this.app, this.editor, this.noteText, () => this.file);
		this.editor.setViewOptions(plugin.settings.view);
		this.images = new VaultImages(this.app, () => {
			// Cached frames drawn before the image arrived show a placeholder.
			this.renderer?.cache.clear();
			this.renderer?.schedule();
		});
		this.editor.images = this.images;
		this.editor.leave = (to) => this.returnTo(to);
		this.libraries = new Libraries(this.app, this.editor, () => this.file, { measurer: this.measurer, images: this.images }, () => {
			this.libraryPanel?.refresh();
			this.panelEls?.tabs.querySelector<HTMLElement>('[data-tab="libraries"]')?.toggleClass("has-updates", this.libraries.updateCount > 0);
		});
		this.shaders = new VaultShaders(this.app, () => {
			this.renderer?.cache.clear();
			this.renderer?.schedule();
		});
		this.editor.shaders = this.shaders;
		this.scope = new Scope(this.app.scope);
		// Every key reaches the canvas first while this view is active; keys it does not use go on to Obsidian.
		// A catch-all handler passes a key on to Obsidian's own hotkeys (such as the command palette) only by returning nothing.
		this.scope.register(null, null, (evt) => {
			if (!this.interaction || this.loadError) return undefined;
			// A floating panel or menu takes Escape and its own keys.
			if (evt.key === "Escape" && infoOpen()) return undefined;
			// The canvas keeps the rest while a gradient's handles show on it, such as undo after a drag.
			const onGradient = !PopMenu.open && !!this.editor.gradientEdit && document.activeElement === this.canvasEl && evt.key !== "Escape";
			if ((Floater.open || PopMenu.open) && !onGradient) return undefined;
			if (!this.containerEl.contains(document.activeElement) && document.activeElement !== document.body) return undefined;
			if (this.panelFieldUndo(evt)) return false;
			// A focused panel edge takes the arrow keys to change the panel's width.
			if (document.activeElement?.hasClass("dc-float-resize")) return undefined;
			return handleKeyDown(evt, this.editor, this.interaction, this.keyHost) ? false : undefined;
		});
	}

	/**
	 * Undo and redo from a panel's text field (a number, a name, a colour):
	 * once the field's value is applied, ⌘Z belongs to the design, not to the
	 * field's own text history. A field with typing not yet applied keeps it.
	 */
	private panelFieldUndo(evt: KeyboardEvent): boolean {
		const el = evt.target as HTMLElement | null;
		if (!(evt.metaKey || evt.ctrlKey) || evt.altKey) return false;
		const key = evt.key.toLowerCase();
		if ((key !== "z" && key !== "y") || !this.editor.canLink) return false;
		if (!(el instanceof HTMLInputElement) || !el.closest(".dc-float")) return false;
		if (el.value !== (this.fieldValues.get(el) ?? el.value)) return false;
		// Leave the field so the panel shows the restored values.
		el.blur();
		this.canvasEl?.focus();
		if (key === "z" && !evt.shiftKey) this.editor.undo();
		else this.editor.redo();
		evt.preventDefault();
		return true;
	}

	getViewType(): string {
		return VIEW_TYPE_DESIGN;
	}

	getDisplayText(): string {
		return this.file?.basename ?? "Design";
	}

	getIcon(): string {
		return "pen-tool";
	}

	private keyHost = {
		copy: (text: string) => void navigator.clipboard.writeText(text),
		paste: () => this.paste(),
		pasteReplace: () => this.pasteReplace(),
		copyProperties: () => this.copyProperties(),
		pasteProperties: () => this.pasteProperties(),
		pickColor: () => void this.pickColor(),
		toggleMinimap: () => this.toggleMinimap(),
		toggleLinks: () => {
			this.editor.showLinks = !this.editor.showLinks;
			this.editor.emit("overlay");
			new Notice(this.editor.showLinks ? "Showing every prototype link (⇧P to hide)" : "Showing the selection's links");
		},
		toggleCommentPins: () => this.togglePins(),
		endPlacing: () => this.endPlacing(),
		togglePrototype: () => this.setPanelMode(this.panelMode() === "prototype" ? "design" : "prototype"),
		setModeAt: (i: number) => MODES[i] && this.chooseMode(MODES[i].mode),
		commentMode: (on?: boolean) => {
			const c = this.comments;
			if (!c) return false;
			if (on === false) {
				if (!c.active) return false;
				this.setCommenting(false);
				return true;
			}
			this.setCommenting(!c.active);
			return true;
		},
		exportSelection: (format: "png" | "svg") => void this.exportSelection(format),
		placeImage: () => void this.placeImage(),
		togglePanels: () => this.togglePanels(),
		toggleAgent: () => void this.plugin.toggleAgentCompanion(),
		toggleGrid: (snap: boolean) => {
			const g = this.plugin.settings.view.grid;
			void this.plugin.setViewOptions({ grid: snap ? { ...g, snap: !g.snap } : { ...g, show: !g.show } });
		},
		find: () => this.openFind(),
	};

	private variablesModal: VariablesModal | null = null;

	onPaneMenu(menu: Menu, source: string): void {
		menu.addItem((i) => i.setTitle("Version history").setIcon("history").setSection("view").onClick(() => this.showHistory()));
		super.onPaneMenu(menu, source);
	}

	/** The comment button: lit while clicks leave comments or requests. */
	private updateCommentButton(): void {
		const b = this.commentButton;
		const c = this.comments;
		if (!b || !c) return;
		b.toggleClass("is-active", c.active);
		b.setAttr("aria-pressed", String(c.active));
		this.updateToolbar();
		this.placeAgentHandle();
	}

	/** This design's Git history, drawn. */
	showHistory(): void {
		if (this.file) this.plugin.showHistory(this.file);
	}

	/** Opens a note in the tab already showing it, or a new tab, keeping the design open. */
	async openNotePath(path: string): Promise<void> {
		const file = this.app.vault.getFileByPath(path);
		if (!file) return;
		let leaf: WorkspaceLeaf | null = null;
		this.app.workspace.iterateAllLeaves((l) => {
			if (!leaf && (l.view as { file?: TFile }).file?.path === path) leaf = l;
		});
		const l: WorkspaceLeaf = leaf ?? this.app.workspace.getLeaf("tab");
		if ((l.view as { file?: TFile }).file?.path !== path) await l.openFile(file, { active: true });
		this.app.workspace.setActiveLeaf(l, { focus: true });
	}

	/** Opens a layer's link in a new tab, so the design stays open; split opens it beside the design. */
	/** Draws the properties panel again when it shows the page, which is where news about the plugin is. */
	redrawPanel(): void {
		if (!this.editor?.selection.length) this.props?.render();
	}

	/** Which of a layer's notes to open. */
	private linkMenu(links: string[]): PopMenu {
		const menu = new PopMenu();
		for (const l of links) menu.addItem((i) => i.setTitle(linkTitle(l)).setIcon(isWebLink(l) ? "globe" : "file-text").onClick((e) => this.openLink(l, !!e && (e.metaKey || e.ctrlKey))));
		return menu;
	}

	openLink(link: string, split: boolean): void {
		const { path, subpath } = splitLink(link);
		if (/^[a-z][a-z0-9+.-]*:\/\//i.test(link)) {
			window.open(link);
			return;
		}
		if (!this.app.metadataCache.getFirstLinkpathDest(path, this.file?.path ?? "")) {
			new Notice(`No note named ${path}`);
			return;
		}
		void this.app.workspace.openLinkText(path + subpath, this.file?.path ?? "", split ? "split" : "tab");
	}

	openDesignSystems(): void {
		if (this.viewer) return;
		this.toDesign();
		this.systemsModal?.close();
		this.systemsModal = new DesignSystemsModal(this.app, this.editor, () => {
			// Show what was added.
			this.showTab("assets");
		});
		this.systemsModal.open();
	}

	openVariables(at?: { set: string; find?: string }): void {
		this.toDesign();
		this.variablesModal?.close();
		this.variablesModal = new VariablesModal(this.app, this.editor, at);
		this.variablesModal.open();
	}

	/** The designs this one uses as libraries. */
	readonly libraries: Libraries;

	/** Goes to the selected instance's main component: on its page, or in the library it comes from. */
	goToMain(): void {
		const ed = this.editor;
		const n = ed.doc.get(ed.selection[0]);
		const main = n && (n.instanceOf ?? instanceRootOf(ed.doc, n.id)?.instanceOf);
		if (!main) return void new Notice("Select an instance to go to its main component.");
		if (!this.libraries.openMain(main)) ed.goToMain();
	}

	/** Goes back to where the last jump started. */
	goBack(): void {
		if (!this.editor.goBack()) new Notice("There is nowhere to go back to.");
		this.canvasEl?.focus({ preventScroll: true });
	}

	/** Selects every instance of the selected component, or of the selected instance's. */
	selectInstances(): void {
		const ed = this.editor;
		const n = ed.doc.get(ed.selection[0]);
		const id = n && (n.isComponent || n.isComponentSet ? n.id : n.instanceOf);
		if (!id) return void new Notice("Select a component or an instance first.");
		const more = ed.selectInstances(id);
		if (more === null) new Notice("This component has no instances to select.");
		else {
			const here = ed.selection.length;
			new Notice(`Selected ${here} ${here === 1 ? "instance" : "instances"}${more ? `. ${more} more on other pages` : ""}.`);
		}
	}

	/** Takes the selected instance's changes into its main component. */
	pushToMain(): void {
		const ed = this.editor;
		if (!ed.allowEdit()) return;
		const one = ed.selectedInstances();
		if (one.length === 1 && linkOf(ed.doc, one[0].instanceOf)) return void new Notice("This component comes from a library. Change it in the library's design.");
		const name = ed.doc.get(one[0]?.instanceOf)?.name;
		if (ed.pushToMain()) new Notice(`Updated ${name}. Its other instances follow, except where you changed them.`);
		else new Notice("Select one instance you have made changes to.");
	}

	/** Under the mode switch after a jump: a way back to where it started. */
	private buildBackBar(stage: HTMLElement): void {
		const bar = stage.createDiv({ cls: "dc-back is-hidden" });
		const go = bar.createEl("button", { cls: "dc-back-go" });
		setIcon(go.createSpan({ cls: "dc-back-icon" }), "arrow-left");
		const label = go.createSpan({ cls: "dc-back-label" });
		go.addEventListener("click", () => this.goBack());
		setTooltip(go, "Go back to where you were (⌥⌘←)", { placement: "bottom" });
		const close = bar.createEl("button", { cls: "dc-back-close", attr: { "aria-label": "Stay here" } });
		setIcon(close, "x");
		close.addEventListener("click", () => {
			this.editor.forgetPlaces();
			this.canvasEl?.focus({ preventScroll: true });
		});
		const update = () => {
			const to = this.editor.lastPlace;
			bar.toggleClass("is-hidden", !to);
			if (!to) return;
			const ed = this.editor;
			// Another page goes by its name. An instance is often called what its main component is, which would say nothing here.
			const name = to.away || to.page === ed.pageId ? to.name : ed.doc.must(to.page).name;
			label.setText(!to.away && name === ed.doc.get(ed.selection[0])?.name ? "Back" : `Back to ${name}`);
		};
		for (const ev of ["place", "page", "selection"] as const) this.register(this.editor.on(ev, update));
	}

	/** The look last copied, shared by every open design. The clipboard keeps what it holds. */
	private static copiedProperties: CopiedProperties | null = null;

	/** Takes the selected layer's look, to give to others. */
	copyProperties(): void {
		const sel = this.editor.selection;
		if (sel.length !== 1) return void new Notice(sel.length ? "Select one layer to copy its properties." : "Select a layer to copy its properties.");
		DesignView.copiedProperties = copyProperties(this.editor.doc, sel[0]);
		new Notice("Properties copied");
	}

	/** Gives the copied look to every selected layer. */
	pasteProperties(): void {
		const look = DesignView.copiedProperties;
		if (!look) return void new Notice("Copy a layer's properties first (⌥⌘C).");
		if (!this.editor.selection.length) return void new Notice("Select the layers to give the properties to.");
		this.toDesign();
		pasteProperties(this.editor, [...this.editor.selection], look);
	}

	/** Swaps the selected layers for the copied one. */
	async pasteReplace(): Promise<void> {
		let text = "";
		try {
			text = await navigator.clipboard.readText();
		} catch {
			text = "";
		}
		if (!text || !Editor.isClipboardData(text)) return void new Notice("Copy a layer first, then select the layers to replace.");
		if (!this.editor.selection.length) return void new Notice("Select the layers to replace.");
		this.toDesign();
		this.editor.pasteReplace(text);
	}

	/** Pastes layers copied from a design, else an image, else plain text. */
	async paste(): Promise<void> {
		let text = "";
		try {
			text = await navigator.clipboard.readText();
		} catch {
			text = "";
		}
		if (text && Editor.isClipboardData(text)) {
			this.editor.paste(text);
			return;
		}
		// SVG markup (as copied from other drawing apps and icon sites) becomes layers.
		if (text && looksLikeSvg(text)) {
			await this.importSvg(text, "Pasted SVG");
			return;
		}
		try {
			for (const item of await navigator.clipboard.read()) {
				if (item.types.includes("image/svg+xml")) {
					await this.importSvg(await (await item.getType("image/svg+xml")).text(), "Pasted SVG");
					return;
				}
				const type = item.types.find((t) => IMAGE_MIME.test(t));
				if (!type) continue;
				const blob = await item.getType(type);
				const ext = type === "image/jpeg" ? "jpg" : type === "image/svg+xml" ? "svg" : type.slice(6);
				await this.addImageData(`Pasted image ${window.moment().format("YYYYMMDDHHmmss")}.${ext}`, await blob.arrayBuffer());
				return;
			}
		} catch {
			// No image on the clipboard, or no permission to read one.
		}
		if (text) this.editor.pasteText(text);
	}

	/** Lets you choose an SVG file in the vault and adds it as editable layers. */
	async pickSvg(): Promise<void> {
		const file = await pickImage(this.app, "svg");
		if (!file) return;
		this.toDesign();
		await this.importSvg(await this.app.vault.read(file), file.basename);
	}

	/**
	 * Adds an SVG drawing as editable layers: a frame holding its groups,
	 * shapes, paths and text. Pictures inside it are saved in the design's
	 * import folder. Says what became of it, and returns that too.
	 */
	async importSvg(source: string, name: string, at?: Point): Promise<SvgReport | null> {
		if (this.viewer) return null;
		let result: ReturnType<typeof importSvg>;
		try {
			result = importSvg(source, name, this.measurer);
		} catch (err) {
			new Notice(err instanceof Error ? err.message : String(err));
			return null;
		}
		const paths = new Map<string, string>();
		let unsaved = "";
		for (const [i, a] of result.assets.entries()) {
			try {
				const file = await this.saveImport(`${name}${result.assets.length > 1 ? ` ${i + 1}` : ""}.svg`, new TextEncoder().encode(a.svg).buffer);
				paths.set(a.key, file.path);
			} catch (err) {
				// The layer stays, without its image.
				unsaved = err instanceof Error ? err.message : String(err);
			}
		}
		for (const n of result.nodes) {
			n.fills = n.fills.map((f) => (f.type === "image" && paths.has(f.path) ? { ...f, path: paths.get(f.path) as string } : f)).filter((f) => f.type !== "image" || !f.path.startsWith("svg-asset:"));
		}
		const root = this.editor.insertLayers(result.nodes, at, "Import SVG");
		if (!root) return null;
		this.canvasEl?.focus();
		new Notice(describeImport(name, result.report), 8000);
		if (unsaved) new Notice(`Could not save the pictures in ${name}: ${unsaved}`);
		return result.report;
	}

	/** Saves a file brought into this design: in its import folder, or with Obsidian's attachments. */
	private async saveImport(name: string, data: ArrayBuffer): Promise<TFile> {
		const design = this.file?.path ?? "";
		const setting = this.plugin.importFolder();
		return setting === null ? saveAttachment(this.app, name, data, design) : saveInFolder(this.app, importFolderFor(setting, design), name, data);
	}

	/** Gives the selected layers a colour clicked anywhere on the screen. */
	private async pickColor(): Promise<void> {
		if (!this.editor.selection.length) {
			new Notice("Select the layers to colour first.");
			return;
		}
		if (!canPickFromScreen()) {
			new Notice("This device can't pick colours from the screen.");
			return;
		}
		const color = await pickFromScreen();
		this.canvasEl?.focus();
		if (color && !this.editor.paintSelection(color)) new Notice("Nothing selected takes a colour: pictures and locked layers keep theirs.");
	}

	/** Turns the selected components back into frames, and says what happened to their instances. */
	private removeComponents(): void {
		const count = this.editor.removeComponents();
		if (count) new Notice(`${count === 1 ? "1 instance is" : `${count} instances are`} now plain layers. Undo brings the component back.`);
	}

	/** Lets you choose a vault image and places it in the middle of the view. */
	async placeImage(at?: Point): Promise<void> {
		const file = await pickImage(this.app);
		if (!file) return;
		this.toDesign();
		await this.addImageFile(file, at);
	}

	private async addImageFile(file: TFile, at?: Point): Promise<void> {
		const size = await naturalSize(this.images, file.path);
		this.editor.insertImage(file.path, size, at, file.basename);
		this.canvasEl?.focus();
	}

	/** Saves image bytes as an attachment, then places the new file. */
	private async addImageData(name: string, data: ArrayBuffer, at?: Point): Promise<void> {
		try {
			const file = await this.saveImport(name, data);
			await this.addImageFile(file, at);
		} catch (err) {
			new Notice(`Could not add the image: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	/** World point under a mouse event on the stage. */
	private worldAt(e: MouseEvent): Point | undefined {
		const r = this.canvasEl?.getBoundingClientRect();
		return r ? this.editor.screenToWorld({ x: e.clientX - r.left, y: e.clientY - r.top }) : undefined;
	}

	/** The text layer under a drag, if there is one. */
	private textUnder(e: DragEvent): string | null {
		const at = this.worldAt(e);
		const hit = at ? this.editor.hitPath(at).at(-1) : undefined;
		return hit?.type === "text" ? hit.id : null;
	}

	/** Image files dragged from Obsidian's file list, if that is what is being dragged. */
	private draggedVaultImages(): TFile[] {
		const dm = (this.app as unknown as { dragManager?: DragManagerLike }).dragManager;
		const d = dm?.draggable;
		if (!d) return [];
		const files = d.type === "file" ? [d.file] : d.type === "files" ? d.files ?? [] : [];
		return files.filter((f): f is TFile => f instanceof TFile && isImageFile(f));
	}

	private setupDrop(stage: HTMLElement): void {
		// Text in cached frames was measured with fallback fonts until web fonts finish loading.
		const fonts = activeDocument.fonts;
		const onFonts = () => {
			this.renderer?.cache.clear();
			this.renderer?.schedule();
			this.pictures?.clear();
			this.wire?.redraw();
		};
		fonts.addEventListener("loadingdone", onFonts);
		this.register(() => fonts.removeEventListener("loadingdone", onFonts));
		this.registerDomEvent(stage, "dragover", (e) => {
			// A heading or block dragged from a note links the text layer it's dropped on.
			if (this.file && this.textUnder(e) && draggedCopyLink(this.app, e, this.file.path)) {
				e.preventDefault();
				if (e.dataTransfer) e.dataTransfer.dropEffect = "link";
				return;
			}
			if (e.dataTransfer?.types.includes(COMPONENT_DRAG_TYPE) || e.dataTransfer?.types.includes(KIT_DRAG_TYPE)) {
				e.preventDefault();
				e.dataTransfer.dropEffect = "copy";
				return;
			}
			const hasFiles = e.dataTransfer?.types.includes("Files");
			if (!hasFiles && !this.draggedVaultImages().length && !this.draggedNotes().length) return;
			e.preventDefault();
			if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
			stage.addClass("is-drop-target");
		});
		this.registerDomEvent(stage, "dragleave", (e) => {
			if (e.target === stage || !stage.contains(e.relatedTarget as Node | null)) stage.removeClass("is-drop-target");
		});
		this.registerDomEvent(stage, "drop", (e) => {
			stage.removeClass("is-drop-target");
			const at = this.worldAt(e);
			const onto = this.textUnder(e);
			const copy = this.file && onto ? draggedCopyLink(this.app, e, this.file.path) : null;
			if (onto && copy) {
				e.preventDefault();
				e.stopPropagation();
				this.toDesign();
				this.editor.updateNodes([onto], (n) => (n.textFrom = copy), "text-from");
				this.editor.select([onto]);
				new Notice(`“${this.editor.doc.get(onto)?.name}” now takes its words from ${copy.link.replace("#", " › ")}.`);
				return;
			}
			const piece = e.dataTransfer?.getData(KIT_DRAG_TYPE);
			if (piece && at) {
				e.preventDefault();
				placeFromKit(this.editor, this.mine, piece, at);
				this.canvasEl?.focus();
				return;
			}
			const notes = this.draggedNotes();
			if (notes.length && at) {
				e.preventDefault();
				e.stopPropagation();
				if (!this.editor.canEdit) this.setPanelMode("flow");
				void this.dropNotes(notes, at);
				return;
			}
			// A component dragged from the assets list becomes an instance where it is dropped.
			const component = e.dataTransfer?.getData(COMPONENT_DRAG_TYPE);
			if (component) {
				e.preventDefault();
				this.toDesign();
				const main = this.libraries.main(component);
				// Centre it on the pointer.
				const p = at && main ? { x: at.x - main.width / 2, y: at.y - main.height / 2 } : at;
				this.libraries.place(component, p);
				this.canvasEl?.focus();
				return;
			}
			const vault = this.draggedVaultImages();
			const files = [...(e.dataTransfer?.files ?? [])].filter((f) => IMAGE_MIME.test(f.type));
			if (!vault.length && !files.length) return;
			e.preventDefault();
			e.stopPropagation();
			this.toDesign();
			void (async () => {
				// Several images land side by side, starting at the drop point.
				let offset = 0;
				const place = async (fn: (p: Point | undefined) => Promise<void>) => {
					await fn(at ? { x: at.x + offset, y: at.y } : undefined);
					const placed = this.editor.selectedNodes()[0];
					if (placed) offset += placed.width + 24;
				};
				// SVG files come in as layers; hold Alt to place one as an image instead.
				const asLayers = !e.altKey;
				for (const f of vault) {
					if (asLayers && f.extension.toLowerCase() === "svg") await place(async (p) => void (await this.importSvg(await this.app.vault.read(f), f.basename, p)));
					else await place((p) => this.addImageFile(f, p));
				}
				for (const f of files) {
					if (asLayers && f.type === "image/svg+xml") await place(async (p) => void (await this.importSvg(await f.text(), f.name.replace(/\.svg$/i, "") || "SVG", p)));
					else await place(async (p) => this.addImageData(f.name || "Image.png", await f.arrayBuffer(), p));
				}
			})();
		});
	}

	async onOpen(): Promise<void> {
		this.containerEl.addClass("dc-view");
		const root = this.contentEl.createDiv({ cls: "dc-root" });
		const size = this.plugin.settings.panelSize;
		if (size && size !== "regular") root.addClass(`dc-size-${size}`);
		if (this.viewer) {
			root.addClass("dc-viewer");
			const stage = root.createDiv({ cls: "dc-stage" });
			const canvas = stage.createEl("canvas", { cls: "dc-canvas" });
			this.canvasEl = canvas;
			this.renderer = new Renderer(canvas, this.editor);
			this.viewerInput = new ViewerInput(canvas, this.editor, {
				openLink: (link) => this.openLink(link, false),
				chooseLink: (links, at) => {
					const r = canvas.getBoundingClientRect();
					this.linkMenu(links).showAtPosition({ x: r.left + at.x, y: r.top + at.y }, canvas.doc);
				},
			});
			this.buildZoomControl(stage);
			this.watch(stage);
			return;
		}
		const stage = root.createDiv({ cls: "dc-stage" });
		const { layersEl, propsEl } = this.buildPanels(root, stage);
		const remember = (e: Event) => {
			const t = e.target;
			if (t instanceof HTMLInputElement) this.fieldValues.set(t, t.value);
		};
		// Focus, and a value being applied (Enter, blur, arrow keys), mark the field's value as the design's own.
		this.registerDomEvent(root, "focusin", remember);
		this.registerDomEvent(root, "change", remember);
		this.register(this.editor.on("doc", () => {
			const t = activeDocument.activeElement;
			if (t instanceof HTMLInputElement && root.contains(t)) this.fieldValues.set(t, t.value);
		}));

		const canvas = stage.createEl("canvas", { cls: "dc-canvas" });
		canvas.tabIndex = 0;
		this.canvasEl = canvas;
		this.comments = new CommentsLayer(stage, canvas, this.app, this.editor, () => this.file, (path) => void this.openNotePath(path), () => this.plugin.commentAuthor());
		this.comments.setAuthor = async (name) => {
			await this.plugin.setCommentAuthor(name);
			this.review?.refresh();
		};
		this.comments.agents = {
			can: () => !this.viewer && !!this.requests,
			asking: () => this.asksAgent(),
			askAt: (e) => this.requests?.askAt(e),
			switchTo: (layer, at, parts, attachments) => {
				this.askAgent = true;
				this.requests?.askOn(layer, at, parts, attachments);
			},
			unsent: (path) => !!this.requests?.unsent(path),
			send: (path, to) => this.requests?.sendOn(path, to),
			pickTarget: (parent, path, by, list, changed) => this.requests?.pickTarget(parent, path, by, list, changed) ?? (() => null),
			handOver: (ref, text) => this.requests?.handOver(ref, text),
			followUp: (ref, parts, attachments) => this.requests?.followUp(ref, parts, attachments),
			skills: () => this.skills(),
			posted: () => this.showInList(false),
		};
		this.comments.onAnswer = (ref, said) => this.sayAnswered(ref.path, said);
		this.comments.onChange = () => {
			this.updateCommentButton();
			this.updateModeSwitch();
			this.review?.refresh();
			// Requests are numbered on from the comments.
			const n = this.comments?.count ?? 0;
			if (n !== this.commentsSeen) this.requests?.renumber();
			this.commentsSeen = n;
		};
		this.register(() => this.comments?.dispose());
		const picker = new LayerPicker(stage, canvas, this.editor);
		picker.onChange = () => this.placeAgentHandle();
		this.picker = picker;
		this.comments.picker = picker;
		this.register(() => picker.dispose());
		this.requests = this.makeRequests(stage, canvas, picker);
		this.register(this.editor.on("blocked", () => this.sayBlocked()));
		this.register(() => this.requests?.dispose());
		this.renderer = new Renderer(canvas, this.editor);
		this.interaction = new Interaction(canvas, stage, this.editor, this.renderer, {
			contextMenu: (e) => this.showContextMenu(e),
			renameLabel: (id) => this.renameFrame(id),
			openLink: (link, split) => this.openLink(link, split),
			chooseLink: (links, e) => this.linkMenu(links).showAtMouseEvent(e),
			playFrom: (frame) => this.play(frame),
			pickNext: (from, side, at) => this.pickNext(from, side, at),
			editElsewhere: (id) => this.editInNote(id),
			openMark: (key, beside) => this.notePeek?.click(key, beside),
		});
		// The Layers tab: pages on top (fixed), the layer list under them (scrolls).
		layersEl.addClass("dc-layers-tab");
		const pagesEl = layersEl.createDiv();
		const listEl = layersEl.createDiv({ cls: "dc-layers-scroll" });
		this.pagesSection = new PagesSection(
			pagesEl,
			this.editor,
			() => this.plugin.settings.panels.pages ?? {},
			(next) => {
				this.plugin.settings.panels.pages = next;
				void this.plugin.saveSettings();
			},
		);
		this.register(() => this.pagesSection?.dispose());
		this.layers = new LayersPanel(listEl, this.editor);
		this.layers.drawFrame = () => this.drawFrame();
		this.layers.mention = (id) => !!this.picker?.mention(id);
		this.props = new PropertiesPanel(propsEl, this.editor, {
			app: this.app,
			exportSelection: (f) => (f === "code" ? this.showCode() : void this.exportSelection(f)),
			togglePanels: () => this.togglePanels(),
			hideRight: () => this.setPanel("right", false),
			viewOptions: () => this.plugin.settings.view,
			setViewOptions: (patch) => void this.plugin.setViewOptions(patch),
			openDesignSystems: () => this.openDesignSystems(),
			drawFrame: () => this.drawFrame(),
			copyCode: (format) => {
				const id = this.codeTarget();
				if (!id) return;
				void navigator.clipboard.writeText(codeText(this.editor.doc, id, this.file?.path ?? "", format)).then(() => new Notice("Code copied"));
			},
			buildInCode: Platform.isDesktopApp
				? () => {
						const id = this.codeTarget();
						if (id) this.plugin.buildInCode(this, id);
					}
				: null,
			saveCode: (format) => {
				const id = this.codeTarget();
				if (!id) return;
				void saveCode(this.app, this.editor.doc, id, this.file?.path ?? "", format)
					.then((path) => new Notice(`Saved ${path}`))
					.catch((err) => new Notice(`Could not save the code: ${err instanceof Error ? err.message : String(err)}`));
			},
			exportLayers: (scale, format) => void this.exportLayers(scale, format),
			openVariables: () => this.openVariables(),
			goToMain: () => this.goToMain(),
			componentChoices: () => this.libraries.choices(),
			componentPicture: (el, c, w, h) => this.libraries.picture(el, c, w, h),
			swapTo: (ids, id) => this.libraries.swapTo(ids, id),
			renderMarkdown: (el, text) => renderWords(this.app, el, text, this.file?.path ?? "", this, this.editor),
			pushToMain: () => this.pushToMain(),
			selectInstances: () => this.selectInstances(),
			editPath: (id) => {
				this.interaction?.pen.edit(id);
				this.canvasEl?.focus({ preventScroll: true });
			},
			chooseImage: async () => (await pickImage(this.app))?.path ?? null,
			shaderFiles: () => this.app.vault.getFiles().filter((f) => isShaderFile(f.path)).map((f) => f.path).sort(),
			newShaderFile: () => this.newShaderFile(),
			replayShaders: (ids) => this.replayShaders(ids),
			renderReview: (el) => this.renderReview(el),
			openFile: (path) => {
				const file = this.app.vault.getAbstractFileByPath(path);
				if (file instanceof TFile) void this.app.workspace.getLeaf("split").openFile(file);
			},
			flowNotes: this.flowNotes,
			attachLinkSuggest: (input, onChoose) => new LinkSuggest(this.app, input, () => this.file?.path ?? "", onChoose),
			openLink: (link, split) => this.openLink(link, split),
			textFromNote: (from) => this.noteText.textFor(from),
			chooseCopy: (current, done) => chooseCopy(this.app, this.file?.path ?? "", current, done),
			folded: (key) => this.plugin.settings.panels.folded?.[key],
			setFolded: (key, folded) => {
				const p = this.plugin.settings.panels;
				p.folded = { ...p.folded, [key]: folded };
				void this.plugin.saveSettings();
			},
			panelMode: () => this.panelMode(),
			version: this.plugin.manifest.version,
			newVersion: () => this.plugin.updates.available,
			openReleaseNotes: (v) => this.plugin.updates.openNotes(v),
			openPluginPage: () => this.plugin.openPluginPage(),
			play: (from) => this.play(from),
			startCrop: (id) => this.interaction?.crop.start(id),
			gradientPress: (e) => !!this.interaction && e.target === this.canvasEl && this.interaction.keepsGradient(e),
			cancelGradient: () => this.interaction?.gradient.cancel() ?? false,
			showNotes: () => {
				this.openLeft("notes");
			},
			linkResolves: (link) => isWebLink(link) || !!this.app.metadataCache.getFirstLinkpathDest(splitLink(link).path, this.file?.path ?? ""),
			imageUrl: (path) => {
				const file = this.app.vault.getAbstractFileByPath(path);
				return file instanceof TFile ? this.app.vault.getResourcePath(file) : null;
			},
		});

		this.buildToolbar(stage);
		this.buildModeSwitch(stage);
		this.buildBackBar(stage);
		this.buildPointBar(stage);
		this.buildAgentHandle(stage);
		this.setupDrop(stage);
		this.stageEl = stage;
		if (this.canvasEl) {
			const marks = (this.agentMarks = new AgentMarks(this.canvasEl, this.editor));
			this.register(() => marks.dispose());
			for (const ev of ["camera", "doc", "page"] as const) this.register(this.editor.on(ev, () => marks.place()));
			const peek = (this.notePeek = new NotePeek(this.app, stage, this.editor, () => this.file, (note, beside) => this.openNote(note, beside), (id) => {
				this.editor.select([id]);
				this.openLeft("notes");
			}));
			if (this.comments) this.comments.onMark = (key, beside) => peek.click(key, beside);
			if (this.renderer) this.renderer.onMarks = () => this.placeNoteHandle();
			this.register(() => peek.hide());
			this.register(this.editor.on("overlay", () => peek.update()));
			for (const ev of ["camera", "page", "selection"] as const) this.register(this.editor.on(ev, () => peek.hide()));
			this.registerDomEvent(this.canvasEl, "pointerleave", () => peek.leave());
		}
		// The agent companion stays over the same spot of the design as the view moves.
		this.register(this.editor.on("camera", () => {
			for (const { c, world } of this.companions.values()) c.follow(world ? this.editor.worldToScreen(world) : null);
			if (!(this.goingToAgent && this.editor.gliding)) {
				this.goingToAgent = false;
				this.userSteers = !!this.companions.get("main")?.c.shown;
			}
			this.placeAgentsAway();
		}));
		this.register(this.editor.on("page", () => this.hideAgentCompanion()));
		// Placing an icon opens the picker, so choosing which icon is the next step.
		let lastTool = this.editor.tool;
		this.register(
			this.editor.on("tool", () => {
				const placed = lastTool === "icon" && this.editor.tool !== "icon";
				lastTool = this.editor.tool;
				if (!placed) return;
				const sel = this.editor.selection;
				if (sel.length === 1 && this.editor.doc.get(sel[0])?.type === "icon") window.setTimeout(() => this.props?.openIconPicker(), 60);
			}),
		);
		this.buildZoomControl(stage);
		this.buildStartCard(stage);
		this.applyPins();
		this.watch(stage);

		// Obsidian's key scopes skip a bare modifier press, so watch Alt here.
		this.registerDomEvent(window, "keydown", (e) => {
			if (e.key === "Alt" && !e.repeat && this.interaction && this.app.workspace.getActiveViewOfType(DesignView) === this) this.interaction.setAlt(true);
		});
		this.registerDomEvent(window, "keyup", (e) => {
			if (this.interaction) handleKeyUp(e, this.editor, this.interaction);
		});
		this.registerDomEvent(window, "blur", () => {
			this.interaction?.setAlt(false);
			if (this.editor.spacePan) {
				this.editor.spacePan = false;
				this.interaction?.updateCursor();
			}
		});
	}

	/** Redraws and saves on edits, follows the theme, size and images: shared by the editor and the viewer. */
	private watch(stage: HTMLElement): void {
		const ed = this.editor;
		const redraw = () => this.renderer?.schedule();
		ed.on("doc", (info) => {
			redraw();
			if (!info?.live) this.onDocChanged();
		});
		ed.on("selection", redraw);
		ed.on("overlay", redraw);
		ed.on("camera", () => {
			redraw();
			this.updateZoomLabel();
			if (this.file) this.plugin.cameras.set(this.file.path, { ...ed.camera });
		});
		ed.on("tool", () => {
			this.updateToolbar();
			this.interaction?.updateCursor();
		});

		this.resizeObserver = new ResizeObserver(() => this.resize());
		this.resizeObserver.observe(stage);
		this.registerEvent(this.app.workspace.on("css-change", () => this.applyTheme()));
		// Notes change: text that comes from them follows, and the Notes tab and decision markers catch up.
		this.registerEvent(
			this.app.metadataCache.on("changed", (file) => {
				if (this.noteText.uses(file)) this.noteText.schedule();
			}),
		);
		this.registerEvent(
			this.app.metadataCache.on("resolved", () => {
				this.comments?.refresh();
				this.notes?.refresh();
				this.updateDecisions();
			}),
		);
		this.register(this.editor.on("doc", (info) => {
			if (info?.live) return;
			if ([...this.editor.doc.nodes.values()].some((n) => n.textFrom)) this.noteText.schedule();
			this.updateDecisions(false);
			this.libraries.schedule();
		}));
		// A library saved, moved or deleted elsewhere: what is new in it shows here, and waits to be taken.
		this.register(() => this.libraries.dispose());
		for (const ev of ["modify", "create", "delete"] as const) this.registerEvent(this.app.vault.on(ev as "modify", (f) => void (this.libraries.uses(f.path) && this.libraries.schedule())));
		this.registerEvent(this.app.vault.on("rename", () => this.libraries.schedule()));
		this.registerEvent(
			this.app.vault.on("modify", (file) => {
				if (file instanceof TFile && isImageFile(file) && this.images.get(file.path)) {
					this.images.forget(file.path);
					redraw();
				}
				if (file instanceof TFile && file.path === this.mine.file?.path) this.kit?.refreshMine();
				// A shader file saved by hand or by an agent shows straight away.
				if (file instanceof TFile && this.shaders.uses(file.path)) {
					this.shaders.forget(file.path);
					redraw();
				}
			}),
		);
		this.applyTheme();
		this.resize();
		// Web fonts may arrive after the first draw; measure text again when they do.
		void document.fonts?.ready.then(() => {
			this.measurer.reset();
			redraw();
		});
	}

	/** Makes a shader file in a Shaders folder next to this design, opens it beside the design, and returns its path. */
	/** Plays play-once shaders from the start: these layers', or every one. */
	replayShaders(ids?: string[]): void {
		if (!this.renderer) return;
		if (ids) {
			// The layers' top-level frames hold their bitmaps.
			const tops = new Set<string>();
			for (const id of ids) {
				let n = this.editor.doc.get(id);
				while (n?.parent && this.editor.doc.get(n.parent)?.type !== "page") n = this.editor.doc.get(n.parent);
				if (n) tops.add(n.id);
			}
			replayShaders([...ids, ...tops]);
			this.renderer.cache.invalidate(this.editor.doc, tops);
		} else {
			replayShaders();
			this.renderer.cache.clear();
		}
		this.renderer.schedule();
	}

	private async newShaderFile(): Promise<string | null> {
		const dir = this.file?.parent?.path && this.file.parent.path !== "/" ? `${this.file.parent.path}/Shaders` : "Shaders";
		try {
			if (!this.app.vault.getAbstractFileByPath(dir)) await this.app.vault.createFolder(dir);
			let path = normalizePath(`${dir}/Shader.glsl`);
			for (let k = 2; this.app.vault.getAbstractFileByPath(path); k++) path = normalizePath(`${dir}/Shader ${k}.glsl`);
			const file = await this.app.vault.create(path, STARTER_SHADER);
			void this.app.workspace.getLeaf("split").openFile(file);
			return file.path;
		} catch (err) {
			new Notice(`Could not make the shader file: ${err instanceof Error ? err.message : String(err)}`);
			return null;
		}
	}

	async onClose(): Promise<void> {
		this.resizeObserver?.disconnect();
		this.interaction?.dispose();
		this.viewerInput?.dispose();
		this.renderer?.dispose();
		this.layers?.dispose();
		this.assets?.dispose();
		this.libraryPanel?.dispose();
		for (const { c } of this.companions.values()) c.dispose();
		this.companions.clear();
		this.agentsAway?.dispose();
		this.agentsAway = null;
		closeMenus();
		this.props?.dispose();
		this.images.dispose();
		// The window edits this view's design, so it goes with the view.
		this.variablesModal?.close();
		this.variablesModal = null;
	}

	private resize(): void {
		const canvas = this.canvasEl;
		const stage = canvas?.parentElement;
		if (!canvas || !stage || !this.renderer) return;
		const w = stage.clientWidth;
		const h = stage.clientHeight;
		if (!w || !h) return;
		canvas.setCssStyles({ width: `${w}px`, height: `${h}px` });
		this.renderer.resize(w, h, window.devicePixelRatio || 1);
		// A frame later: moving the panels while sizes are being reported would report them again.
		canvas.win.requestAnimationFrame(() => this.updateInsets());
		if (!this.themed) this.applyTheme();
		if (!this.placedCamera && this.file && this.loaded) this.placeCamera();
		this.focusPendingFrame();
	}

	/** Opening "file.design#Frame" (from a link or an embed) selects that frame and zooms to it. */
	setEphemeralState(state: unknown): void {
		super.setEphemeralState(state);
		const { subpath, from, place } = (state ?? {}) as { subpath?: unknown; from?: Place; place?: Place };
		if (from) this.pendingFrom = from;
		if (place) this.pendingPlace = place;
		if (typeof subpath === "string" && subpath.length > 1) {
			this.pendingFrame = subpath;
		}
		this.focusPendingFrame();
	}

	/** Where the user was in the design they came here from, to go back to. */
	private pendingFrom: Place | null = null;
	/** A place in this design to return to, once it is open. */
	private pendingPlace: Place | null = null;

	/** Returns to a design the user left, where they were in it. */
	private returnTo(to: Place): void {
		const file = to.away && this.app.vault.getAbstractFileByPath(to.away.path);
		if (!(file instanceof TFile)) return void new Notice(`${to.name} is no longer in this vault.`);
		const open = this.app.workspace.getLeavesOfType(VIEW_TYPE_DESIGN).find((l) => l.view instanceof DesignView && l.view.file === file);
		if (open) {
			this.app.workspace.setActiveLeaf(open, { focus: true });
			open.view.setEphemeralState({ place: to });
		} else void this.app.workspace.getLeaf("tab").openFile(file, { eState: { place: to } });
	}

	private focusPendingFrame(): void {
		const stage = this.canvasEl?.parentElement;
		if (!(this.pendingFrame || this.pendingFrom || this.pendingPlace) || !this.loaded || !stage?.clientWidth || !stage.clientHeight) return;
		const { pendingFrom: from, pendingPlace: place } = this;
		const target = this.pendingFrame ? findTarget(this.editor.doc, this.pendingFrame) : null;
		this.pendingFrame = this.pendingFrom = this.pendingPlace = null;
		if (place) {
			this.placedCamera = true;
			this.editor.showPlace(place);
			this.canvasEl?.focus({ preventScroll: true });
		}
		if (!target) {
			if (from) this.editor.cameFrom(from);
			return;
		}
		this.placedCamera = true;
		const go = () => {
			if ("page" in target) {
				this.editor.showPage(target.page);
				this.editor.zoomToFit();
				return;
			}
			const page = this.editor.pageOf(target.layer);
			if (page) this.editor.showPage(page);
			this.editor.select([target.layer]);
			this.editor.zoomToSelection();
		};
		// A design just opened has nowhere to go back to.
		if (from) {
			go();
			this.editor.cameFrom(from);
		} else if (this.arrived) this.editor.jump(go);
		else go();
		this.arrived = true;
	}

	/** Whether the design open now has been shown somewhere. */
	private arrived = false;
	private arriving = 0;

	/** Restores the last camera for this file, or fits the content. */
	private placeCamera(): void {
		// Wait until the stage has its real size, or fitting uses a made-up viewport.
		const stage = this.canvasEl?.parentElement;
		if (!this.file || !stage || !stage.clientWidth || !stage.clientHeight) return;
		this.placedCamera = true;
		// The frame to open at, if any, is given just after the file: that isn't a jump.
		window.clearTimeout(this.arriving);
		this.arriving = window.setTimeout(() => (this.arrived = true), 500);
		const saved: Camera | undefined = this.plugin.cameras.get(this.file.path);
		if (saved) this.editor.setCamera(saved);
		else this.editor.zoomToFit();
	}

	/** Whether the theme's colours were read. A view not in the window yet has none to read. */
	private themed = false;

	private applyTheme(): void {
		if (!this.renderer) return;
		this.themed = this.contentEl.isConnected;
		const css = getComputedStyle(this.contentEl);
		const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
		const theme: Theme = {
			canvas: v("--background-secondary", "#f0f0f0"),
			accent: v("--interactive-accent", "#7c5cff"),
			onAccent: v("--text-on-accent", "#ffffff"),
			guide: v("--color-red", "#ff3d71"),
			label: v("--text-muted", "#777777"),
			handleFill: "#ffffff",
		};
		this.renderer.theme = theme;
		this.renderer.cache.clear();
		// Normalise the theme colour (it may be hsl() or a variable) so text contrast can be computed.
		const probe = this.contentEl.createDiv();
		probe.setCssStyles({ color: theme.canvas, display: "none" });
		this.editor.themeCanvas = getComputedStyle(probe).color || theme.canvas;
		probe.remove();
		this.renderer.schedule();
	}

	// --------------------------------------------------------------- file

	getViewData(): string {
		if (this.loadError) return this.data;
		const text = JSON.stringify(this.editor.doc.toFile(), null, "\t") + "\n";
		this.lastSaved = text;
		return text;
	}

	setViewData(data: string, clear: boolean): void {
		// Our own save coming back from disk needs no reload.
		if (!clear && data === this.lastSaved) return;
		try {
			const file = parseFile(data);
			this.loadError = null;
			this.contentEl.removeClass("is-load-error");
			this.editor.load(file);
			this.lastSaved = data;
			this.loaded = true;
			this.noteText.reset();
			if (!this.viewer) this.noteText.schedule();
			this.updateDecisions();
			this.comments?.refresh();
			void this.libraries.refresh();
		} catch (err) {
			this.loadError = err instanceof Error ? err.message : String(err);
			this.contentEl.addClass("is-load-error");
			new Notice(`Could not open ${this.file?.name ?? "this design"}: ${this.loadError}`);
		}
		if (clear) {
			this.placedCamera = false;
			window.clearTimeout(this.arriving);
			this.arrived = false;
			this.editor.forgetPlaces();
			this.editor.select([]);
		}
		if (!this.placedCamera) this.placeCamera();
		this.focusPendingFrame();
		this.renderer?.schedule();
	}

	clear(): void {
		this.editor.load(emptyFile());
	}

	/** Marks frames that have decision notes, beside their names on the canvas. */
	private updateDecisions(decisions = true): void {
		if (!this.file || !this.renderer) return;
		// Decisions come from every note that links here, so they're only counted again when notes change or frames do.
		const frames = JSON.stringify(this.editor.doc.pages.flatMap((p) => this.editor.doc.must(p).children.map((id) => [id, this.editor.doc.get(id)?.name])));
		const counts = decisions || frames !== this.framesSeen ? decisionCounts(this.app, this.file, this.editor.doc) : this.renderer.frameBadges;
		this.framesSeen = frames;
		const links = linkCounts(this.editor.doc, this.linkEnd);
		const sig = JSON.stringify([[...counts], [...links]]);
		if (sig === JSON.stringify([[...this.renderer.frameBadges], [...this.renderer.frameLinks]])) return;
		this.renderer.frameBadges = counts;
		this.renderer.frameLinks = links;
		this.renderer.schedule();
		this.placeNoteHandle();
	}

	private notePeek: NotePeek | null = null;
	private readonly linkEnd = (link: string) => linkEnd(this.app, link, this.file?.path ?? "");

	/** Opens a note behind a layer. The one a sheet is kept in opens beside it, as the two are edited together. */
	private openNote(note: PeekNote, beside: boolean): void {
		const file = note.path === null ? null : this.app.vault.getFileByPath(note.path);
		if (file && note.saved) this.flowNotes.open(file);
		else if (file?.extension === "md") void this.notes?.open({ path: file.path, title: file.basename, subpath: note.subpath, via: "layer" }, beside ? "split" : null);
		else this.openLink(note.link, beside);
	}
	/** The top-level frames and their names when decisions were last counted. */
	private framesSeen = "";

	private onDocChanged(): void {
		if (!this.loadError) this.requestSave();
	}

	// ------------------------------------------------------------ toolbar

	/**
	 * While a path's points are being edited, a bar above the toolbar offers
	 * what a click does there (select, add, bend, cut), Delete and Done.
	 */
	private buildPointBar(stage: HTMLElement): void {
		const bar = stage.createDiv({ cls: "dc-toolbar dc-point-bar", attr: { role: "toolbar", "aria-label": "Edit points" } });
		bar.hide();
		const modes: { mode: PenEditMode; icon: string; label: string; key: string }[] = [
			{ mode: "select", icon: "mouse-pointer-2", label: "Select points: drag points and handles", key: "V" },
			{ mode: "add", icon: "pen-tool", label: "Add point: click a segment", key: "P" },
			{ mode: "bend", icon: "spline", label: "Bend: click a point to switch corner and curve, or drag to pull handles", key: "B" },
			{ mode: "cut", icon: "scissors", label: "Cut: click a point or segment to open or split the path", key: "C" },
		];
		const buttons = new Map<PenEditMode, HTMLElement>();
		for (const m of modes) {
			const b = bar.createEl("button", { cls: "dc-tool clickable-icon", attr: { "aria-label": m.label.replace(/:.*/, "") } });
			setIcon(b, m.icon);
			setTooltip(b, `${m.label} (${m.key})`, { placement: "top" });
			b.addEventListener("click", () => {
				this.interaction?.pen.setMode(m.mode);
				this.canvasEl?.focus();
			});
			buttons.set(m.mode, b);
		}
		bar.createDiv({ cls: "dc-toolbar-sep" });
		const del = bar.createEl("button", { cls: "dc-tool clickable-icon", attr: { "aria-label": "Delete point" } });
		setIcon(del, "trash-2");
		setTooltip(del, "Delete the selected point (⌫)", { placement: "top" });
		del.addEventListener("click", () => {
			this.interaction?.pen.key("Delete");
			this.canvasEl?.focus();
		});
		const done = bar.createEl("button", { cls: "dc-point-done", text: "Done" });
		setTooltip(done, "Stop editing points (Enter)", { placement: "top" });
		done.addEventListener("click", () => {
			this.interaction?.pen.finish();
			this.canvasEl?.focus();
		});
		const sync = () => {
			const pen = this.interaction?.pen;
			const on = !!pen?.editId;
			bar.toggle(on);
			this.toolbarEl?.toggleClass("is-editing-points", on);
			if (!pen || !on) return;
			for (const [mode, b] of buttons) b.toggleClass("is-active", pen.mode === mode);
			del.toggleClass("is-disabled", pen.activeIndex === null);
		};
		this.register(this.editor.on("overlay", sync));
	}

	private buildToolbar(stage: HTMLElement): void {
		const bar = stage.createDiv({ cls: "dc-toolbar", attr: { role: "toolbar", "aria-label": "Tools" } });
		this.toolbarEl = bar;
		this.toolTips = [];
		const tipOn = (el: HTMLElement, label: string) => {
			this.toolTips.push([el, label]);
			setTooltip(el, label, { placement: this.tipSide() });
		};
		// A grip to drag the toolbar to another edge of the canvas; right-click anywhere on it for the same choice.
		const grip = bar.createDiv({ cls: "dc-toolbar-grip", attr: { "aria-hidden": "true" } });
		setIcon(grip, "grip-vertical");
		tipOn(grip, "Drag to move the toolbar");
		this.dragToolbar(grip);
		bar.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			this.toolbarMenu(e);
		});
		// Each button belongs to the modes it is shown in; with none given it shows in all.
		let modes = "";
		const inModes = (el: HTMLElement) => {
			if (modes) el.dataset.modes = modes;
			return el;
		};
		const button = (icon: string, label: string, onClick: (e: MouseEvent) => void, cls = "") => {
			const b = inModes(bar.createEl("button", { cls: `dc-tool clickable-icon ${cls}`.trim() }));
			setIcon(b, icon);
			tipOn(b, label);
			b.setAttr("aria-label", label.replace(/ \(.*\)$/, ""));
			b.addEventListener("click", onClick);
			return b;
		};
		const pick = (tool: Tool) => {
			this.endPlacing();
			this.editor.setTool(tool);
			this.canvasEl?.focus();
		};
		const sep = () => inModes(bar.createDiv({ cls: "dc-toolbar-sep" }));
		for (const t of NAV_TOOLS) this.toolButtons.set(t.tool, button(t.icon, tip(t), () => pick(t.tool)));
		modes = "design flow";
		this.toolButtons.set("scale", button(SCALE_TOOL.icon, tip(SCALE_TOOL), () => pick("scale")));
		sep();
		this.toolButtons.set("frame", button("frame", "Frame (F)", () => pick("frame")));
		this.toolButtons.set("area", button("square-dashed", "Area: a region behind your frames that moves with them (⇧S)", () => pick("area")));

		// Shapes: the button draws the last shape used; the arrow beside it lists them all.
		const group = inModes(bar.createDiv({ cls: "dc-tool-group" }));
		const shape = group.createEl("button", { cls: "dc-tool clickable-icon" });
		const more = group.createEl("button", { cls: "dc-tool-more clickable-icon" });
		setIcon(more, "chevron-down");
		tipOn(more, "Shapes");
		more.setAttr("aria-label", "Shapes");
		const showShape = (t: ToolDef) => {
			this.shapeTool = t.tool;
			setIcon(shape, t.icon);
			this.toolTips = this.toolTips.filter(([el]) => el !== shape);
			tipOn(shape, tip(t));
			shape.setAttr("aria-label", t.label);
		};
		showShape(SHAPE_TOOLS.find((t) => t.tool === this.shapeTool) ?? SHAPE_TOOLS[0]);
		shape.addEventListener("click", () => pick(this.shapeTool));
		more.addEventListener("click", () => {
			const menu = new PopMenu();
			for (const t of SHAPE_TOOLS) {
				menu.addItem((i) =>
					i
						.setTitle(t.label)
						.setHint(t.key ?? "")
						.setIcon(t.icon)
						.setChecked(this.editor.tool === t.tool)
						.onClick(() => {
							showShape(t);
							pick(t.tool);
						}),
				);
			}
			// Open away from the edge the toolbar sits on: upwards from the bottom, downwards otherwise.
			menu.showAt(group, this.toolbarDockNow() === "bottom" ? "above" : "below");
		});
		this.shapeButton = { el: shape, show: (tool) => showShape(SHAPE_TOOLS.find((t) => t.tool === tool) ?? SHAPE_TOOLS[0]) };
		this.toolButtons.set("pen", button("pen-tool", "Pen (P)", () => pick("pen")));

		this.toolButtons.set("text", button("type", "Text (T)", () => pick("text")));
		sep();
		const openFrom = (el: HTMLElement, menu: PopMenu) => {
			el.addClass("is-open");
			menu.onClose(() => el.removeClass("is-open"));
			menu.showAt(el, this.toolbarDockNow() === "bottom" ? "above" : "below");
		};
		modes = "design";
		const comps = button("component", "Components", () => openFrom(comps, this.componentMenu()));
		modes = "design flow";
		const insert = button("plus", "Insert: image, icon, sticky note or website", () => {
			const menu = new PopMenu();
			menu.addItem((i) => i.setTitle("Image…").setIcon("image").setHint("⇧⌘K").onClick(() => void this.placeImage()));
			menu.addItem((i) => i.setTitle("Icon").setIcon("smile").setHint("I").setChecked(this.editor.tool === "icon").onClick(() => pick("icon")));
			menu.addItem((i) => i.setTitle("Sticky note").setIcon("sticky-note").setHint("N").setChecked(this.editor.tool === "note").onClick(() => pick("note")));
			if (Platform.isDesktopApp) menu.addItem((i) => i.setTitle("Capture a website…").setIcon("globe").onClick(() => void this.plugin.openCapture(this.file?.path)));
			openFrom(insert, menu);
		});
		insert.setAttr("aria-label", "Insert");
		const wireButton = button("panels-top-left", "Wireframe screens and parts", () => this.wire?.toggle());
		const wire = new WirePalette(stage, this.editor, {
			pictures: this.kitPictures(),
			focus: () => this.canvasEl?.focus({ preventScroll: true }),
			onToggle: (open) => {
				wireButton.toggleClass("is-active", open);
				wireButton.setAttr("aria-expanded", String(open));
				this.updateInsets();
			},
		});
		this.wire = wire;
		this.register(() => wire.dispose());
		this.register(this.editor.on("doc", () => wire.refresh()));
		this.register(this.editor.on("selection", () => wire.refresh()));
		this.insertButton = insert;
		// What each mode is for sits in the middle, between moving around and looking things up.
		modes = "review";
		sep();
		this.commentButton = button("message-circle", "Comment, or ask an agent (C)", () => {
			this.setCommenting(!this.comments?.active);
			this.canvasEl?.focus();
		});
		button("chevron-left", "Previous open comment", () => this.comments?.step(-1));
		button("chevron-right", "Next open comment", () => this.comments?.step(1));
		this.pinsButton = button("eye", "Show or hide pins (⇧C)", () => this.togglePins());
		modes = "prototype";
		sep();
		const playGroup = inModes(bar.createDiv({ cls: "dc-tool-group" }));
		const playButton = button("play", "Play", () => this.play(this.flowToPlay()));
		const flowsButton = button("chevron-down", "Choose where to play from", () => openFrom(playGroup, this.flowMenu()));
		flowsButton.removeClass("dc-tool");
		flowsButton.addClass("dc-tool-more");
		playGroup.append(playButton, flowsButton);
		button("monitor-play", "Play from the selected screen", () => {
			const id = this.editor.selection[0];
			const screen = id ? topFrameOf(this.editor.doc, id) : null;
			if (screen && this.editor.doc.get(screen)?.type === "frame") this.play(screen);
			else new Notice("Select a screen, or a layer in it, to play from there.");
		});
		button("mouse-pointer-click", "Add an interaction to the selected layer", () => {
			const sel = this.editor.selection;
			if (sel.length !== 1) return void new Notice("Select one layer to add an interaction to it.");
			addInteraction(this.editor, sel[0]);
			if (!this.plugin.settings.panels.right) this.setPanel("right", true);
			this.canvasEl?.focus();
		});
		modes = "dev";
		sep();
		button("copy", "Copy the selection's CSS", () => this.copySelectionCss());
		button("code-xml", "Show the code", () => this.showCode());
		button("download", "Export the selection", () => this.exportFromToolbar());
		modes = "";
		sep();
		button("search", "Find (⌘F)", () => this.openFind());
		modes = "design review prototype dev";
		this.flowButton = button("waypoints", "Show or hide flow pieces and annotations", () => this.toggleFlow(), "dc-flow-toggle");
		modes = "design dev flow";
		button("history", "Version history", () => this.showHistory());
		this.updateToolbar();
		this.applyToolbarDock();
	}

	/** The toolbar's tooltips, re-placed when it moves so they open away from its edge. */
	private toolTips: [HTMLElement, string][] = [];
	/** The edge chosen while dragging the toolbar, before it is saved. */
	private dockPreview: ToolbarDock | null = null;

	/** The edge the toolbar is on now: the chosen one, except in a tab too narrow for anything but the bottom. */
	private toolbarDockNow(): ToolbarDock {
		if (this.toolbarEl?.parentElement?.parentElement?.hasClass("is-narrow")) return "bottom";
		return this.dockPreview ?? this.plugin.settings.toolbarDock ?? "bottom";
	}

	private tipSide(): "top" | "bottom" | "left" | "right" {
		return ({ bottom: "top", top: "bottom", left: "right", right: "left" } as const)[this.toolbarDockNow()];
	}

	/** Puts the toolbar on its edge, beside whichever panel is open there. */
	applyToolbarDock(): void {
		const bar = this.toolbarEl;
		const root = bar?.parentElement?.parentElement;
		if (!bar || !root) return;
		const dock = this.toolbarDockNow();
		if (root.dataset.toolbar === dock) return;
		root.dataset.toolbar = dock;
		const grip = bar.querySelector(".dc-toolbar-grip");
		if (grip instanceof HTMLElement) setIcon(grip, dock === "left" || dock === "right" ? "grip-horizontal" : "grip-vertical");
		const side = this.tipSide();
		for (const [el, label] of this.toolTips) setTooltip(el, label, { placement: side });
	}

	/** Moves the toolbar to an edge in every open design, and remembers it. */
	private async setToolbarDock(dock: ToolbarDock): Promise<void> {
		this.plugin.settings.toolbarDock = dock;
		await this.plugin.saveSettings();
		this.app.workspace.getLeavesOfType(VIEW_TYPE_DESIGN).forEach((l) => {
			if (l.view instanceof DesignView) l.view.applyToolbarDock();
		});
	}

	private toolbarMenu(e: MouseEvent): void {
		const menu = new PopMenu();
		menu.addHeading("Toolbar position");
		const now = this.plugin.settings.toolbarDock ?? "bottom";
		for (const [dock, title, icon] of [
			["bottom", "Bottom", "panel-bottom"],
			["top", "Top", "panel-top"],
			["left", "Left", "panel-left"],
			["right", "Right", "panel-right"],
		] as const) {
			menu.addItem((i) => i.setTitle(title).setIcon(icon).setChecked(now === dock).onClick(() => void this.setToolbarDock(dock)));
		}
		menu.showAtMouseEvent(e);
	}

	/** Dragging the grip moves the toolbar to whichever edge of the free canvas the pointer is nearest, and it stays there. */
	private dragToolbar(grip: HTMLElement): void {
		grip.addEventListener("pointerdown", (down) => {
			if (down.button !== 0) return;
			const stage = this.toolbarEl?.parentElement;
			if (!stage) return;
			down.preventDefault();
			grip.setPointerCapture(down.pointerId);
			let moved = false;
			const move = (e: PointerEvent) => {
				if (!moved && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 8) return;
				moved = true;
				activeDocument.body.addClass("dc-dragging-toolbar");
				const r = stage.getBoundingClientRect();
				const l = parseFloat(stage.style.getPropertyValue("--dc-inset-left")) || 0;
				const rt = parseFloat(stage.style.getPropertyValue("--dc-inset-right")) || 0;
				const x = e.clientX - r.left;
				const y = e.clientY - r.top;
				// Measured in proportion to the free area, so a wide canvas doesn't favour top and bottom.
				const w = Math.max(1, r.width - l - rt);
				const h = Math.max(1, r.height);
				const near: [ToolbarDock, number][] = [
					["left", (x - l) / w],
					["right", (r.width - rt - x) / w],
					["top", y / h],
					["bottom", (h - y) / h],
				];
				near.sort((a, b) => a[1] - b[1]);
				if (this.dockPreview !== near[0][0]) {
					this.dockPreview = near[0][0];
					this.applyToolbarDock();
				}
			};
			const up = () => {
				grip.removeEventListener("pointermove", move);
				activeDocument.body.removeClass("dc-dragging-toolbar");
				const chosen = this.dockPreview;
				this.dockPreview = null;
				if (moved && chosen) void this.setToolbarDock(chosen);
			};
			grip.addEventListener("pointermove", move);
			grip.addEventListener("pointerup", up, { once: true });
			grip.addEventListener("pointercancel", up, { once: true });
		});
	}

	/**
	 * Plays the page as a prototype, full screen: from a frame, else the
	 * selected layer's frame, else the first frame in reading order.
	 */
	/** Which tab the right panel shows, remembered across designs. */
	panelMode(): PanelMode {
		const f = this.plugin.settings.panels.folded;
		return f?.["mode-flow"] ? "flow" : f?.["mode-prototype"] ? "prototype" : f?.inspect ? "inspect" : f?.["mode-agent"] ? "agent" : "design";
	}

	/** Goes to a mode the user picked. Review starts ready to comment. */
	private chooseMode(mode: PanelMode): void {
		const changed = this.panelMode() !== mode;
		this.setPanelMode(mode);
		if (!changed) return;
		if (mode === "agent" && this.editor.page.children.length) this.setCommenting(true);
		// With everything hidden there is no switch to show the change.
		if (this.plugin.settings.panels.hidden) new Notice(`${this.modeLabel()} mode`, 1500);
	}

	/** Puts every open design in a mode, with the panels as they were when it was last used. */
	setPanelMode(mode: PanelMode): void {
		const p = this.plugin.settings.panels;
		const from = this.panelMode();
		if (mode !== from) {
			const next = p.modes?.[mode] ?? (mode === "flow" ? { left: true, right: true, tab: "kit" } : { left: p.left, right: true, tab: p.tab });
			p.modes = { ...p.modes, [from]: { left: p.left, right: p.right, tab: p.tab } };
			Object.assign(p, next);
			p.folded = { ...p.folded, inspect: mode === "inspect", "mode-prototype": mode === "prototype", "mode-agent": mode === "agent", "mode-flow": mode === "flow" };
			void this.plugin.saveSettings();
		}
		this.eachView((v) => v.enterMode(mode));
	}

	/** Brings this view in line with the mode: what is under way ends, and the panels, tools and pins follow. */
	private enterMode(mode: PanelMode): void {
		if (this.viewer || !this.interaction) return;
		const ed = this.editor;
		if (ed.panelMode !== mode) {
			const i = this.interaction;
			i.abortDrag();
			i.text.finish();
			i.pen.finish();
			i.crop.finish();
			ed.setTool("move");
			if (mode !== "agent") {
				this.endPlacing();
				this.review?.setResolved(false);
			}
			if (mode !== "prototype") ed.protoLink = null;
			ed.flowHover = null;
		}
		ed.panelMode = mode;
		ed.inspectMode = mode === "inspect";
		this.applyPanels();
		this.showTab(this.plugin.settings.panels.tab, false);
		this.props?.render();
		this.updateModeSwitch();
		this.updateToolbar();
		this.applyPins();
		this.placeAgentHandle();
		this.startCard?.();
		this.dropHidden();
		ed.measures = [];
		ed.measureTarget = null;
		ed.emit("overlay");
		this.interaction.updateCursor();
	}

	private eachView(fn: (v: DesignView) => void): void {
		for (const l of this.app.workspace.getLeavesOfType(VIEW_TYPE_DESIGN)) if (l.view instanceof DesignView) fn(l.view);
	}

	private modeLabel(): string {
		return MODES.find((m) => m.mode === this.panelMode())?.label ?? "Design";
	}

	/** For edits the user asks for outright (a drop, a command): goes to Design, where layers can change. */
	private toDesign(): void {
		if (!this.editor.canEdit) this.setPanelMode("design");
	}

	private drawFrame(): void {
		this.toDesign();
		this.editor.setTool("frame");
		this.canvasEl?.focus({ preventScroll: true });
	}

	/** Says why a key or a drag did nothing, now and then rather than every time. */
	private sayBlocked(): void {
		if (Date.now() - this.blockedAt < 5000) return;
		this.blockedAt = Date.now();
		new Notice(`Layers can't be changed in ${this.modeLabel()}. Press ⌥1 for Design.`);
	}

	/** Stops clicks leaving comments and requests, as when another tool is picked. */
	private endPlacing(): void {
		this.comments?.setMode(false);
	}

	// ---------------------------------------------------------- pins

	/** Shows the pins this mode calls for: in Review those not hidden there, elsewhere none unless asked for. */
	private applyPins(): void {
		const s = this.plugin.settings;
		const review = this.panelMode() === "agent";
		const comments = review ? !!s.commentPinsHidden : !s.pinsEverywhere;
		const agents = review ? !!s.agentPinsHidden : !s.pinsEverywhere;
		this.comments?.setPinsHidden(comments, agents);
		this.requests?.setPinsHidden(agents);
		if (this.pinsButton) setIcon(this.pinsButton, comments && agents ? "eye-off" : "eye");
		this.review?.refresh();
	}

	private savePins(patch: { pinsEverywhere?: boolean; commentPinsHidden?: boolean; agentPinsHidden?: boolean }): void {
		Object.assign(this.plugin.settings, patch);
		void this.plugin.saveSettings();
		this.eachView((v) => v.applyPins());
	}

	/** Shows or hides every pin: in Review, or (separately) in the other modes. */
	togglePins(): void {
		const s = this.plugin.settings;
		if (this.panelMode() !== "agent") return this.savePins({ pinsEverywhere: !s.pinsEverywhere });
		const hide = !(s.commentPinsHidden && s.agentPinsHidden);
		this.savePins({ commentPinsHidden: hide, agentPinsHidden: hide });
	}

	/** Shows or hides only the pins of requests for agents, in Review. */
	toggleAgentPins(): void {
		if (this.panelMode() !== "agent") this.setPanelMode("agent");
		this.savePins({ agentPinsHidden: !this.plugin.settings.agentPinsHidden });
	}

	private showPins(): void {
		const s = this.plugin.settings;
		if (s.commentPinsHidden || s.agentPinsHidden) this.savePins({ commentPinsHidden: false, agentPinsHidden: false });
	}

	// ---------------------------------------------------------- Review's panel

	/** How many comments there were when requests were last numbered. */
	private commentsSeen = 0;

	private renderReview(el: HTMLElement): void {
		this.review?.render(el);
	}

	private reviewTab(): ReviewTab {
		return this.plugin.settings.reviewTab ?? "agents";
	}

	private setReviewTab(tab: ReviewTab): void {
		this.plugin.settings.reviewTab = tab;
		void this.plugin.saveSettings();
		// New pins are for whoever is listed; All leaves that as it was.
		this.eachView((v) => {
			if (tab !== "all") v.askAgent = null;
			v.review?.refresh();
		});
	}

	/** Whether new pins ask an agent. */
	private asksAgent(): boolean {
		return !this.viewer && (this.askAgent ?? this.reviewTab() !== "people");
	}

	/** Clicks on layers are leaving requests for agents. */
	get asking(): boolean {
		return !!this.comments?.active && this.asksAgent();
	}

	/** Makes sure Review lists what was just written, whoever it is for. */
	private showInList(agents: boolean): void {
		if (this.panelMode() !== "agent") return;
		if (this.review?.resolved) this.review.setResolved(false);
		if (!inTab(this.reviewTab(), agents)) this.setReviewTab(agents ? "agents" : "people");
	}

	// ---------------------------------------------------------- toolbar menus

	/** The design's components, to place one in the middle of the view. */
	private componentMenu(): PopMenu {
		const menu = new PopMenu();
		const all = this.libraries.choices();
		if (all.length) menu.addHeading("Place an instance");
		else menu.addItem((i) => i.setTitle("No components yet").setDescription("Select a frame and press ⌥⌘K to make one").setIcon("component").setDisabled(true));
		for (const c of all.slice(0, 12))
			menu.addItem((i) =>
				i.setTitle(c.name).setHint(c.from).setIcon("component").onClick(() => {
					this.endPlacing();
					this.libraries.placeInView(c.id);
					this.canvasEl?.focus();
				}),
			);
		menu.addSeparator();
		menu.addItem((i) => i.setTitle(all.length > 12 ? `All ${all.length} in Assets` : "Open Assets").setIcon("shapes").onClick(() => this.openLeft("assets")));
		return menu;
	}

	/** The frame Play starts from: the chosen flow's, else the first flow's, else the first screen. */
	private flowToPlay(): string | undefined {
		const ed = this.editor;
		const flows = flowsOf(ed.doc, ed.pageId);
		return (flows.find((f) => f.frame === this.playFlow) ?? flows[0])?.frame ?? flowFrames(ed.doc, ed.pageId)[0];
	}

	/** The user's own pieces, shared by every design. */
	private pictures: KitPictures | null = null;
	/** The wireframe palette, over the toolbar. */
	private wire: WirePalette | null = null;

	/** Pictures of the kit's pieces, shared by the Kit tab and the wireframe palette. */
	private kitPictures(): KitPictures {
		return (this.pictures ??= new KitPictures(this.measurer, this.images, this.mine));
	}

	private readonly mine = new MyKit(this.app, () => this.plugin.templateFolder(), this.measurer);
	private kit: KitPanel | null = null;
	private flowButton: HTMLElement | null = null;
	/** Sheets and annotations kept in notes. */
	private readonly flowNotes: FlowNotes;

	/** Hides the flow pieces for a clean look at the screens, or brings them back. */
	private toggleFlow(): void {
		this.editor.hideFlow = !this.editor.hideFlow;
		this.dropHidden();
		this.updateFlowButton();
		this.editor.emit("overlay");
	}

	/** Lets go of flow pieces that have just been hidden. */
	private dropHidden(): void {
		const ed = this.editor;
		const kept = ed.selection.filter((id) => {
			const piece = pieceOf(ed.doc, id);
			return !piece || !ed.flowHidden(piece);
		});
		if (kept.length !== ed.selection.length) ed.select(kept);
	}

	/** The button is there only when the page has something to hide. */
	private updateFlowButton(): void {
		const ed = this.editor;
		this.flowButton?.toggleClass("is-hidden", !ed.page.children.some((id) => ed.doc.get(id)?.kit && !isArea(ed.doc.get(id))));
		this.flowButton?.toggleClass("is-active", !ed.hideFlow);
		this.flowButton?.setAttr("aria-pressed", String(!ed.hideFlow));
	}

	/** Asks what a connector let go over empty canvas leads to, and puts it there. */
	private pickNext(from: string, side: JoinSide, at: Point): void {
		const ed = this.editor;
		const r = this.canvasEl?.getBoundingClientRect();
		if (!r) return;
		const p = ed.worldToScreen(at);
		const add = (piece: string) => {
			const made = addNext(ed, from, side, piece, at);
			if (made.text) this.interaction?.text.start(made.text);
		};
		const menu = new PopMenu();
		menu.addHeading("What comes next?");
		for (const [id, icon] of [["step", "square"], ["choice", "diamond"], ["dialog", "app-window"], ["page", "file"], ["start", "circle"]]) menu.addItem((i) => i.setTitle(id === "start" ? "End" : (pieceDef(id)?.name ?? id)).setIcon(icon).onClick(() => add(id)));
		menu.addSeparator();
		menu.addItem((i) => i.setTitle("Phone screen").setIcon("smartphone").onClick(() => add("phone")));
		menu.addItem((i) => i.setTitle("Note").setIcon("sticky-note").onClick(() => add("note")));
		menu.showAtPosition({ x: r.left + p.x, y: r.top + p.y });
	}

	/** Opens the note some synced words are in when they have links or formatting, which typing here would lose. */
	private editInNote(id: string): boolean {
		const from = this.editor.doc.get(id)?.textFrom;
		const note = from && this.noteText.isRich(id) ? this.noteText.sourceOf(from) : null;
		if (!from || !note) return false;
		this.flowNotes.open(note, splitLinkText(from.link).subpath);
		new Notice("These words have links or formatting, so they are edited in their note.");
		return true;
	}

	/** Notes dragged from Obsidian's file list. */
	private draggedNotes(): TFile[] {
		const d = (this.app as unknown as { dragManager?: DragManagerLike }).dragManager?.draggable;
		const files = d?.type === "file" ? [d.file] : d?.type === "files" ? (d.files ?? []) : [];
		return files.filter((f): f is TFile => f instanceof TFile && f.extension === "md");
	}

	/** Shows dropped notes as cards. A long one asks which part to show. */
	private async dropNotes(notes: TFile[], at: Point): Promise<void> {
		const here = this.file?.path ?? "";
		let y = at.y;
		for (const n of notes) {
			const from = { link: this.app.metadataCache.fileToLinktext(n, here, true) };
			const spot = { x: at.x, y };
			const text = (await this.noteText.textFor(from)) ?? "";
			if (text.length > 600 && notes.length === 1) return chooseCopy(this.app, here, from, (part) => void this.flowNotes.card(part, spot));
			await this.flowNotes.card(from, spot);
			const b = this.editor.selectionBounds();
			if (b) y = b.y + b.height + 24;
		}
	}

	private flowMenu(): PopMenu {
		const ed = this.editor;
		const menu = new PopMenu();
		const flows = flowsOf(ed.doc, ed.pageId);
		const now = this.flowToPlay();
		if (flows.length) menu.addHeading("Play from");
		else menu.addItem((i) => i.setTitle("No starting points yet").setDescription("Play starts at the first screen. Add starting points in the panel, with nothing selected.").setDisabled(true));
		for (const f of flows)
			menu.addItem((i) =>
				i
					.setTitle(f.name)
					.setIcon("play")
					.setHint(ed.doc.get(f.frame)?.name ?? "")
					.setChecked(f.frame === now)
					.onClick(() => {
						this.playFlow = f.frame;
						this.play(f.frame);
					}),
			);
		return menu.setCheckAtEnd();
	}

	/** Copies the selected layer's own CSS rule, from Dev's toolbar. */
	private copySelectionCss(): void {
		const ids = this.editor.inPaintOrder(this.editor.selection);
		if (!ids.length) return void new Notice("Select a layer to copy its CSS.");
		const css = cssOf(this.editor.doc, ids);
		if (!css) return void new Notice(ids.length === 1 ? "This layer has no CSS of its own." : "These layers have no CSS of their own.");
		void navigator.clipboard.writeText(css);
		new Notice(ids.length === 1 ? "Copied its CSS." : `Copied the CSS of ${ids.length} layers.`);
	}

	/** Export choices for the selection, from Dev's toolbar. */
	private exportFromToolbar(): void {
		if (!this.editor.selection.length) return void new Notice("Select layers to export.");
		const anchor = this.toolbarEl?.querySelector<HTMLElement>('[aria-label="Export the selection"]');
		const menu = new PopMenu();
		// The same formats and scale as the panel's Export section.
		const scale = PropertiesPanel.exportScale;
		for (const [format, title, icon] of [["png", "PNG", "image"], ["jpg", "JPG", "image"], ["webp", "WebP", "image"], ["svg", "SVG", "file-code"], ["pdf", "PDF", "file-text"]] as const)
			menu.addItem((i) => i.setTitle(title).setHint(format === "svg" ? "" : `${scale}x`).setIcon(icon).onClick(() => void this.exportLayers(scale, format)));
		if (anchor) menu.showAt(anchor, this.toolbarDockNow() === "bottom" ? "above" : "below");
	}

	/** The mode switch, on the canvas at the top. */
	private modeSwitch: HTMLElement | null = null;
	/** The pill behind the mode in use, which glides from one to the next. */
	private modePill: HTMLElement | null = null;

	private buildModeSwitch(stage: HTMLElement): void {
		if (this.viewer) return;
		const el = stage.createDiv({ cls: "dc-modes", attr: { role: "tablist", "aria-label": "Mode" } });
		this.modeSwitch = el;
		this.modePill = el.createDiv({ cls: "dc-mode-pill is-still", attr: { "aria-hidden": "true" } });
		// A name hidden in a narrow tab, or a count, changes the buttons' widths: the pill follows at once.
		const sizes = new ResizeObserver(() => this.placeModePill(true));
		this.register(() => sizes.disconnect());
		MODES.forEach((m, i) => {
			const b = el.createEl("button", { cls: "dc-mode", attr: { role: "tab" } });
			b.dataset.mode = m.mode;
			sizes.observe(b);
			setIcon(b.createSpan({ cls: "dc-mode-icon" }), m.icon);
			b.createSpan({ cls: "dc-mode-label", text: m.label });
			b.createSpan({ cls: "dc-mode-count is-hidden" });
			setTooltip(b, `${m.label}: ${m.what} (⌥${i + 1})`, { placement: "bottom" });
			b.addEventListener("click", () => {
				this.chooseMode(m.mode);
				this.canvasEl?.focus();
			});
		});
		this.updateModeSwitch();
	}

	/** Marks the mode in use, on the switch and on the view (which shows that mode's tools). */
	updateModeSwitch(): void {
		const mode = this.panelMode();
		const root = this.modeSwitch?.closest<HTMLElement>(".dc-root");
		const name = MODES.find((m) => m.mode === mode)?.id ?? "design";
		if (root) root.dataset.mode = name;
		if (name !== "flow" && name !== "design") this.wire?.close();
		for (const b of Array.from(this.modeSwitch?.querySelectorAll<HTMLElement>(".dc-mode") ?? [])) {
			const on = b.dataset.mode === mode;
			b.toggleClass("is-active", on);
			b.setAttr("aria-selected", String(on));
			if (b.dataset.mode === "agent") {
				// Only what needs you: an agent or someone else wrote last.
				const n = this.comments?.yoursCount() ?? 0;
				b.setAttr("aria-label", n ? `Review, ${n} need${n === 1 ? "s" : ""} you` : "Review");
				const count = b.querySelector<HTMLElement>(".dc-mode-count");
				count?.toggleClass("is-hidden", !n);
				count?.setText(n > 99 ? "99+" : String(n));
			}
		}
		this.placeModePill(false);
	}

	/** Puts the pill behind the mode in use; `still` when it shouldn't glide there. */
	private placeModePill(still: boolean): void {
		const on = this.modeSwitch?.querySelector<HTMLElement>(".dc-mode.is-active");
		const left = `${on?.offsetLeft ?? 0}px`;
		const width = `${on?.offsetWidth ?? 0}px`;
		const pill = this.modePill;
		// Hidden, as in a tab at the back: there is nothing to measure.
		if (!pill || !on?.offsetWidth || (pill.style.left === left && pill.style.width === width)) return;
		pill.toggleClass("is-still", still || !pill.style.width);
		pill.setCssStyles({ left, width });
	}

	play(from?: string): void {
		const ed = this.editor;
		const frames = flowFrames(ed.doc, ed.pageId);
		const flows = flowsOf(ed.doc, ed.pageId);
		const start = from ?? (ed.selection[0] ? topFrameOf(ed.doc, ed.selection[0]) : null) ?? flows[0]?.frame ?? frames[0];
		if (!start) return void new Notice("Add a frame to play.");
		new PlayModal(this.app, ed.doc, start, this.images, (target) => openPrototypeLink(this.app, target, this.file?.path ?? "")).open();
	}

	/** Asks what to match the layer on, then selects every layer on the page that matches. */
	selectMatchingMenu(id: string, at: { x: number; y: number }): void {
		const ed = this.editor;
		const n = ed.doc.get(id);
		if (!n) return;
		const menu = new PopMenu();
		menu.addHeading("Select layers with");
		for (const by of matchOptions(n)) {
			const ids = matchingLayers(ed.doc, ed.pageId, id, by);
			menu.addItem((i) =>
				i
					.setTitle(MATCH_LABELS[by])
					.setHint(String(ids.length))
					.onClick(() => {
						ed.select(ids);
						new Notice(`Selected ${ids.length} layer${ids.length === 1 ? "" : "s"}.`);
					}),
			);
		}
		menu.showAtPosition(at);
	}

	/** Renames the selection together: a pattern with numbers, or find and replace. */
	renameLayers(): void {
		const ids = this.editor.selection.filter((id) => this.editor.doc.get(id));
		this.toDesign();
		if (ids.length === 1) return this.renameFrame(ids[0]);
		if (ids.length) new RenameLayersModal(this.app, this.editor, ids).open();
	}

	/** Opens the search box for layers and text. */
	openFind(): void {
		const stage = this.canvasEl?.parentElement;
		if (!stage) return;
		this.findBox ??= new FindBox(stage, this.editor, () => this.canvasEl?.focus());
		this.findBox.open();
	}

	private updateToolbar(): void {
		const tool = this.editor.tool;
		// While clicks leave comments or requests, that is the tool in use.
		const placing = !!this.comments?.active;
		for (const [t, b] of this.toolButtons) b.toggleClass("is-active", t === tool && !placing);
		this.insertButton?.toggleClass("is-active", tool === "icon" || tool === "note");
		const isShape = SHAPE_TOOLS.some((t) => t.tool === tool);
		// Choosing a shape by key shows it on the shapes button too.
		if (isShape && tool !== this.shapeTool) this.shapeButton?.show(tool);
		this.shapeButton?.el.toggleClass("is-active", isShape);
	}

	/** The left panel (tabs: Layers, and more to come) and the right one (properties), floating over the canvas. */
	private buildPanels(root: HTMLElement, stage: HTMLElement): { layersEl: HTMLElement; propsEl: HTMLElement } {
		const state = this.plugin.settings.panels;
		const left = root.createDiv({ cls: "dc-float dc-float-left" });
		this.buildPanelResizer(left, root);
		// Header: the open panel's title (and its own buttons) on the left, the panel icons on the right.
		const head = left.createDiv({ cls: "dc-float-head" });
		const title = head.createDiv({ cls: "dc-float-title" });
		const actions = head.createDiv({ cls: "dc-float-actions" });
		const tabs = head.createDiv({ cls: "dc-float-tabs" });
		const layersEl = left.createDiv({ cls: "dc-float-body" });
		const right = root.createDiv({ cls: "dc-float dc-float-right" });
		this.buildPanelResizer(right, root, "right");
		const propsEl = right.createDiv({ cls: "dc-float-body" });
		this.panelEls = { left, right, title, actions, tabs, bodies: new Map([["layers", layersEl]]), labels: new Map() };
		this.addPanelTab("layers", "Layers", "layers");
		const kitEl = left.createDiv({ cls: "dc-float-body is-hidden" });
		this.kit = new KitPanel(kitEl, this.editor, {
			app: this.app,
			pictures: this.kitPictures(),
			mine: this.mine,
			view: () => (this.plugin.settings.panels.kit as KitView | undefined) ?? "flow",
			setView: (view) => {
				this.plugin.settings.panels.kit = view;
				void this.plugin.saveSettings();
			},
			openWireframe: () => this.wire?.show(),
			folded: (key) => !!this.plugin.settings.panels.folded?.[key],
			setFolded: (key, folded) => {
				const p = this.plugin.settings.panels;
				p.folded = { ...p.folded, [key]: folded };
				void this.plugin.saveSettings();
			},
			openFile: (path) => void this.openNotePath(path),
			focus: () => this.canvasEl?.focus({ preventScroll: true }),
		});
		this.register(() => this.kit?.dispose());
		this.addPanelTab("kit", "Flow kit", "blocks", kitEl);
		const assetsEl = left.createDiv({ cls: "dc-float-body is-hidden" });
		const assetsHost = { app: this.app, measurer: this.measurer, images: this.images, openVariables: (at?: { set: string; find?: string }) => this.openVariables(at), openDesignSystems: () => this.openDesignSystems(), libraries: this.libraries };
		this.assets = new AssetsPanel(assetsEl, this.editor, assetsHost);
		this.addPanelTab("assets", "Assets", "shapes", assetsEl);
		const librariesEl = left.createDiv({ cls: "dc-float-body is-hidden" });
		this.libraryPanel = new AssetsPanel(librariesEl, this.editor, assetsHost, true);
		this.addPanelTab("libraries", "Libraries", "library", librariesEl);
		const notesEl = left.createDiv({ cls: "dc-float-body is-hidden" });
		this.notes = new NotesPanel(notesEl, this.app, this.editor, () => this.file, this, (frame, at) => this.file && startDecision(this.app, this.file, frame, this.plugin.decisionTemplateFolder(), at), () => this.plugin.decisionTemplateFolder());
		this.addPanelTab("notes", "Notes", "notebook-text", notesEl);
		this.review = new ReviewList(this.app, this.editor, {
			comments: () => this.comments,
			requests: () => (this.viewer ? null : this.requests),
			author: () => ({ name: this.plugin.commentAuthor(), fromGit: !this.plugin.settings.commentAuthor && !!this.plugin.gitName }),
			setAuthor: (name) => this.plugin.setCommentAuthor(name),
			tab: () => this.reviewTab(),
			setTab: (tab) => this.setReviewTab(tab),
			pinsHidden: () => {
				const s = this.plugin.settings;
				const tab = this.reviewTab();
				return (tab !== "people" && !!s.agentPinsHidden) || (tab !== "agents" && !!s.commentPinsHidden);
			},
			showPins: () => this.showPins(),
			hidePanel: () => this.setPanel("right", false),
			commenting: () => !!this.comments?.active,
			startCommenting: () => this.setCommenting(true),
			companion: () => this.plugin.settings.agentCompanion,
			noteMenu: (ref, e) => this.notes?.menu(ref, e),
		});
		this.register(() => this.review?.dispose());
		this.register(this.editor.on("selection", () => this.notes?.refresh()));
		this.register(this.editor.on("doc", (info) => !info?.live && this.review?.refresh()));
		this.register(this.editor.on("doc", (info) => !info?.live && this.notes?.refresh()));
		this.register(this.editor.on("page", () => this.updatePanelTitle()));
		this.register(this.editor.on("doc", () => this.updatePanelTitle()));
		const collapse = head.createEl("button", { cls: "dc-float-collapse clickable-icon" });
		setIcon(collapse, "panel-left-close");
		setTooltip(collapse, "Hide this panel");
		collapse.addEventListener("click", () => this.setPanel("left", false));
		// Brings back the left panel, or everything after ⌘\.
		const restore = stage.createEl("button", { cls: "dc-float-restore clickable-icon" });
		setIcon(restore, "panel-left-open");
		restore.addEventListener("click", () => (this.plugin.settings.panels.hidden ? this.togglePanels() : this.setPanel("left", true)));
		const restoreRight = stage.createEl("button", { cls: "dc-float-restore is-right clickable-icon", attr: { "aria-label": "Show the properties panel" } });
		setIcon(restoreRight, "panel-right-open");
		setTooltip(restoreRight, "Show the properties panel", { placement: "left" });
		restoreRight.addEventListener("click", () => this.setPanel("right", true));
		this.panelEls.restore = restore;
		this.panelEls.restoreRight = restoreRight;
		// Before panels hid one at a time, both off meant everything hidden.
		if (!state.left && !state.right && state.hidden === undefined) Object.assign(state, { left: true, right: true, hidden: true });
		this.applyPanels();
		const observer = new ResizeObserver(() => this.updateInsets());
		observer.observe(left);
		observer.observe(right);
		this.register(() => observer.disconnect());
		return { layersEl, propsEl };
	}

	/** Adds an icon to the left panel's header; its body shows when the icon is chosen. */
	private addPanelTab(id: string, label: string, icon: string, body?: HTMLElement): void {
		const p = this.panelEls;
		if (!p) return;
		if (body) p.bodies.set(id, body);
		p.labels.set(id, label);
		const b = p.tabs.createEl("button", { cls: "dc-float-tab clickable-icon" });
		setIcon(b, icon);
		setTooltip(b, label);
		b.setAttr("aria-label", label);
		b.dataset.tab = id;
		b.addEventListener("click", () => this.showTab(id));
		this.showTab(this.plugin.settings.panels.tab, false);
	}

	/** The header's title: the open tab's name. Pages have their own section in the Layers tab. */
	private updatePanelTitle(): void {
		const p = this.panelEls;
		if (!p) return;
		const id = this.currentTab;
		const title = id === "layers" ? "Layers" : (p.labels.get(id) ?? "");
		if (p.title.textContent === title && !p.actions.childElementCount) return;
		p.title.empty();
		p.actions.empty();
		p.title.createSpan({ text: title });
	}

	/** Asking an agent with pins, on or off: clicks on layers write requests. Turning it on goes to Review. */
	setAsking(on: boolean): void {
		if (this.viewer) return;
		if (on) {
			this.setPanelMode("agent");
			this.showInList(true);
			this.askAgent = true;
		}
		this.setCommenting(on);
	}

	/** Asks agents for changes: the box opens on the selection, if there is one, and clicks on other layers write more. Again, it stops. */
	askAgents(): void {
		if (this.asking) return this.setAsking(false);
		const some = this.editor.selection.length > 0;
		this.setAsking(true);
		if (some) this.requests?.ask();
	}

	/** Puts one frame or layer back as it was in another version, and saves. False when it is like that already. */
	async restoreFrom(from: Doc, id: string): Promise<boolean> {
		const changed = this.editor.restoreFrom(from, id);
		if (!changed) return false;
		// Its text would count as typed here and go into the notes it comes from: the notes win, as after a restore of the whole file.
		this.noteText.reset();
		await this.save();
		return true;
	}

	/** Adds one frame or layer from another version beside the one there is now, and saves. Returns the copy's name. */
	async copyFrom(from: Doc, id: string, label: string): Promise<string> {
		const name = this.editor.copyFrom(from, id, label);
		await this.save();
		return name;
	}

	/** The vault's folder on disk, on desktop. */
	private vaultBase(): string {
		const a = this.app.vault.adapter;
		return a instanceof FileSystemAdapter ? a.getBasePath() : "";
	}

	/** Skills the user's agents can use; none where they can't be read (mobile). */
	private async skills(): Promise<Skill[]> {
		return Platform.isDesktopApp ? listSkills([this.vaultBase(), this.plugin.settings.codeFolder ?? ""]) : [];
	}

	/** Requests for agents on this design, kept in the plugin's settings by design path. */
	private makeRequests(stage: HTMLElement, canvas: HTMLElement, picker: LayerPicker): AgentRequests {
		const s = this.plugin.settings;
		const r = new AgentRequests(stage, canvas, this.app, this.editor, picker, {
			file: () => this.file,
			load: () => s.agentRequests?.[this.file?.path ?? ""] ?? [],
			save: (list) => {
				const path = this.file?.path;
				if (!path) return;
				const all = { ...s.agentRequests };
				if (list.length) all[path] = list;
				else delete all[path];
				s.agentRequests = all;
				void this.plugin.saveSettings();
			},
			// Until one is chosen here, the model picked for agents elsewhere.
			target: () => s.agentTarget ?? (!Platform.isDesktopApp ? "copy" : s.teamModel ? `terminus:${s.teamModel}` : "terminus"),
			setTarget: (t) => {
				s.agentTarget = t;
				if (startsAgent(t)) s.teamModel = modelOf(t);
				void this.plugin.saveSettings();
			},
			listOnly: () => !!s.askListOnly,
			setListOnly: (on) => {
				s.askListOnly = on || undefined;
				void this.plugin.saveSettings();
			},
			author: () => this.plugin.commentAuthor(),
			terminusProblem: () => {
				if (!Platform.isDesktopApp) return { action: "Copy instead", why: "Agents can only be started in Terminus on desktop." };
				const state = terminusState(this.app);
				return state === "ready" ? null : TERMINUS_FIX[state];
			},
			fixTerminus: () => {
				if (!Platform.isDesktopApp) {
					s.agentTarget = "copy";
					void this.plugin.saveSettings();
					this.review?.refresh();
				} else void fixTerminus(this.app, terminusState(this.app));
			},
			startAgent: (file, name, prompt, model) => this.plugin.startRequestAgent(file, name, prompt, model),
			places: () => this.plugin.agentPlaces(this.file?.path ?? ""),
			openTab: () => {
				this.setPanelMode("agent");
				this.setPanel("right", true);
				this.showInList(true);
			},
			commentInstead: (layer, at, parts, attachments) => {
				this.askAgent = false;
				this.comments?.compose(layer, at, parts, attachments, true);
			},
			closeComment: () => this.comments?.closePop(),
			added: () => this.showInList(true),
			runningAgents: () => (Platform.isDesktopApp ? listSessions(this.app) : []),
			sendToAgent: (id, text) => sendToSession(this.app, id, text),
			skills: () => this.skills(),
			commentCount: () => this.comments?.count ?? 0,
			fullPath: (path) => {
				const a = this.app.vault.adapter;
				return a instanceof FileSystemAdapter ? a.getFullPath(path) : undefined;
			},
		});
		r.onChange = () => {
			this.updateModeSwitch();
			this.comments?.redraw();
			this.review?.refresh();
			this.placeAgentHandle();
		};
		return r;
	}

	/** An agent answered: with Review in view its pin says so, anywhere else a notice does, and opens it. */
	private sayAnswered(path: string, said: LastWord): void {
		if (this.panelMode() === "agent" && this.containerEl.isShown()) return;
		// The design can be open in more than one tab; one of them says it.
		const key = `${path} ${said.date} ${said.text.length}`;
		if (DesignView.answered === key) return;
		DesignView.answered = key;
		const words = plainWords(said.text);
		const open = () => {
			this.app.workspace.setActiveLeaf(this.leaf, { focus: true });
			this.setPanelMode("agent");
			this.comments?.reveal(path);
		};
		new Notice(
			createFragment((f) => {
				const box = f.createDiv({ cls: "dc-answer-notice" });
				box.addEventListener("click", open);
				box.createDiv({ cls: "dc-answer-notice-who", text: `${said.author ?? "An agent"} replied${this.file ? ` on ${this.file.basename}` : ""}` });
				box.createDiv({ text: words.length > 140 ? `${words.slice(0, 139).trimEnd()}…` : words });
				box.createDiv({ cls: "dc-answer-notice-open", text: "Click to open" });
			}),
			12000,
		);
	}

	/** Commenting on or off: clicks on layers leave a comment, or a request for an agent. Turning it on goes to Review. */
	private setCommenting(on: boolean): void {
		const c = this.comments;
		if (!c) return;
		if (on) {
			if (this.panelMode() !== "agent") this.setPanelMode("agent");
			this.editor.setTool("move");
			// With the pins hidden, each new one would be too.
			this.showPins();
		}
		c.setMode(on);
	}

	private slideTabs: (() => void) | null = null;

	showTab(id: string, save = true): void {
		const p = this.panelEls;
		if (!p) return;
		// The kit belongs to Flow; what is made with it stays in every mode.
		if (!p.bodies.has(id) || (id === "kit" && this.panelMode() !== "flow")) id = "layers";
		for (const [k, el] of p.bodies) el.toggleClass("is-hidden", k !== id);
		this.assets?.setVisible(id === "assets");
		this.libraryPanel?.setVisible(id === "libraries");
		this.notes?.setVisible(id === "notes");
		this.kit?.setVisible(id === "kit");
		this.currentTab = id;
		this.updatePanelTitle();
		for (const b of Array.from(p.tabs.children) as HTMLElement[]) b.toggleClass("is-active", b.dataset.tab === id);
		this.slideTabs ??= glide(p.tabs, "left-tabs");
		this.slideTabs();
		if (save && this.plugin.settings.panels.tab !== id) {
			this.plugin.settings.panels.tab = id;
			void this.plugin.saveSettings();
		}
	}

	/**
	 * Shows what an agent is doing: the companion walks to the layers
	 * (on the page they are on) and says it in its bubble.
	 */
	agentActivity(a: { doing: string; target: string; ids?: string[]; mood?: Mood | null; expression?: Expression }, agent: AgentIdentity | null = null): void {
		const stage = this.stageEl;
		if (!stage || this.viewer) return;
		const ed = this.editor;
		const key = agent?.id ?? "main";
		// Only steps that change layers outline them.
		if (a.ids?.length && (a.mood === "typing" || a.mood === "clicking")) this.agentMarks?.changing(key, a.ids, agent?.color ?? "var(--color-orange, #e8834e)");
		else this.agentMarks?.busy(key);
		if (!this.plugin.settings.agentCompanion) return;
		let entry = this.companions.get(key);
		if (!entry) {
			const c = new AgentCompanion(stage, agent?.name ?? agentName());
			if (agent) c.setColor(agent.color);
			// Clicking the character offers its terminal (for an agent started in Terminus) and to hide it.
			c.onMenu((e) => {
				const menu = new PopMenu();
				if (agent && this.plugin.terminalOf(agent.id))
					menu.addItem((i) => i.setTitle("Show its terminal").setIcon("terminal-square").onClick(() => void this.plugin.showAgentTerminal(agent.id)));
				menu.addItem((i) => i.setTitle("Dismiss").setDescription("It comes back if the agent works here again").setIcon("x").onClick(() => c.leave()));
				menu.addItem((i) => i.setTitle("Hide agent characters").setHint("⇧⌘\\").setIcon("eye-off").onClick(() => void this.plugin.toggleAgentCompanion()));
				menu.showAtMouseEvent(e);
			});
			c.onShownChange = (shown) => {
				// Gone and back, it starts afresh: its work is brought into view again.
				if (!agent && !shown) this.userSteers = false;
				this.updateAgentsClear();
				this.placeAgentsAway();
			};
			entry = { c, world: null, name: agent?.name ?? agentName(), color: agent?.color ?? null, work: [] };
			this.companions.set(key, entry);
		} else if (!agent) entry.c.setName((entry.name = agentName()));
		const companion = entry;
		const here = (all: string[]) => all.filter((id) => ed.doc.get(id) && ed.pageOf(id) === ed.pageId);
		let ids = here(a.ids ?? []);
		// Before it has touched a layer, it waits at the frames it was given.
		if (!ids.length && !companion.c.spot) ids = here(agent?.frames ?? []);
		let point: { x: number; y: number } | null = null;
		if (ids.length) {
			const b = unionRects(ids.map((id) => ed.doc.worldBounds(id)));
			if (b) {
				companion.work = ids;
				// Work out of sight is brought into view, so the user can watch it happen, until they look elsewhere.
				const vis = ed.visibleRect();
				const tl = ed.screenToWorld({ x: vis.x, y: vis.y });
				const br = ed.screenToWorld({ x: vis.x + vis.width, y: vis.y + vis.height });
				const seen = b.x < br.x && b.x + b.width > tl.x && b.y < br.y && b.y + b.height > tl.y;
				// Agents kept to a frame never move the view: several work at once, and the user steers.
				if (!seen && !agent && !this.userSteers) {
					const fits = b.width * ed.camera.zoom < vis.width * 0.9 && b.height * ed.camera.zoom < vis.height * 0.9;
					if (fits) {
						const c = ed.worldToScreen({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
						const mid = ed.visibleCenter();
						ed.setCamera({ zoom: ed.camera.zoom, x: ed.camera.x + mid.x - c.x, y: ed.camera.y + mid.y - c.y });
					} else ed.zoomToRect(b, 64, ed.camera.zoom);
					this.userSteers = false;
				}
				const at = ed.screenToWorld({ x: vis.x, y: vis.y });
				const { zoom } = ed.camera;
				point = ed.worldToScreen(agentSpot(b, { x: at.x, y: at.y, width: vis.width / zoom, height: vis.height / zoom }, zoom, companion.c.spot ? companion.world : null));
			}
		}
		companion.c.show({ doing: a.doing, target: a.target, point, mood: a.mood ?? null, expression: a.expression });
		// Wherever it stands, it belongs to that place on the canvas, not to the window.
		companion.world = companion.c.spot && ed.screenToWorld(companion.c.spot);
		this.placeAgentsAway();
	}

	private placeAgentsAway(): void {
		if (!this.stageEl) return;
		this.agentsAway ??= new AgentsAway(this.stageEl, this.editor, (key) => this.goToAgent(key));
		this.agentsAway.place([...this.companions].flatMap(([key, { c, world, name, color }]) => (c.shown && world ? [{ key, name, color, world }] : [])));
	}

	/** Shows what an agent is working on. Its next steps are followed again, until the user looks elsewhere. */
	private goToAgent(key: string): void {
		const ed = this.editor;
		const entry = this.companions.get(key);
		if (!entry?.world) return;
		const { x, y } = entry.world;
		const work = unionRects(entry.work.filter((id) => ed.doc.get(id) && ed.pageOf(id) === ed.pageId).map((id) => ed.doc.worldBounds(id)));
		// Where it stands counts too: its work can have moved since.
		const r = unionRects([{ x, y, width: 1, height: 1 }, ...(work ? [work] : [])]);
		if (!r) return;
		const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		this.goingToAgent = true;
		ed.glideToRect(r, 72, ed.camera.zoom, still ? undefined : { request: (cb) => window.requestAnimationFrame(cb), cancel: (id) => window.cancelAnimationFrame(id) });
		this.goingToAgent = ed.gliding;
		this.userSteers = false;
	}

	/** Draws everything again, as after icons or images change. */
	redraw(): void {
		this.renderer?.cache.clear();
		this.renderer?.schedule();
		this.props?.refresh();
	}

	hideAgentCompanion(): void {
		for (const { c } of this.companions.values()) c.hide();
	}

	/** Adds a page after the current one, in the Layers tab's Pages section, ready to name. */
	addPage(): void {
		this.toDesign();
		this.openLeft("layers");
		if (this.pagesSection) this.pagesSection.add();
		else this.editor.addPage();
	}

	stepPage(d: number): void {
		const pages = this.editor.doc.pages;
		const i = pages.indexOf(this.editor.pageId);
		this.editor.showPage(pages[(i + d + pages.length) % pages.length]);
	}

	/** ⌘\\: hides everything for a clear canvas, or brings everything back. */
	togglePanels(): void {
		const p = this.plugin.settings.panels;
		const allBack = p.hidden || (!p.left && !p.right);
		if (allBack) Object.assign(p, { hidden: false, left: true, right: true });
		else p.hidden = true;
		void this.plugin.saveSettings();
		this.applyPanels();
	}

	/** Shows or hides one panel. Showing one also brings back the toolbar if everything was hidden. */
	setPanel(side: "left" | "right", show: boolean): void {
		const p = this.plugin.settings.panels;
		if (show && p.hidden) {
			p.hidden = false;
			// Coming back from hiding everything shows only the panel asked for, if the other was closed before.
		}
		if (p[side] === show && !show) return;
		p[side] = show;
		void this.plugin.saveSettings();
		this.applyPanels();
	}

	/** Shows the left panel on a tab, for buttons that lead to one. */
	private openLeft(tab: string): void {
		if (this.plugin.settings.panels.hidden || !this.plugin.settings.panels.left) this.setPanel("left", true);
		this.showTab(tab);
	}

	private applyPanels(): void {
		const p = this.panelEls;
		if (!p) return;
		const s = this.plugin.settings.panels;
		const all = !!s.hidden;
		p.left.toggleClass("is-hidden", all || !s.left);
		p.right.toggleClass("is-hidden", all || !s.right);
		p.restore?.toggleClass("is-hidden", !all && s.left);
		p.restoreRight?.toggleClass("is-hidden", all || s.right);
		p.left.parentElement?.toggleClass("is-right-closed", !all && !s.right);
		if (p.restore) {
			const tip = all ? "Show panels and toolbar (⌘\\)" : "Show the layers panel";
			setTooltip(p.restore, tip, { placement: "right" });
			p.restore.setAttr("aria-label", tip);
		}
		// Hidden means everything: the toolbar and zoom control too, for a clear canvas.
		p.left.parentElement?.toggleClass("is-ui-hidden", all);
		this.updateInsets();
	}

	/**
	 * The left panel's right edge drags to change its width, remembered for
	 * every design. Double-click the edge to go back to the usual width;
	 * with the edge focused, the arrow keys change it too.
	 */
	private buildPanelResizer(panel: HTMLElement, root: HTMLElement, side: "left" | "right" = "left"): void {
		const DEFAULT = DEFAULT_PANEL_WIDTH[side];
		const MIN = PANEL_WIDTH_LIMITS[side].min;
		const MAX = PANEL_WIDTH_LIMITS[side].max;
		const key = side === "left" ? "leftWidth" : "rightWidth";
		// Dragging away from the panel's own side widens it.
		const sign = side === "left" ? 1 : -1;
		// At most half the view (before the view has a size, the largest allowed).
		const max = () => {
			const w = root.getBoundingClientRect().width;
			return w > 0 ? Math.max(MIN, Math.min(MAX, w * 0.5)) : MAX;
		};
		const apply = (w: number) => {
			const width = Math.round(Math.max(MIN, Math.min(max(), w)));
			root.style.setProperty(`--dc-${side}-width`, `${width}px`);
			handle.setAttr("aria-valuenow", String(width));
			this.updateInsets();
			return width;
		};
		const save = (w: number) => {
			this.plugin.settings.panels[key] = w === DEFAULT ? undefined : w;
			void this.plugin.saveSettings();
		};
		const handle = panel.createDiv({ cls: `dc-float-resize is-${side}`, attr: { role: "separator", "aria-orientation": "vertical", "aria-label": "Panel width", "aria-valuemin": String(MIN), tabindex: "0" } });
		setTooltip(handle, "Drag to resize. Double-click to reset.", { placement: side === "left" ? "right" : "left", delay: 600 });
		this.panelWidthAppliers[side] = () => apply(this.plugin.settings.panels[key] ?? DEFAULT);
		window.requestAnimationFrame(() => apply(this.plugin.settings.panels[key] ?? DEFAULT));
		handle.addEventListener("pointerdown", (e) => {
			if (e.button !== 0) return;
			e.preventDefault();
			handle.setPointerCapture(e.pointerId);
			const startX = e.clientX;
			const start = panel.getBoundingClientRect().width;
			root.addClass("is-resizing-panel");
			let width = start;
			const move = (ev: PointerEvent) => (width = apply(start + sign * (ev.clientX - startX)));
			const up = () => {
				handle.removeEventListener("pointermove", move);
				handle.removeEventListener("pointerup", up);
				handle.removeEventListener("lostpointercapture", up);
				root.removeClass("is-resizing-panel");
				save(width);
			};
			handle.addEventListener("pointermove", move);
			handle.addEventListener("pointerup", up);
			handle.addEventListener("lostpointercapture", up);
		});
		handle.addEventListener("dblclick", () => save(apply(DEFAULT)));
		handle.addEventListener("keydown", (e) => {
			if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
			e.preventDefault();
			e.stopPropagation();
			const step = e.shiftKey ? 48 : 16;
			save(apply(panel.getBoundingClientRect().width + sign * (e.key === "ArrowRight" ? step : -step)));
		});
	}

	private panelWidthAppliers: Partial<Record<"left" | "right", () => void>> = {};

	/** Applies the panel widths and size from settings. */
	applyPanelPrefs(): void {
		this.panelWidthAppliers.left?.();
		this.panelWidthAppliers.right?.();
		const size = this.plugin.settings.panelSize ?? "regular";
		const root = this.contentEl.querySelector<HTMLElement>(".dc-root");
		root?.toggleClass("dc-size-small", size === "small");
		root?.toggleClass("dc-size-large", size === "large");
		this.updateInsets();
	}

	/** Tells the editor which parts of the canvas the panels cover, and keeps the toolbar centred in the rest. */
	private updateInsets(): void {
		const p = this.panelEls;
		const stage = this.canvasEl?.parentElement;
		if (!p || !stage) return;
		const s = stage.getBoundingClientRect();
		const l = p.left.hasClass("is-hidden") ? null : p.left.getBoundingClientRect();
		const r = p.right.hasClass("is-hidden") ? null : p.right.getBoundingClientRect();
		const left = l && l.width ? Math.max(0, l.right - s.left) : 0;
		const right = r && r.width ? Math.max(0, s.right - r.left) : 0;
		// In a narrow tab the panels stop above the toolbar, and the toolbar uses the full width.
		const narrow = s.width - left - right < 320;
		p.left.parentElement?.toggleClass("is-narrow", narrow);
		this.editor.insets = { left, right, top: 0, bottom: narrow ? 64 : 0 };
		stage.style.setProperty("--dc-inset-left", narrow ? "0px" : `${left}px`);
		stage.style.setProperty("--dc-inset-right", narrow ? "0px" : `${right}px`);
		// Without room beside the mode switch, the zoom button goes to the bottom corner.
		const free = stage.clientWidth - (narrow ? 0 : (parseFloat(stage.style.getPropertyValue("--dc-inset-left")) || 0) + right);
		stage.toggleClass("is-tight", free < 660);
		stage.toggleClass("is-snug", free < 460);
		this.placeAgentsAway();
		this.applyToolbarDock();
		// What is being built is kept clear of the wireframe tray.
		if (this.wire?.isOpen) {
			const w = this.wire.el.getBoundingClientRect();
			const dock = this.toolbarDockNow();
			const inset = this.editor.insets;
			if (dock === "top") inset.top = w.bottom - s.top;
			else if (dock === "left") inset.left = w.right - s.left;
			else if (dock === "right") inset.right = s.right - w.left;
			else inset.bottom = s.bottom - w.top;
		}
		this.placeAgentHandle();
	}

	/** The ways to begin, shown on an empty page. */
	private buildStartCard(stage: HTMLElement): void {
		const ed = this.editor;
		const actions: StartAction[] = [
			{ icon: "frame", title: "Draw a frame", key: "F", run: () => ed.setTool("frame") },
			{ icon: "type", title: "Write text", key: "T", run: () => ed.setTool("text") },
			{ icon: "image", title: "Place an image…", run: () => void this.placeImage() },
			{ icon: "file-code", title: "Import an SVG as layers…", run: () => void this.pickSvg() },
			{ icon: "waypoints", title: "Map a user flow", key: "⌥3", run: () => this.setPanelMode("flow") },
		];
		if (Platform.isDesktopApp) actions.push({ icon: "globe", title: "Capture a website…", run: () => void this.plugin.openCapture(this.file?.path) });
		const card = new StartCard(stage, actions, () => void this.plugin.openGallery());
		const flowCard = new StartCard(
			stage,
			[...FLOW_TEMPLATES.filter((t) => FLOW_ICONS[t.id]).map((t) => ({ icon: FLOW_ICONS[t.id], title: t.name, run: () => addTemplate(ed, t.id) })), { icon: "square", title: "Just one step", run: () => void dropPiece(ed, "step", ed.screenToWorld(ed.visibleCenter())) }],
			undefined,
			{ title: "Map a flow", sub: "Start from a template, or piece by piece.", foot: "Everything in the Flow kit can be clicked or dragged here." },
		);
		const update = () => {
			const empty = ed.canEdit && !ed.page.children.length && ed.tool === "move";
			card.show(empty && !ed.flowMode);
			flowCard.show(empty && ed.flowMode);
			this.updateFlowButton();
		};
		this.startCard = update;
		this.register(ed.on("doc", update));
		this.register(ed.on("page", update));
		this.register(ed.on("tool", update));
		update();
	}

	private buildZoomControl(stage: HTMLElement): void {
		const z = stage.createEl("button", { cls: "dc-zoom" });
		this.zoomLabel = z;
		this.minimap = new Minimap(stage, this.editor);
		this.minimap.show(!!this.plugin.settings.minimap);
		this.register(() => this.minimap?.dispose());
		setTooltip(z, "Zoom");
		z.addEventListener("click", (e) => {
			const ed = this.editor;
			const menu = new PopMenu();
			menu.addItem((i) => i.setTitle("Zoom in").setIcon("zoom-in").onClick(() => ed.zoomStep(1)));
			menu.addItem((i) => i.setTitle("Zoom out").setIcon("zoom-out").onClick(() => ed.zoomStep(-1)));
			menu.addSeparator();
			menu.addItem((i) => i.setTitle("Zoom to fit").setHint("⇧1").onClick(() => ed.zoomToFit()));
			menu.addItem((i) => i.setTitle("Zoom to selection").setHint("⇧2").onClick(() => ed.zoomToSelection()));
			menu.addItem((i) => i.setTitle("Zoom to 100%").setHint("⇧0").onClick(() => ed.zoomAt(ed.visibleCenter(), 1)));
			menu.addSeparator();
			const v = this.plugin.settings.view;
			const set = (patch: Parameters<DesignCanvasPlugin["setViewOptions"]>[0]) => void this.plugin.setViewOptions(patch);
			menu.addItem((i) => i.setTitle("Show grid").setHint("⌘'").setChecked(v.grid.show).onClick(() => set({ grid: { ...v.grid, show: !v.grid.show } })));
			menu.addItem((i) => i.setTitle(`Snap to grid (${v.grid.size} px)`).setHint("⇧⌘'").setChecked(v.grid.snap).onClick(() => set({ grid: { ...v.grid, snap: !v.grid.snap } })));
			menu.addItem((i) => i.setTitle("Snap to layers").setChecked(v.snapToObjects).onClick(() => set({ snapToObjects: !v.snapToObjects })));
			menu.addItem((i) => i.setTitle("Snap to pixels").setChecked(v.snapToPixels).onClick(() => set({ snapToPixels: !v.snapToPixels })));
			menu.addItem((i) => i.setTitle("Show pixel grid").setChecked(v.showPixelGrid).onClick(() => set({ showPixelGrid: !v.showPixelGrid })));
			menu.addItem((i) => i.setTitle("Play shaders").setChecked(v.animateShaders).onClick(() => set({ animateShaders: !v.animateShaders })));
			menu.addItem((i) => i.setTitle("Replay shaders").onClick(() => this.replayShaders()));
			menu.addSeparator();
			menu.addItem((i) => i.setTitle("Show page map").setHint("⇧M").setChecked(!!this.plugin.settings.minimap).onClick(() => this.toggleMinimap()));
			menu.showAt(z, "below");
			void e;
		});
		this.updateZoomLabel();

		const clear = stage.createEl("button", { cls: "dc-agents-clear is-hidden" });
		this.agentsClear = clear;
		clear.addEventListener("click", () => {
			for (const { c } of this.companions.values()) c.leave();
		});
	}

	/** Shows the Clear agents button while characters are on the canvas, just left of the zoom. */
	private updateAgentsClear(): void {
		const el = this.agentsClear;
		if (!el) return;
		const shown = [...this.companions.values()].filter(({ c }) => c.shown);
		el.toggleClass("is-hidden", !shown.length);
		if (!shown.length) return;
		el.empty();
		setIcon(el.createSpan({ cls: "dc-agents-clear-icon" }), "x");
		el.createSpan({ text: shown.length > 1 ? `Clear ${shown.length} agents` : "Clear agent" });
		setTooltip(el, "Send the agent characters away when their work is done. They come back if an agent works here again.");
		const zoomWidth = this.zoomLabel?.offsetWidth ?? 48;
		el.setCssProps({ "--dc-zoom-width": `${zoomWidth}px` });
	}

	/** Shows or hides the page map in every open design. */
	toggleMinimap(): void {
		this.plugin.settings.minimap = !this.plugin.settings.minimap;
		void this.plugin.saveSettings();
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_DESIGN)) if (leaf.view instanceof DesignView) leaf.view.minimap?.show(!!this.plugin.settings.minimap);
	}

	private updateZoomLabel(): void {
		this.zoomLabel?.setText(`${Math.round(this.editor.camera.zoom * 100)}%`);
		if (this.agentsClear && !this.agentsClear.hasClass("is-hidden")) this.agentsClear.setCssProps({ "--dc-zoom-width": `${this.zoomLabel?.offsetWidth ?? 48}px` });
	}

	// ------------------------------------------------------------ menus

	private showContextMenu(e: MouseEvent, all = false): void {
		const ed = this.editor;
		if (!ed.canEdit) return this.showModeMenu(e);
		if (ed.flowMode && ed.selection.length && !all) return this.showFlowMenu(e);
		const has = ed.selection.length > 0;
		const nodes = ed.selectedNodes();
		const menu = new PopMenu();
		// Agents first, so they are quick to find; then the usual sections, each under a heading.
		if (has && this.addAgentItems(menu)) menu.addSeparator();
		if (has) menu.addHeading("Edit");
		if (has) {
			menu.addItem((i) => i.setTitle("Copy").setHint("⌘C").setIcon("copy").onClick(() => {
				const t = ed.copySelection();
				if (t) this.keyHost.copy(t);
			}));
		}
		menu.addItem((i) =>
			i.setTitle("Paste").setHint("⌘V").setIcon("clipboard-paste").onClick(() => void this.paste()),
		);
		if (has) menu.addItem((i) => i.setTitle("Paste to replace").setHint("⇧⌘R").setIcon("replace").onClick(() => void this.pasteReplace()));
		if (nodes.length === 1) menu.addItem((i) => i.setTitle("Copy properties").setHint("⌥⌘C").setIcon("pipette").onClick(() => this.copyProperties()));
		if (has && DesignView.copiedProperties) menu.addItem((i) => i.setTitle("Paste properties").setHint("⌥⌘V").setIcon("paintbrush").onClick(() => this.pasteProperties()));
		menu.addItem((i) => i.setTitle("Place image…").setIcon("image").onClick(() => void this.placeImage(this.worldAt(e))));
		if (has) this.addFlowItems(menu, nodes);
		if (!has) {
			menu.addSeparator();
			menu.addItem((i) => i.setTitle("Version history").setIcon("history").onClick(() => this.showHistory()));
		}
		if (has) {
			const linked = nodes.length === 1 ? linksOf(nodes[0]) : [];
			for (const l of linked) menu.addItem((i) => i.setTitle(`Open ${linkTitle(l)}`).setIcon("arrow-up-right").onClick(() => this.openLink(l, false)));
			if (linked.length) menu.addSeparator();
			menu.addItem((i) => i.setTitle("Duplicate").setHint("⌘D").setIcon("copy-plus").onClick(() => ed.duplicateSelection()));
			menu.addItem((i) => i.setTitle("Delete").setHint("⌫").setIcon("trash-2").onClick(() => ed.deleteSelection()));
			menu.addSeparator();
			menu.addHeading("Arrange");
			if (ed.swapPair()) menu.addItem((i) => i.setTitle("Swap positions").setHint("⌥X").setIcon("arrow-left-right").onClick(() => ed.swapPositions()));
			menu.addItem((i) => i.setTitle("Bring to front").setHint("⌘⌥]").setIcon("bring-to-front").onClick(() => ed.reorder("front")));
			menu.addItem((i) => i.setTitle("Bring forward").setHint("⌘]").setIcon("arrow-up").onClick(() => ed.reorder("forward")));
			menu.addItem((i) => i.setTitle("Send backward").setHint("⌘[").setIcon("arrow-down").onClick(() => ed.reorder("backward")));
			menu.addItem((i) => i.setTitle("Send to back").setHint("⌘⌥[").setIcon("send-to-back").onClick(() => ed.reorder("back")));
			menu.addSeparator();
			menu.addHeading("Group and combine");
			menu.addItem((i) => i.setTitle("Group selection").setHint("⌘G").setIcon("group").onClick(() => ed.groupSelection()));
			menu.addItem((i) => i.setTitle("Frame selection").setHint("⌘⌥G").setIcon("frame").onClick(() => ed.frameSelection()));
			if (!nodes.some(isArea)) menu.addItem((i) => i.setTitle("Put an area around it").setIcon("square-dashed").onClick(() => ed.areaSelection()));
			if (nodes.every((n) => canBeArea(ed.doc, n.id))) menu.addItem((i) => i.setTitle(nodes.length > 1 ? "Turn into areas" : "Turn into an area").setIcon("square-dashed").onClick(() => {
				const gone = ed.turnIntoAreas();
				if (gone) new Notice(`Removed ${gone} connector${gone === 1 ? "" : "s"}, since nothing can be joined to an area. Undo brings ${gone === 1 ? "it" : "them"} back.`);
			}));
			if (nodes.some((n) => n.type === "group" || n.type === "frame")) menu.addItem((i) => i.setTitle(nodes.every(isArea) ? "Remove area, keep what is in it" : "Ungroup").setHint("⌘⇧G").setIcon("ungroup").onClick(() => ed.ungroupSelection()));
			const maskOne = nodes.length === 1 && ed.doc.get(nodes[0].parent)?.type !== "page";
			if (nodes.length > 1 || maskOne)
				menu.addItem((i) =>
					i
						.setTitle(maskOne && nodes[0].isMask ? "Stop masking" : "Use as mask")
						.setHint("⌃⌘M")
						.setIcon("venetian-mask")
						.onClick(() => ed.maskSelection()),
				);
			const shapes = nodes.every((n) => n.type !== "text" && n.type !== "line");
			if (shapes && (nodes.length > 1 || (nodes.length === 1 && nodes[0].type === "group"))) {
				const ops: [BooleanOp, string, string][] = [
					["union", "Union", "squares-unite"],
					["subtract", "Subtract", "squares-subtract"],
					["intersect", "Intersect", "squares-intersect"],
					["exclude", "Exclude", "squares-exclude"],
				];
				for (const [op, title, icon] of ops) {
					const current = nodes.length === 1 && nodes[0].booleanOp === op;
					menu.addItem((i) => i.setTitle(`${title} shapes`).setIcon(icon).setChecked(current).onClick(() => ed.combineSelection(op)));
				}
			}
			menu.addSeparator();
			const one = nodes.length === 1 ? nodes[0] : null;
			const areas = nodes.some(isArea);
			if (!areas) menu.addHeading("Components and layout");
			if (one?.isComponent) menu.addItem((i) => i.setTitle("Create instance").setIcon("diamond").onClick(() => ed.createInstanceOf(one.id)));
			if (nodes.length > 1 && nodes.every((n) => n.isComponent)) menu.addItem((i) => i.setTitle("Combine as variants").setIcon("boxes").onClick(() => ed.combineAsVariants()));
			if (one?.isComponentSet || one?.isComponent) menu.addItem((i) => i.setTitle("Add variant").setIcon("plus").onClick(() => ed.addVariant(one.id)));
			if (one && (one.instanceOf || one.sourceId)) menu.addItem((i) => i.setTitle(linkOf(ed.doc, instanceRootOf(ed.doc, one.id)?.instanceOf) ? "Open main component in its library" : "Go to main component").setIcon("component").onClick(() => this.goToMain()));
			if (ed.selectedInstances().length) menu.addItem((i) => i.setTitle("Swap instance…").setIcon("arrow-left-right").onClick(() => this.libraries.swap()));
			if (ed.canPush()) menu.addItem((i) => i.setTitle("Push changes to main component").setIcon("arrow-up-from-line").onClick(() => this.pushToMain()));
			if (one && (one.isComponent || one.isComponentSet || one.instanceOf)) menu.addItem((i) => i.setTitle("Select all instances").setIcon("mouse-pointer-2").onClick(() => this.selectInstances()));
			if (nodes.some((n) => n.instanceOf || n.sourceId)) menu.addItem((i) => i.setTitle("Reset instance").setIcon("rotate-ccw").onClick(() => ed.resetSelection()));
			if (nodes.some((n) => n.instanceOf)) menu.addItem((i) => i.setTitle("Detach instance").setHint("⌥⌘B").setIcon("unlink").onClick(() => ed.detachSelection()));
			if (nodes.some((n) => canRemoveComponent(ed.doc, n))) menu.addItem((i) => i.setTitle("Remove component").setIcon("component").onClick(() => this.removeComponents()));
			if (!areas && !nodes.some((n) => n.isComponent || n.instanceOf || n.isComponentSet)) menu.addItem((i) => i.setTitle("Create component").setHint("⌥⌘K").setIcon("component").onClick(() => ed.createComponent()));
			const laidOut = nodes.every((n) => n.type === "frame" && n.layout);
			// Several layers can always be put in a new auto layout frame, whatever is set inside each.
			if (laidOut) menu.addItem((i) => i.setTitle(nodes.length > 1 ? "Remove auto layout inside each" : "Remove auto layout").setIcon("layout-template").onClick(() => ed.removeAutoLayout()));
			if (!areas && (nodes.length > 1 || !laidOut)) menu.addItem((i) => i.setTitle("Add auto layout").setHint("⇧A").setIcon("layout-template").onClick(() => ed.addAutoLayout()));
			menu.addSeparator();
			menu.addHeading("Layer");
			const allVisible = nodes.every((n) => n.visible);
			menu.addItem((i) => i.setTitle(allVisible ? "Hide" : "Show").setIcon(allVisible ? "eye-off" : "eye").onClick(() => ed.setVisible(ed.selection, !allVisible)));
			const allLocked = nodes.every((n) => n.locked);
			menu.addItem((i) => i.setTitle(allLocked ? "Unlock" : "Lock").setIcon(allLocked ? "lock-open" : "lock").onClick(() => ed.setLocked(ed.selection, !allLocked)));
			if (nodes.length === 1) menu.addItem((i) => i.setTitle("Rename").setIcon("text-cursor-input").onClick(() => this.renameFrame(nodes[0].id)));
			else menu.addItem((i) => i.setTitle(`Rename ${nodes.length} layers…`).setIcon("text-cursor-input").onClick(() => this.renameLayers()));
			if (nodes.length === 1) {
				const at = { x: e.clientX, y: e.clientY };
				menu.addItem((i) => i.setTitle("Select matching…").setIcon("scan-search").onClick(() => this.selectMatchingMenu(nodes[0].id, at)));
			}
			menu.addSeparator();
			menu.addHeading("Link and export");
			if (one && this.file && (one.type === "frame" || one.type === "group" || one.type === "text")) {
				const file = this.file;
				if (one.type === "text") menu.addItem((i) => i.setTitle(one.textFrom ? "Change copy from note…" : "Link text to a note…").setIcon("file-text").onClick(() => chooseCopy(this.app, file.path, one.textFrom, (from) => ed.updateNodes([one.id], (n) => (n.textFrom = from), "text-from"))));
				else menu.addItem((i) => i.setTitle("Link text to a note…").setIcon("file-text").onClick(() => linkFrameText(this.app, ed, this.noteText, file, one.id)));
			}
			menu.addItem((i) => i.setTitle("Export as PNG").setIcon("image").onClick(() => void this.exportSelection("png")));
			menu.addItem((i) => i.setTitle("Export as SVG").setIcon("file-code").onClick(() => void this.exportSelection("svg")));
		} else {
			if (ed.flowMode) {
				if (linkable(ed).length) menu.addItem((i) => i.setTitle("Make prototype links from connectors").setIcon("workflow").onClick(() => this.linkConnectors()));
				menu.addItem((i) => i.setTitle("Draw connectors from prototype links").setIcon("waypoints").onClick(() => this.drawLinks()));
				menu.addItem((i) => i.setTitle("Save as an Obsidian canvas").setIcon("layout-dashboard").onClick(() => void this.exportCanvas()));
				menu.addItem((i) => i.setTitle("Bring in an Obsidian canvas…").setIcon("import").onClick(() => this.importCanvas()));
				menu.addSeparator();
			}
			menu.addItem((i) => i.setTitle("Zoom to fit").setIcon("scan").onClick(() => ed.zoomToFit()));
		}
		menu.showAtMouseEvent(e);
	}

	/** The short right-click menu in Flow: what a flow needs, with everything else one click away. */
	private showFlowMenu(e: MouseEvent): void {
		const ed = this.editor;
		const menu = new PopMenu();
		this.addFlowItems(menu, ed.selectedNodes(), false);
		if (this.requests && !this.viewer) menu.addItem((i) => i.setTitle(this.asking ? "Stop asking for changes" : "Ask an agent…").setIcon("sparkles").onClick(() => this.askAgents()));
		menu.addSeparator();
		menu.addItem((i) => i.setTitle("Copy").setHint("⌘C").setIcon("copy").onClick(() => {
			const t = ed.copySelection();
			if (t) this.keyHost.copy(t);
		}));
		menu.addItem((i) => i.setTitle("Paste").setHint("⌘V").setIcon("clipboard-paste").onClick(() => void this.paste()));
		menu.addItem((i) => i.setTitle("Duplicate").setHint("⌘D").setIcon("copy-plus").onClick(() => ed.duplicateSelection()));
		menu.addItem((i) => i.setTitle("Delete").setHint("⌫").setIcon("trash-2").onClick(() => ed.deleteSelection()));
		menu.addSeparator();
		menu.addItem((i) => i.setTitle("More options…").setIcon("ellipsis").onClick(() => this.showContextMenu(e, true)));
		menu.showAtMouseEvent(e);
	}

	/** What the flow kit offers for the selection. */
	private addFlowItems(menu: PopMenu, nodes: DNode[], heading = true): void {
		const ed = this.editor;
		const ids = ed.topSelection();
		const pieces = nodes.some((n) => { const p = pieceOf(ed.doc, n.id); return !!p && !isArea(p); });
		const { sheets, cards } = this.flowNotes.unsaved(ids);
		const notes = sheets.length + cards.length;
		const screens = ids.filter((id) => flowFrames(ed.doc, ed.pageId).includes(id) && !sheetFor(ed.doc, id));
		if (!ed.flowMode && !pieces) return;
		if (heading) {
			menu.addSeparator();
			menu.addHeading("Flow");
		}
		const piece = ids.length === 1 ? pieceOf(ed.doc, ids[0]) : null;
		const saved = piece && this.flowNotes.noteOf(piece.id);
		if (saved) menu.addItem((i) => i.setTitle("Open its note").setIcon("file-text").onClick(() => this.flowNotes.open(saved)));
		if (notes) menu.addItem((i) => i.setTitle(notes > 1 ? "Save as notes" : "Save as a note").setIcon("file-plus-2").onClick(() => void this.flowNotes.save(ids)));
		if (screens.length) menu.addItem((i) => i.setTitle(screens.length > 1 ? `Add ${screens.length} sheets` : "Add a sheet").setIcon("clipboard-list").onClick(() => addSheets(ed, screens)));
		if (linkable(ed).length) menu.addItem((i) => i.setTitle("Make prototype links from connectors").setIcon("workflow").onClick(() => this.linkConnectors()));
		menu.addItem((i) => i.setTitle("Save to My kit…").setIcon("package-plus").onClick(() => void this.kit?.saveSelection()));
	}

	/** Turns the connectors between screens into prototype links. */
	private linkConnectors(): void {
		const n = connectorsToLinks(this.editor);
		new Notice(n ? `Made ${n} prototype link${n === 1 ? "" : "s"}. Try them with Play in Prototype.` : "Those screens are already linked.");
	}

	private drawLinks(): void {
		const n = linksToConnectors(this.editor);
		new Notice(n ? `Drew ${n} connector${n === 1 ? "" : "s"}.` : "There are no prototype links on this page that aren't drawn already.");
	}

	/** Saves the page's flow as a canvas file beside the design. */
	async exportCanvas(): Promise<void> {
		const ed = this.editor;
		const link = this.file;
		const data = flowToCanvas(ed.doc, ed.pageId, link?.path ?? "", (id) => this.flowNotes.placeOf(id));
		if (!data.nodes.length) return void new Notice("There is no flow on this page to save.");
		try {
			const path = normalizePath(availablePath(this.app, link?.parent?.path ?? "", `${link?.basename ?? "Design"} flow`, "canvas"));
			await this.app.vault.create(path, JSON.stringify(data, null, "\t"));
			new Notice(`Saved ${path}`);
		} catch (err) {
			new Notice(`Couldn't save the canvas: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	/** Adds the cards and arrows of a canvas file as a flow. */
	importCanvas(): void {
		if (!this.editor.canEdit) this.setPanelMode("flow");
		new CanvasPicker(this.app, (file) => void this.addCanvas(file)).open();
	}

	private async addCanvas(file: TFile): Promise<void> {
		try {
			const data = parseCanvas(await this.app.vault.cachedRead(file));
			const words = new Map<string, string>();
			for (const n of data.nodes) if (n.type === "file" && n.file) words.set(n.file, this.app.vault.getAbstractFileByPath(n.file)?.name.replace(/\.md$/, "") ?? n.file);
			const n = canvasToFlow(this.editor, data, (path) => words.get(path) ?? path);
			new Notice(n ? `Brought in ${n} piece${n === 1 ? "" : "s"} from ${file.basename}.` : "That canvas is empty.");
		} catch (err) {
			new Notice(`Couldn't read that canvas: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	/** The right-click menu outside Design: what this mode is for, and the way back to editing. */
	private showModeMenu(e: MouseEvent): void {
		const ed = this.editor;
		const mode = ed.panelMode;
		const one = ed.selection.length === 1 ? ed.selection[0] : null;
		const has = ed.selection.length > 0;
		const menu = new PopMenu();
		if (mode === "agent" && has) {
			menu.addItem((i) => i.setTitle("Comment here").setIcon("message-circle").onClick(() => this.comments?.place(e, true)));
			this.addAgentItems(menu);
			menu.addSeparator();
		}
		if (mode === "prototype") {
			const screen = one ? topFrameOf(ed.doc, one) : null;
			if (one) menu.addItem((i) => i.setTitle("Add an interaction").setIcon("mouse-pointer-click").onClick(() => void addInteraction(ed, one)));
			if (screen && ed.doc.get(screen)?.type === "frame") menu.addItem((i) => i.setTitle(`Play from ${ed.doc.must(screen).name}`).setIcon("monitor-play").onClick(() => this.play(screen)));
			menu.addItem((i) => i.setTitle("Play").setIcon("play").onClick(() => this.play(this.flowToPlay())));
			menu.addSeparator();
		}
		if (mode === "inspect" && has) {
			menu.addItem((i) => i.setTitle("Copy CSS").setIcon("copy").onClick(() => this.copySelectionCss()));
			menu.addItem((i) => i.setTitle("Show the code").setIcon("code-xml").onClick(() => this.showCode()));
			menu.addItem((i) => i.setTitle("Export as PNG").setIcon("image").onClick(() => void this.exportSelection("png")));
			menu.addItem((i) => i.setTitle("Export as SVG").setIcon("file-code").onClick(() => void this.exportSelection("svg")));
			menu.addSeparator();
			if (this.addAgentItems(menu)) menu.addSeparator();
		}
		if (has)
			menu.addItem((i) => i.setTitle("Copy").setHint("⌘C").setIcon("copy").onClick(() => {
				const t = ed.copySelection();
				if (t) this.keyHost.copy(t);
			}));
		if (one) menu.addItem((i) => i.setTitle("Select matching…").setIcon("scan-search").onClick(() => this.selectMatchingMenu(one, { x: e.clientX, y: e.clientY })));
		menu.addItem((i) => i.setTitle(has ? "Zoom to selection" : "Zoom to fit").setHint(has ? "⇧2" : "⇧1").setIcon("scan").onClick(() => (has ? ed.zoomToSelection() : ed.zoomToFit())));
		menu.addSeparator();
		menu.addItem((i) => i.setTitle("Edit in Design").setHint("⌥1").setIcon("pencil-ruler").onClick(() => this.toDesign()));
		menu.showAtMouseEvent(e);
	}

	/**
	 * The agent actions for the selection, under an Agents heading. Shared by
	 * the right-click menu and the agent button beside the selection.
	 * Returns false when none apply.
	 */
	private addAgentItems(menu: PopMenu): boolean {
		const ed = this.editor;
		const team = teamFrames(ed).length > 0;
		const build = Platform.isDesktopApp && ed.topSelection().length === 1;
		const has = ed.selection.length > 0 && !!this.requests && !this.viewer;
		if (!team && !build && !has) return false;
		menu.addHeading("Agents");
		if (!this.viewer)
			menu.addItem((i) =>
				i
					.setTitle(this.asking ? "Stop asking for changes" : "Ask an agent…")
					.setDescription(this.asking ? "What you wrote stays in Review, under Agents" : "Say what should change here, then click other layers to ask for more")
					.setIcon("sparkles")
					.onClick(() => this.askAgents()),
			);
		if (build)
			menu.addItem((i) =>
				i
					.setTitle("Build it in your codebase…")
					.setDescription("An agent turns this into code in your project")
					.setIcon("bot")
					.onClick(() => this.plugin.buildInCode(this, ed.topSelection()[0])),
			);
		if (team)
			menu.addItem((i) =>
				i
					.setTitle("Split frames across agents…")
					.setDescription("Each selected frame gets its own agent in Terminus")
					.setIcon("users")
					.onClick(() => this.plugin.openTeam(this)),
			);
		return true;
	}

	/** A small button beside the selection that offers only the agent actions. */
	private agentHandle: HTMLButtonElement | null = null;

	private buildAgentHandle(stage: HTMLElement): void {
		const b = stage.createEl("button", { cls: "dc-agent-handle", attr: { "aria-label": "Agent actions for the selection", "aria-haspopup": "menu" } });
		setIcon(b, "sparkles");
		setTooltip(b, "Agent actions");
		this.agentHandle = b;
		this.buildNoteHandle(stage);
		b.addEventListener("pointerdown", (e) => e.stopPropagation());
		b.addEventListener("click", (e) => {
			e.stopPropagation();
			const menu = new PopMenu();
			if (!this.addAgentItems(menu)) return;
			b.addClass("is-open");
			menu.onClose(() => b.removeClass("is-open"));
			menu.showAt(b, "below");
		});
		const place = () => this.placeAgentHandle();
		this.register(this.editor.on("selection", place));
		this.register(this.editor.on("camera", place));
		this.register(this.editor.on("doc", place));
		this.register(this.editor.on("tool", place));
		place();
	}

	/** Keeps the agent button by the selection's top-right corner, clear of the panels, or hides it. */
	private placeAgentHandle(): void {
		this.placeAgentButton();
		this.placeNoteHandle();
	}

	private placeAgentButton(): void {
		const b = this.agentHandle;
		if (!b) return;
		const ed = this.editor;
		const r = ed.selectionBounds();
		const probe = new PopMenu();
		const show = !!r && !this.viewer && ed.tool === "move" && ed.panelMode !== "prototype" && !ed.editingTextId && !ed.selectedNodes().every((n) => n.join) && !(ed.flowMode && r.height * ed.camera.zoom < 90) && !this.comments?.active && !this.picker?.active && this.addAgentItems(probe);
		const stage = b.parentElement;
		const from = r && ed.worldToScreen({ x: r.x, y: r.y });
		const to = r && ed.worldToScreen({ x: r.x + r.width, y: r.y });
		const spot = show && from && to && stage ? handleSpot({ left: from.x, right: to.x, top: from.y }, { left: ed.insets.left, right: stage.clientWidth - ed.insets.right }) : null;
		b.toggleClass("is-hidden", !spot);
		if (!spot) return;
		b.setCssStyles({ left: `${Math.round(spot.x)}px`, top: `${Math.round(spot.y)}px` });
	}

	/** The button under the agent one that opens the selection's notes, or saves a sheet as one. */
	private noteHandle: HTMLButtonElement | null = null;
	/** What the note button last showed, so it is only drawn again when that changes. */
	private noteHandleSays = "";

	private buildNoteHandle(stage: HTMLElement): void {
		const b = stage.createEl("button", { cls: "dc-agent-handle dc-note-handle is-hidden" });
		this.noteHandle = b;
		this.noteHandleSays = "";
		b.addEventListener("pointerdown", (e) => e.stopPropagation());
		b.addEventListener("click", (e) => {
			e.stopPropagation();
			const { notes, unsaved } = this.selectionNotes();
			const save = () => {
				if (!unsaved) return;
				b.disabled = true;
				void this.flowNotes.save([unsaved]).finally(() => {
					b.disabled = false;
					this.placeNoteHandle();
				});
			};
			if (!notes.length) return save();
			if (notes.length === 1 && !unsaved) return this.openNote(notes[0], e.metaKey || e.ctrlKey);
			const menu = new PopMenu();
			for (const n of notes) menu.addItem((i) => i.setTitle(linkTitle(n.saved && n.path ? n.path.replace(/\.md$/, "") : n.link)).setIcon(n.path ? "file-text" : "globe").onClick((ev) => this.openNote(n, !!ev && (ev.metaKey || ev.ctrlKey))));
			if (unsaved) menu.addSeparator().addItem((i) => i.setTitle("Save as a note").setIcon("file-plus-2").onClick(save));
			b.addClass("is-open");
			menu.onClose(() => b.removeClass("is-open"));
			menu.showAt(b, "below");
		});
	}

	/** The notes behind the selection, and the sheet that could be saved as one. */
	private selectionNotes(): { notes: NoteTarget[]; unsaved: string | null } {
		const ed = this.editor;
		const piece = ed.selection.length === 1 ? pieceOf(ed.doc, ed.selection[0]) : null;
		return {
			notes: noteTargets(ed.doc, piece ? [piece.id] : ed.selection, this.linkEnd),
			unsaved: piece?.kit?.kind === "sheet" && ed.canEdit && !this.flowNotes.noteOf(piece.id) ? piece.id : null,
		};
	}

	/** Keeps the note button by the selection's corner in every mode, or hides it when there is nothing to open or save. */
	private placeNoteHandle(): void {
		const b = this.noteHandle;
		const stage = b?.parentElement;
		if (!b || !stage) return;
		const ed = this.editor;
		// Review always has its comment tool on, so there it only stops saving, not opening.
		const commenting = !!this.comments?.active;
		const free = ed.selection.length > 0 && !this.viewer && ed.tool === "move" && !ed.editingTextId && (!commenting || ed.panelMode === "agent") && !this.picker?.active;
		// A screen has its mark by its name, which says the same.
		const marked = ed.selection.every((id) => ed.frameLabelRect(id) && ed.frameMarks.has(`${id}|links`));
		const { notes, unsaved } = free && !marked ? this.selectionNotes() : { notes: [], unsaved: null };
		const count = notes.length;
		const r = count || unsaved ? ed.selectionBounds() : null;
		const from = r && ed.worldToScreen({ x: r.x, y: r.y });
		const to = r && ed.worldToScreen({ x: r.x + r.width, y: r.y });
		// Saving is only offered at a size where the sheet can be read. Notes that are there can always be opened.
		const show = !!r && (count > 0 || r.height * ed.camera.zoom >= 90);
		const spot = show && from && to ? handleSpot({ left: from.x, right: to.x, top: from.y }, { left: ed.insets.left, right: stage.clientWidth - ed.insets.right }) : null;
		b.toggleClass("is-hidden", !spot);
		if (!spot) return;
		const says = count > 1 ? `Open one of ${count} notes` : count ? `Open ${linkTitle(notes[0].path?.replace(/\.md$/, "") ?? notes[0].link)}` : "Save as a note";
		if (says !== this.noteHandleSays) {
			this.noteHandleSays = says;
			b.empty();
			setIcon(b, count ? "file-text" : "file-plus-2");
			if (count > 1) b.createSpan({ cls: "dc-note-count", text: String(count) });
			setTooltip(b, says);
			b.setAttr("aria-label", says);
		}
		// Under the agent button when it is showing, and in its place when it isn't.
		const agent = this.agentHandle && !this.agentHandle.hasClass("is-hidden") && this.agentHandle.offsetParent ? this.agentHandle : null;
		b.setCssStyles({ left: `${Math.round(spot.x)}px`, top: `${Math.round(spot.y) + (agent ? 30 : 0)}px` });
	}

	private renameFrame(id: string): void {
		this.layers?.startRename(id);
	}

	// ------------------------------------------------------------ export

	async exportSelection(format: "png" | "svg"): Promise<void> {
		const ed = this.editor;
		let ids = ed.inPaintOrder(ed.topSelection());
		if (!ids.length) ids = [...ed.page.children];
		if (!ids.length) {
			new Notice("Nothing to export yet.");
			return;
		}
		const base = (ids.length === 1 ? ed.doc.must(ids[0]).name : this.file?.basename ?? "design").replace(/[\\/:*?"<>|#^[\]]/g, "-").trim() || "design";
		try {
			const path = await this.app.fileManager.getAvailablePathForAttachment(`${base}.${format}`, this.file?.path);
			if (format === "png") {
				await this.app.vault.createBinary(normalizePath(path), await exportPng(ed.doc, ids, this.measurer, 2, this.images, "image/png", this.shaders));
			} else {
				await this.app.vault.create(normalizePath(path), exportSvg(ed.doc, ids, this.measurer, await svgImageData(ed.doc, ids, this.images), { shaders: this.shaders }));
			}
			new Notice(`Exported ${path}`);
		} catch (err) {
			new Notice(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	/** The one layer code is made for: the selection, or the last top-level frame. */
	private codeTarget(): string | null {
		const ed = this.editor;
		const sel = ed.topSelection();
		const id = sel.length >= 1 ? sel[0] : topLayer(ed.doc, ed.pageId);
		if (!id) new Notice("Nothing to turn into code yet.");
		return id ?? null;
	}

	/** Saves each selected layer (or each top-level frame) as its own image next to the design. */
	async exportLayers(scale: number, format: ExportFormat): Promise<void> {
		const ed = this.editor;
		let ids = ed.inPaintOrder(ed.topSelection());
		if (!ids.length) ids = [...ed.page.children];
		if (!ids.length) {
			new Notice("Nothing to export yet.");
			return;
		}
		const saved: string[] = [];
		try {
			if (format === "pdf") {
				// One document, a page per layer, named after the layer or, for several, the design.
				const one = ids.length === 1 ? ed.doc.must(ids[0]).name : (this.file?.basename ?? "Design");
				const base = one.replace(/[\\/:*?"<>|#^[\]]/g, "-").trim() || "Design";
				const path = normalizePath(await this.app.fileManager.getAvailablePathForAttachment(`${base}.pdf`, this.file?.path));
				await this.app.vault.createBinary(path, await exportPdf(ed.doc, ids, this.measurer, scale, this.images, this.shaders, one));
				new Notice(ids.length === 1 ? `Exported ${path}` : `Exported ${ids.length} pages to ${path}`);
				return;
			}
			for (const id of ids) {
				const base = ed.doc.must(id).name.replace(/[\\/:*?"<>|#^[\]]/g, "-").trim() || "layer";
				const suffix = format !== "svg" && scale !== 1 ? `@${scale}x` : "";
				const path = normalizePath(await this.app.fileManager.getAvailablePathForAttachment(`${base}${suffix}.${format}`, this.file?.path));
				if (format === "svg") await this.app.vault.create(path, exportSvg(ed.doc, [id], this.measurer, await svgImageData(ed.doc, [id], this.images), { shaders: this.shaders }));
				else await this.app.vault.createBinary(path, await exportPng(ed.doc, [id], this.measurer, scale, this.images, format === "jpg" ? "image/jpeg" : format === "webp" ? "image/webp" : "image/png", this.shaders));
				saved.push(path);
			}
			new Notice(saved.length === 1 ? `Exported ${saved[0]}` : `Exported ${saved.length} files next to ${saved[0].split("/").slice(0, -1).join("/") || "the vault root"}`);
		} catch (err) {
			new Notice(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	/** Shows the selected layer (or the first frame) as HTML or JSX with CSS. */
	showCode(): void {
		const ed = this.editor;
		const sel = ed.topSelection();
		const id = sel.length === 1 ? sel[0] : topLayer(ed.doc, ed.pageId);
		if (!id) {
			new Notice("Nothing to turn into code yet.");
			return;
		}
		if (sel.length > 1) new Notice("Showing code for one layer at a time: select a single layer or frame.");
		new CodeModal(this.app, ed.doc, sel.length > 1 ? sel[0] : id, this.file?.path ?? "").open();
	}

	/** True when this view shows the given file. */
	shows(file: TFile): boolean {
		return this.file?.path === file.path;
	}
}
