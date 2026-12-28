import { targetName } from "../engine/find-target";
import { readFlow } from "../engine/flow";
import { annotationText, screenFacts } from "../engine/flow-text";
import { flowFrames } from "../engine/prototype";
import { App, FileSystemAdapter, TFile, WorkspaceLeaf, normalizePath } from "obsidian";
import { isEffectProgram, shaderParams, shaderRunner } from "../engine/shader";
import { AgentOp, applyAgentOps, describeVariables, summarize } from "../engine/agent";
import { VIEWPORTS, addCapturesToDesign, captureAddress, captureOffscreen } from "../capture/capturer";
import { exportBounds, exportPng } from "../engine/export";
import { toCode } from "../engine/code";
import { handoffText } from "./handoff";
import { GUIDE_TOPICS, topicList, topicText } from "./guides";
import { DESIGN_EXTENSION, DesignView, VIEW_TYPE_DESIGN } from "../view/DesignView";
import { CallContext, ToolDef, ToolResult } from "./protocol";
import { scopeRefusal } from "../engine/agent-scope";
import { contextForAgent, readNotePart, topFrameOf } from "../notes-context";
import { decisionTemplates, makeDecision } from "../view/notes-panel";
import { clip } from "../engine/note-text";
import { makeComment, readComment, replyToComment, setResolved } from "../comments";
import { describeImport } from "../engine/svg-import";
import { layoutHints } from "../engine/layout-hints";

export const AGENT_GUIDE = `Design Canvas keeps designs in .design files in the user's Obsidian vault. Each design is a tree of layers on a page.

Layers: frame (a box that holds layers and can use auto layout), group, rect, ellipse, polygon (pointCount corners; innerRadius from 0 to 1 makes a star), line (lineStart and lineEnd: "none", "round", "square", "arrow", "triangle", "triangle-reversed", "circle" or "diamond"; open paths take them too), path (points: [{"x":0,"y":0,"in":{"x":-10,"y":0},"out":{"x":10,"y":0}}, ...] where in and out are optional curve handles as offsets from the point, and closed true or false; contours: [[points], ...] adds further closed outlines, such as the hole in an "O", and evenOdd true makes every nested outline a hole whichever way it is drawn; the points are stretched to the layer's width and height, so draw them at any scale), text, icon (icon: a Lucide name such as "heart", "search" or "chevron-right"; drawn in its fill colour; iconStroke sets the stroke weight, 2 by default; use icons rather than drawing symbols with paths). Positions (x, y) are relative to the parent layer; sizes are width and height in pixels.

Before designing anything new, read guide with topic "principles", then the topic for what you are making (mobile, web, dashboard), "components" for reuse and tokens, and "review" before you finish.

Context: the design lives in the user's Obsidian vault next to their notes. Before designing, call get_context: it returns the notes behind the design or a frame (the brief, the copy, research and recorded decisions). Follow links in them with read_note. Use the words from the notes rather than placeholder text, and keep to the decisions. Text layers with textFrom are linked to their note both ways: changing their text changes the note. To keep new copy in a note, write it with create_note and point the text layers at it with textFrom. When the user settles a design choice, record it with add_decision. Open comments pinned to layers come with get_context: address them, then answer with reply_comment (resolve: true when done, but leave requests for an agent open so the user can check them).

Workflow: call get_tree to see the design (or get_selection to work on what the user selected), make changes with edit, then check the result with screenshot. Each edit call is one undo step for the user, and nothing changes if any operation in it fails.

edit operations (ids may be "$ref" to use something created earlier in the same call with ref):
- {"op":"create","type":"frame","ref":"card","parent":"<id or $ref, default the page>","props":{...}}
- {"op":"update","id":"...","props":{...}}
- {"op":"delete","id":"..."}
- {"op":"move","id":"...","parent":"...","index":0}
- {"op":"create_component","id":"<frame>"} and {"op":"create_instance","main":"<component>","parent":"...","x":0,"y":0,"ref":"..."}
- {"op":"detach_instance","id":"<instance>"} turns an instance into plain layers you can move, delete and restyle freely; {"op":"remove_component","id":"<component or set>"} turns a main component (or a set with its variants) back into a plain frame and detaches its instances, which keep their look
- {"op":"create_style","kind":"text"|"effect","from":"<layer>","name":"Heading / L","ref":"h"} saves the layer's text style or effects as a shared style; {"op":"apply_style","ids":["..."],"style":"<name, id or $ref>"} gives layers that style. Prefer shared text styles over setting the same font on many layers.
- {"op":"add_variable","type":"color"|"number","name":"accent","values":{"Light":"#7c5cff","Dark":"#a78bfa"},"ref":"accent"}
- {"op":"set_variable","id":"...","values":{"Dark":"#000000"}}
- {"op":"bind","id":"...","path":"fills.0.color","variable":"$accent"} (paths: fills.N.color, strokes.N.color, cornerRadius, layout.gap, layout.padding.top, ...)
- {"op":"set_mode","id":"<frame>","mode":"Dark"} (null to inherit)
- {"op":"select","ids":["..."]} to show the user what changed
- {"op":"add_page","name":"Onboarding","ref":"p"} adds a page and shows it; create layers on it with "parent":"$p". {"op":"show_page","id":"<page id>"} switches to a page. {"op":"update","id":"<page id>","props":{"name":"Checkout","fill":"#f4f4f6"}} renames a page or sets its background. get_tree lists the pages; it reads the current page unless given an id
- User flows and handoff annotations: add_piece, set_piece, connect and set_sheet. Read guide topic "flows" before using them; get_flow reads the flow on a page

To bring in a drawing or a design from another app, read guide with topic "converting"; import_svg turns SVG into editable layers. To start from an existing web page, call capture_website: it adds the page as frames of editable layers that you can then read and edit. Its repeated parts become components, and its repeated colours, font sizes, radii and spacing become variables in a "Captured styles" collection (see get_variables) that the layers are bound to.

To build the design in code, read guide topic "code", then call get_handoff on the frame: it returns the picture, notes, tokens, components and reference code in one go. get_code returns just the HTML or JSX with CSS.

props: name, x, y, width, height, rotation, opacity (0-1), visible, cornerRadius, cornerRadii ([top-left, top-right, bottom-right, bottom-left] or null), clipsContent, lockAspect (true keeps the proportions when a person resizes it),
ellipse arcs: arcStart (degrees from 3 o'clock, clockwise), arcSweep (360 is a whole ellipse), arcInner (0-1, the hole's size: rings and donut charts),
fill ("#rrggbb" shorthand) or fills, bottom paint first: solid {"type":"solid","color":"#rrggbb","opacity":1}; gradient {"type":"gradient","kind":"linear"|"radial"|"angular","angle":180,"stops":[{"offset":0,"color":"#7c5cff"},{"offset":1,"color":"#22d3ee","opacity":0.5}]} (angle in degrees: 0 runs upward, 90 to the right, 180 downward; angular starts its sweep there; to move or stretch one, add "handles":{"start":{"x":0.5,"y":0},"end":{"x":0.5,"y":1}} in fractions of the layer's box, which take the place of the angle: linear runs from start to end, radial spreads from its centre at start to its edge at end, angular sweeps around start beginning towards end; radial and angular also take "side", the edge at a right angle, for an ellipse); image {"type":"image","path":"vault/path.png","mode":"fill"|"fit"}; shader {"type":"shader","shader":"mesh","colors":["#..",...up to 4],"params":{"speed":0.5,"seed":0,...},"play":"loop"|"once"} (read guide topic "shaders"),
stroke ({"color":"#rrggbb","width":1}) or strokes; on frames and rects add "sides":["bottom"] to draw only some sides, or "widths":[top,right,bottom,left] for a weight each,
blendMode ("normal", "multiply", "screen", "overlay", "darken", "lighten", "color-dodge", "color-burn", "hard-light", "soft-light", "difference", "exclusion", "hue", "saturation", "color", "luminosity"),
isMask (true: the layer masks the layers above it in the same group or frame, which show only where it is opaque, gradients included; the mask itself isn't drawn. Put the mask and the layers it masks in one group, mask at the bottom),
booleanOp on groups ("union", "subtract", "intersect", "exclude", or null): the group's children combine into one shape painted with the group's own fills and strokes; subtract takes the others away from the bottom child. Create the group, its shapes inside, then set booleanOp and fills on the group,
effects, drawn in order ([{"type":"drop-shadow","color":"#000000","opacity":0.2,"x":0,"y":4,"blur":12,"spread":0,"showBehind":true,"visible":true}], where showBehind false keeps the shadow from showing through see-through fills; {"type":"inner-shadow"} takes the same keys and falls inside the shape; {"type":"layer-blur","radius":4}; {"type":"background-blur","radius":16} blurs what is behind the layer inside its shape, so give the layer a see-through fill; or a shader effect over the whole layer and its children {"type":"shader","shader":"<effect id: see guide topic shaders>","play":"loop"|"once","params":{...}}; read guide topic "shaders"),
text, textStyle ({"fontFamily":"Inter","fontSize":16,"fontWeight":400,"lineHeight":null,"letterSpacing":0,"align":"left"}; align also takes justify; optional: italic, valign middle|bottom, case upper|lower|title|small-caps, decoration underline|strikethrough, list bullet|number, paragraphSpacing, paragraphIndent, maxLines (0 = as many as fit), balance, trim, features {"tnum":1}, axes {"slnt":-10}; null removes one),
textResize ("width" grows, "height" wraps at the width, "fixed"),
layout on frames: {"direction":"vertical"|"horizontal","gap":8,"padding":16,"justify":"start"|"center"|"end"|"space-between"|"space-around","align":"start"|"center"|"end"} (null removes it; new auto-layout frames hug their content); a grid is {"direction":"grid","columns":3,"gap":16,"rowGap":16}: children fill rows of equal columns in order, justify and align place each child in its cell (start, center, end), and children with sizing fill take the whole cell (a grid of fixed height shares it between rows),
sizing: {"h":"fixed"|"hug"|"fill","v":...} (fill takes the space left in an auto-layout parent), absolute (ignore parent auto layout),
link: a note in the vault as link text ("Folder/Note", "Note#Heading"), or a list when there are several (["Brief","Research#Findings"]; it replaces the ones there), or null to remove them,
textFrom (text layers): the words come from a note and follow it when it changes: link text such as "Copy#Hero" (the section under that heading) or "Copy#^tagline" (a block), or {"link":"Copy","property":"tagline"} for a property; null to stop. Use it when the copy is written in a note,
interactions (prototypes): what the layer does when the design plays, a list such as [{"trigger":"click","action":"navigate","target":"<frame id, $ref or top-level frame name>","transition":{"type":"smart","easing":"gentle","duration":400}}]; null to remove. "interaction" with one object sets the one for its trigger and keeps the others. Triggers: click, hover, press, enter, leave, delay (with "delay" ms), key (with "key", e.g. "ArrowRight"). Actions: navigate, back, overlay, swap, close, scroll (target: a layer to scroll to), open (target: a note or https address). Transitions: instant, dissolve, smart, move-in, move-out, push, slide-in, slide-out, with direction left|right|up|down. Overlays take "overlay":{"position":"center|top|bottom|left|right|top-left|...","background":"#00000040","closeOnOutside":true}. Frames take protoScroll (none, vertical, horizontal, both); their children take scrollFixed: true to stay put while it scrolls. Pages take flows [{"frame":"Home","name":"Checkout"}] and protoBackground. Read the "prototypes" guide topic before building one.
constraints for children of normal frames: {"h":"left"|"right"|"left-right"|"center"|"scale","v":"top"|"bottom"|"top-bottom"|"center"|"scale"}.

Notes can show a design's first page, another page or one frame with an embed: ![[Designs/App.design#Sign in]] is the frame Sign in, ![[Designs/App.design#Onboarding/]] the page Onboarding, and ![[Designs/App.design#Onboarding/Sign in]] the frame on that page, and the picture updates as the design changes.

Tips: build screens as frames with auto layout so spacing stays consistent (edit's hints name frames left laid out by hand: act on them); give layers clear names; colours are #rrggbb.`;

/** What the tools need from the plugin. */
export interface ToolHost {
	app: App;
	createDesign(path?: string): Promise<TFile>;
	/** The folder of decision templates. */
	decisionFolder(): string;
	/** Where captured images go; null for where Obsidian puts attachments. */
	captureFolder(): string | null;
}

/** Layers as a PNG, base64, no larger than 1600 px on a side. */
async function pngOf(view: DesignView, ids: string[], wanted: number): Promise<{ data: string; width: number; height: number; scale: number }> {
	const ed = view.editor;
	const b = exportBounds(ed.doc, ids);
	const scale = Math.min(wanted, 1600 / Math.max(1, b.width, b.height));
	const png = await exportPng(ed.doc, ids, view.measurer, scale, view.images, "image/png", view.shaders);
	const bytes = new Uint8Array(png);
	let bin = "";
	for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return { data: btoa(bin), width: b.width, height: b.height, scale };
}

function text(value: unknown): ToolResult {
	return { content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 1) }] };
}

function str(args: Record<string, unknown>, key: string): string | undefined {
	const v = args[key];
	return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function designViews(app: App): DesignView[] {
	return app.workspace.getLeavesOfType(VIEW_TYPE_DESIGN).map((l) => l.view).filter((v): v is DesignView => v instanceof DesignView);
}

/** The design to work on: the named file (opened in a background tab if needed), else the active or last used design. */
export async function designViewFor(app: App, file: string | undefined): Promise<DesignView> {
	if (file) {
		let path = normalizePath(file);
		if (!path.endsWith(`.${DESIGN_EXTENSION}`)) path += `.${DESIGN_EXTENSION}`;
		const open = designViews(app).find((v) => v.file?.path === path);
		if (open) return waitLoaded(open);
		// Tabs Obsidian has not loaded yet still know their file.
		const deferred = app.workspace.getLeavesOfType(VIEW_TYPE_DESIGN).find((l) => (l.getViewState().state as { file?: unknown } | undefined)?.file === path);
		if (deferred) return waitLoaded(await loadedView(deferred));
		const f = app.vault.getAbstractFileByPath(path);
		if (!(f instanceof TFile)) throw new Error(`No design at ${path}. Use list_designs to see the designs in the vault.`);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(f, { active: false });
		return waitLoaded(await loadedView(leaf));
	}
	const active = app.workspace.getActiveViewOfType(DesignView);
	if (active) return waitLoaded(active);
	const leaves = app.workspace.getLeavesOfType(VIEW_TYPE_DESIGN);
	const recent = app.workspace.getMostRecentLeaf();
	const leaf = leaves.find((l) => l === recent) ?? leaves[0];
	if (!leaf) throw new Error("No design is open. Pass file (see list_designs) or call create_design.");
	return waitLoaded(await loadedView(leaf));
}

async function loadedView(leaf: WorkspaceLeaf): Promise<DesignView> {
	// Background tabs may not have built their view yet (newer Obsidian versions defer them).
	const deferred = "loadIfDeferred";
	const load = (leaf as unknown as Record<string, (() => Promise<void>) | undefined>)[deferred];
	if (load) await load.call(leaf);
	if (!(leaf.view instanceof DesignView)) throw new Error("That tab is not a design.");
	return leaf.view;
}

async function waitLoaded(view: DesignView): Promise<DesignView> {
	for (let i = 0; i < 50 && !view.isLoaded; i++) await new Promise((r) => window.setTimeout(r, 50));
	if (!view.isLoaded) throw new Error("The design did not finish loading.");
	return view;
}

const FILE = { type: "string", description: "Vault path of the .design file. Omit to use the design open in Obsidian." };

/** Shows the agent's step on the canvas; never lets the display get in the way of the tool. */
function act(ctx: CallContext, view: DesignView, a: Parameters<DesignView["agentActivity"]>[0]): void {
	try {
		view.agentActivity(a, ctx.agent);
	} catch {
		// The companion is only a display.
	}
}

/** Refuses a whole-design action to an agent kept to a frame. */
function onlyUnlimited(ctx: CallContext, what: string, anyAgent = false): void {
	if (ctx.agent && (anyAgent || ctx.agent.frames.length)) throw new Error(`You're working on ${ctx.agent.frames.length === 1 ? "one frame" : "some frames"} while other agents work on the rest, so you can't ${what}. Build inside your frame with the edit tool.`);
}

/** The design an agent kept to a frame works on; others name one or use the open design. */
function fileFor(ctx: CallContext, file: string | undefined): string | undefined {
	if (ctx.agent && file && file !== ctx.agent.file) throw new Error(`You're working on ${ctx.agent.file}, not ${file}.`);
	return ctx.agent?.file ?? file;
}

const quote = (name: string) => `“${name.length > 40 ? `${name.slice(0, 39)}…` : name}”`;

/** What an edit call does, in a few words, and which layers it touches. */
export function describeEdit(view: DesignView, ops: AgentOp[], created: Record<string, string>): { doing: string; target: string; ids: string[] } {
	const ed = view.editor;
	const count = (kind: string) => ops.filter((o) => o.op === kind).length;
	const made = Object.values(created).filter((id) => ed.doc.get(id) && ed.doc.must(id).type !== "page");
	const touched = ops.flatMap((o) => ("id" in o && typeof o.id === "string" && !o.id.startsWith("$") ? [o.id] : [])).filter((id) => ed.doc.get(id));
	const ids = made.length ? made : touched;
	const name = (id: string | undefined) => (id && ed.doc.get(id) ? quote(ed.doc.must(id).name) : "");
	const topMade = made.filter((id) => !made.includes(ed.doc.must(id).parent ?? ""));
	if (count("add_page")) return { doing: "Adding page", target: name(Object.values(created).find((id) => ed.doc.get(id)?.type === "page")), ids };
	if (count("remove_component")) return { doing: "Turning back into a frame", target: name(touched[0]), ids };
	if (count("detach_instance")) return { doing: "Detaching", target: touched.length === 1 ? name(touched[0]) : `${count("detach_instance")} instances`, ids };
	if (count("create_component")) return { doing: "Making a component of", target: name(touched[0]), ids };
	if (count("create") || count("create_instance")) {
		const n = count("create") + count("create_instance");
		if (topMade.length === 1) return { doing: n > 1 ? "Building" : "Adding", target: name(topMade[0]), ids: topMade };
		const parent = ed.doc.get(topMade[0])?.parent ?? undefined;
		return { doing: `Adding ${topMade.length || n} layers to`, target: parent && ed.doc.get(parent)?.type !== "page" ? name(parent) : "the page", ids: topMade.length ? topMade : ids };
	}
	if (count("add_variable") || count("set_variable")) return { doing: "Setting up", target: `${count("add_variable") + count("set_variable")} tokens`, ids };
	if (count("bind")) return { doing: "Applying tokens to", target: touched.length === 1 ? name(touched[0]) : `${new Set(touched).size} layers`, ids };
	if (count("delete")) return { doing: "Removing", target: `${count("delete")} ${count("delete") === 1 ? "layer" : "layers"}`, ids: [] };
	if (count("move")) return { doing: "Moving", target: touched.length === 1 ? name(touched[0]) : `${touched.length} layers`, ids };
	if (count("update")) return { doing: "Changing", target: new Set(touched).size === 1 ? name(touched[0]) : `${new Set(touched).size} layers`, ids };
	if (count("select")) return { doing: "Showing you", target: "the result", ids: ed.selection };
	return { doing: "Editing", target: view.file?.basename ?? "the design", ids };
}

export function createTools(host: ToolHost): ToolDef[] {
	return [
		{
			name: "guide",
			title: "How to edit and design",
			description: `Without a topic: the design model, the edit operations and their properties; read it before your first edit. With a topic: how to design well. Topics:\n${topicList()}`,
			inputSchema: {
				type: "object",
				properties: { topic: { type: "string", enum: Object.keys(GUIDE_TOPICS), description: "Omit for how to edit." } },
			},
			annotations: { readOnlyHint: true },
			run: async (args) => {
				const topic = str(args, "topic");
				if (!topic) return text(`${AGENT_GUIDE}\n\nDesign guides (guide with topic):\n${topicList()}`);
				const t = GUIDE_TOPICS[topic];
				if (!t) throw new Error(`No guide "${topic}". Topics:\n${topicList()}`);
				return text(`# ${t.title}\n\n${topicText(topic)}`);
			},
		},
		{
			name: "list_designs",
			title: "List designs",
			description: "Lists the .design files in the vault and which are open.",
			inputSchema: { type: "object", properties: {} },
			annotations: { readOnlyHint: true },
			run: async () => {
				const open = new Set(designViews(host.app).map((v) => v.file?.path));
				const active = host.app.workspace.getActiveViewOfType(DesignView)?.file?.path;
				const files = host.app.vault.getFiles().filter((f) => f.extension === DESIGN_EXTENSION);
				return text(files.map((f) => ({ path: f.path, open: open.has(f.path), active: f.path === active || undefined })));
			},
		},
		{
			name: "create_design",
			title: "Create a design",
			description: "Creates an empty design file and opens it. Returns its path.",
			inputSchema: { type: "object", properties: { path: { type: "string", description: "Vault path for the new file, such as Designs/Onboarding.design. Omit for an untitled design." } } },
			run: async (args, ctx) => {
				if (ctx.agent) throw new Error(`You're working on ${ctx.agent.file}: design there rather than in a new file.`);
				const f = await host.createDesign(str(args, "path"));
				return text({ path: f.path });
			},
		},
		{
			name: "get_context",
			title: "Read the notes behind a design",
			description: "Returns the notes behind the design, or behind one layer: notes its layers link to or take their text from, notes that embed or link it, and decision notes about it, each with its text. Read it before designing: it is the brief.",
			inputSchema: { type: "object", properties: { file: FILE, id: { type: "string", description: "A layer, usually a top-level frame, to keep to the notes about it. Omit for the whole design." } } },
			annotations: { readOnlyHint: true },
			run: async (args, ctx) => {
				const view = await designViewFor(host.app, fileFor(ctx, str(args, "file")));
				const id = str(args, "id") ?? (ctx.agent?.frames.length === 1 ? ctx.agent.frames[0] : null);
				if (id && !view.editor.doc.get(id)) throw new Error(`No layer ${id}`);
				if (!view.file) throw new Error("The design has no file.");
				act(ctx, view, { doing: "Reading the notes behind", target: id ? quote(view.editor.doc.must(id).name) : quote(view.file.basename), ids: id ? [id] : [], mood: "reading" });
				return text(await contextForAgent(host.app, view.file, view.editor.doc, id));
			},
		},
		{
			name: "read_note",
			title: "Read a note",
			description: "Returns a note from the vault as markdown, or one part of it. Takes link text as written in a note: \"Folder/Note\", \"Note#Heading\" or \"Note#^block\". Read-only.",
			inputSchema: { type: "object", properties: { link: { type: "string", description: "The note, as link text or a vault path." } }, required: ["link"] },
			annotations: { readOnlyHint: true },
			run: async (args, ctx) => {
				const link = str(args, "link");
				if (!link) throw new Error("link is required");
				const clean = link.replace(/^!?\[\[|\]\]$/g, "").split("|")[0];
				const hash = clean.indexOf("#");
				const path = hash < 0 ? clean : clean.slice(0, hash);
				const subpath = hash < 0 ? "" : clean.slice(hash + 1);
				const from = ctx.agent?.file ?? host.app.workspace.getActiveFile()?.path ?? "";
				const file = host.app.metadataCache.getFirstLinkpathDest(path, from) ?? host.app.vault.getFileByPath(normalizePath(path.endsWith(".md") ? path : `${path}.md`));
				if (!file || file.extension !== "md") throw new Error(`No note "${path}" in the vault.`);
				if (file.path.startsWith(`${host.app.vault.configDir}/`)) throw new Error("That file is Obsidian's own settings, not a note.");
				const body = await readNotePart(host.app, file.path, subpath);
				if (body === null) throw new Error(`"${subpath}" isn't in ${file.path}.`);
				const view = designViews(host.app).find((v) => v.file?.path === (ctx.agent?.file ?? host.app.workspace.getActiveViewOfType(DesignView)?.file?.path));
				if (view) act(ctx, view, { doing: "Reading", target: quote(file.basename), ids: [], mood: "reading" });
				return text(`# ${file.path}${subpath ? `#${subpath}` : ""}\n\n${clip(body, 40000)}`);
			},
		},
		{
			name: "create_note",
			title: "Create a note",
			description: "Creates a new markdown note in the vault, for example the copy for a design (then point text layers at it with textFrom) or notes about a design. Never changes a note that exists. Returns its path.",
			inputSchema: {
				type: "object",
				properties: {
					path: { type: "string", description: "Vault path for the note, such as Projects/Checkout copy.md. Folders are made as needed." },
					content: { type: "string", description: "The note's markdown, frontmatter included if any." },
				},
				required: ["path", "content"],
			},
			run: async (args, ctx) => {
				const raw = str(args, "path");
				if (!raw) throw new Error("path is required");
				const path = normalizePath(raw.endsWith(".md") ? raw : `${raw}.md`);
				if (path.split("/").some((part) => part === ".." || part.startsWith("."))) throw new Error("Notes go in ordinary vault folders, not hidden ones.");
				if (host.app.vault.getAbstractFileByPath(path)) throw new Error(`${path} already exists. Choose another name: this tool never changes a note that exists.`);
				const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
				for (let at = "", parts = dir ? dir.split("/") : [], k = 0; k < parts.length; k++) {
					at = at ? `${at}/${parts[k]}` : parts[k];
					if (!host.app.vault.getAbstractFileByPath(at)) await host.app.vault.createFolder(at);
				}
				const file = await host.app.vault.create(path, typeof args.content === "string" ? args.content : "");
				const view = designViews(host.app).find((v) => v.file?.path === (ctx.agent?.file ?? host.app.workspace.getActiveViewOfType(DesignView)?.file?.path));
				if (view) act(ctx, view, { doing: "Writing", target: quote(file.basename), ids: [] });
				return text({ path: file.path, link: file.path.replace(/\.md$/, "") });
			},
		},
		{
			name: "add_decision",
			title: "Record a decision",
			description: "Records a design decision as a note beside the design, linked to it or to one top-level frame, from the user's decision template. The frame then shows a decision mark, and the decision is part of get_context. Use it for choices the user made or agreed to, not for every edit.",
			inputSchema: {
				type: "object",
				properties: {
					file: FILE,
					id: { type: "string", description: "A layer in the frame the decision is about; omit for the whole design." },
					decided: { type: "string", description: "What was decided, in a sentence or two." },
					why: { type: "string", description: "Why." },
					considered: { type: "array", items: { type: "string" }, description: "Other options that were weighed." },
					template: { type: "string", description: "A decision template by name, when the user has several. Omit for their first one." },
				},
				required: ["decided"],
			},
			run: async (args, ctx) => {
				const view = await designViewFor(host.app, fileFor(ctx, str(args, "file")));
				if (!view.file) throw new Error("The design has no file.");
				const decided = str(args, "decided");
				if (!decided) throw new Error("decided is required");
				const ed = view.editor;
				const id = str(args, "id");
				if (id && !ed.doc.get(id)) throw new Error(`No layer ${id}`);
				const frame = id ? topFrameOf(ed.doc, id) : null;
				if (ctx.agent?.frames.length && (!frame || !ctx.agent.frames.includes(frame))) throw new Error("Record decisions about your own frame: pass a layer in it as id.");
				const templates = decisionTemplates(host.app, host.decisionFolder());
				const want = str(args, "template");
				const template = want ? templates.find((t) => t.basename.toLowerCase() === want.toLowerCase()) : templates[0];
				if (want && !template) throw new Error(`No decision template "${want}". Templates: ${templates.map((t) => t.basename).join(", ") || "none (the built-in one is used)"}`);
				const considered = Array.isArray(args.considered) ? (args.considered as unknown[]).map(String) : undefined;
				const file = await makeDecision(host.app, view.file, frame ? ed.doc.must(frame).name : null, template ?? null, { decided, why: str(args, "why"), considered }, frame ? targetName(ed.doc, frame) : null);
				act(ctx, view, { doing: "Noting the decision for", target: frame ? quote(ed.doc.must(frame).name) : quote(view.file.basename), ids: frame ? [frame] : [] });
				return text({ path: file.path, about: frame ? ed.doc.must(frame).name : "the whole design" });
			},
		},
		{
			name: "add_comment",
			title: "Pin a comment",
			description: "Pins a comment to a layer, saved as a note in a Comments folder beside the design. It shows as a numbered pin on the canvas and in the Notes tab. Use it to ask the user something about a spot in the design or flag something to review, not to report every change.",
			inputSchema: {
				type: "object",
				properties: {
					file: FILE,
					id: { type: "string", description: "The layer to pin the comment to." },
					text: { type: "string", description: "The comment." },
					x: { type: "number", description: "Where on the layer, from 0 (left) to 1 (right). Default 0.5." },
					y: { type: "number", description: "From 0 (top) to 1 (bottom). Default 0.5." },
					priority: { type: "string", enum: ["high", "medium", "low"], description: "How much it asks for. Omit when it doesn't matter." },
				},
				required: ["id", "text"],
			},
			run: async (args, ctx) => {
				const view = await designViewFor(host.app, fileFor(ctx, str(args, "file")));
				if (!view.file) throw new Error("The design has no file.");
				const id = str(args, "id");
				const body = str(args, "text");
				const ed = view.editor;
				if (!id || !ed.doc.get(id)) throw new Error(`No layer ${id}`);
				if (!body) throw new Error("text is required");
				const frac = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5);
				const pri = str(args, "priority");
				const priority = pri === "high" || pri === "medium" || pri === "low" ? pri : null;
				const file = await makeComment(host.app, view.file, ed.doc, id, { x: frac(args.x), y: frac(args.y) }, body, { author: ctx.agent?.name ?? "Agent", agent: true, priority });
				act(ctx, view, { doing: "Commenting on", target: quote(ed.doc.must(id).name), ids: [id] });
				return text({ path: file.path });
			},
		},
		{
			name: "reply_comment",
			title: "Reply to a comment",
			description: "Adds a reply to a comment note (its path from get_context), and can resolve it. Reply when you have addressed a comment, saying what you changed. The person reads it beside the design, so put the answer first and keep it short.",
			inputSchema: {
				type: "object",
				properties: {
					path: { type: "string", description: "The comment note's path." },
					text: { type: "string", description: "The reply, in Markdown. Put headings and list items on lines of their own." },
					resolve: { type: "boolean", description: "Also mark the comment resolved." },
				},
				required: ["path", "text"],
			},
			run: async (args, ctx) => {
				const file = host.app.vault.getAbstractFileByPath(normalizePath(str(args, "path") ?? ""));
				if (!(file instanceof TFile)) throw new Error(`No note ${str(args, "path")}`);
				if (String(host.app.metadataCache.getFileCache(file)?.frontmatter?.type ?? "") !== "comment") throw new Error("That note isn't a comment.");
				const body = str(args, "text");
				if (!body) throw new Error("text is required");
				await replyToComment(host.app, file, body, `${ctx.agent?.name ?? "Agent"} (agent)`);
				if (args.resolve === true) await setResolved(host.app, file, true);
				// Done with it: the character shows it's pleased, by the layer.
				const layer: unknown = host.app.metadataCache.getFileCache(file)?.frontmatter?.layer;
				const view = typeof layer === "string" ? designViews(host.app).find((v) => v.isLoaded && v.editor.doc.get(layer)) : undefined;
				if (view && typeof layer === "string") act(ctx, view, { doing: "Done with", target: quote(view.editor.doc.must(layer).name), ids: [layer], expression: "love" });
				const thread = await readComment(host.app, file);
				return text({ path: file.path, replies: thread.replies.length, resolved: args.resolve === true });
			},
		},
		{
			name: "get_tree",
			title: "Read the layer tree",
			description: "Returns layers as a tree with ids, types, names, positions, sizes, fills, text and layout. Start from the page, or from one layer by id.",
			inputSchema: {
				type: "object",
				properties: { file: FILE, id: { type: "string", description: "Layer id to start from. Omit for the whole page." }, depth: { type: "number", description: "How many levels of children to include (default 3)." } },
			},
			annotations: { readOnlyHint: true },
			run: async (args, ctx) => {
				const view = await designViewFor(host.app, fileFor(ctx, str(args, "file")));
				const ed = view.editor;
				const id = str(args, "id") ?? ed.pageId;
				if (!ed.doc.get(id)) throw new Error(`No layer ${id}`);
				const depth = typeof args.depth === "number" ? Math.max(0, Math.min(20, args.depth)) : 3;
				const pages = ed.pages.map((p) => ({ id: p.id, name: p.name, ...(p.id === ed.pageId ? { current: true } : {}) }));
				act(ctx, view, { doing: "Reading", target: id === ed.pageId ? `the layers of ${quote(ed.page.name)}` : quote(ed.doc.must(id).name), ids: id === ed.pageId ? [] : [id], mood: "reading" });
				return text({ file: view.file?.path, pages, tree: summarize(ed, id, depth) });
			},
		},
		{
			name: "get_flow",
			title: "Read the user flow",
			description: "Returns the page's user flow as steps in order, each with where it leads and the label on the way there, and for each screen its handoff sheet, notes and open questions.",
			inputSchema: { type: "object", properties: { file: FILE } },
			annotations: { readOnlyHint: true },
			run: async (args, ctx) => {
				const view = await designViewFor(host.app, fileFor(ctx, str(args, "file")));
				const ed = view.editor;
				act(ctx, view, { doing: "Reading", target: "the flow", mood: "reading" });
				const screens = flowFrames(ed.doc, ed.pageId);
				return text({ file: view.file?.path, page: ed.page.name, steps: readFlow(ed.doc, ed.pageId), screens: screens.map((id) => screenFacts(ed.doc, ed.pageId, id)) });
			},
		},
		{
			name: "get_selection",
			title: "Read the selection",
			description: "Returns the layers the user has selected in the design, with their children.",
			inputSchema: { type: "object", properties: { file: FILE, depth: { type: "number", description: "Levels of children to include (default 2)." } } },
			annotations: { readOnlyHint: true },
			run: async (args, ctx) => {
				const view = await designViewFor(host.app, fileFor(ctx, str(args, "file")));
				const depth = typeof args.depth === "number" ? Math.max(0, Math.min(20, args.depth)) : 2;
				const sel = view.editor.selection;
				act(ctx, view, { doing: "Looking at", target: sel.length === 1 ? quote(view.editor.doc.must(sel[0]).name) : sel.length ? `your ${sel.length} selected layers` : "the selection", ids: sel, mood: "reading" });
				return text({ file: view.file?.path, selection: view.editor.selection.map((id) => summarize(view.editor, id, depth)) });
			},
		},
		{
			name: "get_nodes",
			title: "Read layers in full",
			description: "Returns every stored property of the given layers.",
			inputSchema: { type: "object", properties: { file: FILE, ids: { type: "array", items: { type: "string" } } }, required: ["ids"] },
			annotations: { readOnlyHint: true },
			run: async (args, ctx) => {
				const view = await designViewFor(host.app, fileFor(ctx, str(args, "file")));
				const ids = Array.isArray(args.ids) ? (args.ids as unknown[]).map(String) : [];
				const found = ids.filter((id) => view.editor.doc.get(id));
				act(ctx, view, { doing: "Looking closely at", target: found.length === 1 ? quote(view.editor.doc.must(found[0]).name) : `${found.length} layers`, ids: found, mood: "reading" });
				return text(ids.map((id) => view.editor.doc.get(id) ?? { id, error: "not found" }));
			},
		},
		{
			name: "get_variables",
			title: "Read variables",
			description: "Returns the design's variables (colours and numbers) with a value for each mode, such as Light and Dark.",
			inputSchema: { type: "object", properties: { file: FILE } },
			annotations: { readOnlyHint: true },
			run: async (args, ctx) => {
				const view = await designViewFor(host.app, fileFor(ctx, str(args, "file")));
				act(ctx, view, { doing: "Reading", target: "the tokens", mood: "reading" });
				return text(describeVariables(view.editor));
			},
		},
		{
			name: "edit",
			title: "Edit the design",
			description:
				"Applies a list of operations as one undo step: create, update, delete, move, create_component, create_instance, detach_instance, remove_component, create_style, apply_style, add_variable, set_variable, bind, set_mode, select, add_piece, set_piece, connect, set_sheet. Nothing changes if any operation fails. Read the guide tool for properties. Returns the ids of created layers by ref, and hints when a frame it touched has layers placed by hand that auto layout should hold.",
			inputSchema: {
				type: "object",
				properties: {
					file: FILE,
					operations: { type: "array", items: { type: "object", properties: { op: { type: "string" } }, required: ["op"] }, description: "Operations, applied in order." },
				},
				required: ["operations"],
			},
			annotations: { destructiveHint: true },
			run: async (args, ctx) => {
				const view = await designViewFor(host.app, fileFor(ctx, str(args, "file")));
				if (!Array.isArray(args.operations) || !args.operations.length) throw new Error("operations must be a non-empty list");
				const ops = args.operations as AgentOp[];
				if (ctx.agent?.frames.length) {
					const refusal = scopeRefusal(view.editor.doc, ops, ctx.agent.frames);
					if (refusal) {
						act(ctx, view, { doing: "Not mine:", target: "that's outside my frame", expression: "cross" });
						throw new Error(refusal);
					}
				}
				let result: ReturnType<typeof applyAgentOps>;
				try {
					result = applyAgentOps(view.editor, ops);
				} catch (err) {
					act(ctx, view, { doing: "That didn't work:", target: err instanceof Error ? err.message.slice(0, 80) : "an edit failed", expression: "cross" });
					throw err;
				}
				const d = describeEdit(view, ops, result.created);
				act(ctx, view, { ...d, mood: ops.length > 3 ? "typing" : "clicking", expression: ops.length >= 12 ? "wow" : undefined });
				// Frames this edit left laid out by hand, with the auto layout that would hold them.
				const touched = [...Object.values(result.created), ...ops.map((o) => ("id" in o && typeof o.id === "string" && !o.id.startsWith("$") ? o.id : "")).filter(Boolean)];
				const hints = layoutHints(view.editor.doc, touched);
				return text({ file: view.file?.path, ...result, ...(hints.length ? { hints } : {}) });
			},
		},
		{
			name: "capture_website",
			title: "Capture a web page",
			description:
				"Loads a web page, a local server or an HTML file in a private session and adds it to a design as editable layers: one frame per width, with text, images and icons, auto layout where the page uses flex rows and columns, and repeated parts as components. Use it to start from an existing page.",
			inputSchema: {
				type: "object",
				properties: {
					url: { type: "string", description: "What to capture: a web address (http or https), a local server (localhost:3000, a network address, or :3000), or an HTML file (a file:// link, a full path, or a path in the vault)." },
					file: FILE,
					widths: { type: "array", items: { type: "number" }, description: `Viewport widths in pixels (default [1440]). Presets: ${VIEWPORTS.map((v) => `${v.label.toLowerCase()} ${v.width}`).join(", ")}.` },
				},
				required: ["url"],
			},
			run: async (args, ctx) => {
				onlyUnlimited(ctx, "capture web pages into the design");
				const url = captureAddress(host.app, str(args, "url") ?? "");
				const widths = (Array.isArray(args.widths) && args.widths.length ? (args.widths as unknown[]).map(Number) : [1440]).filter((w) => w >= 240 && w <= 3840).slice(0, 4);
				if (!widths.length) throw new Error("widths must be between 240 and 3840");
				const pages = await captureOffscreen(url, widths.sort((a, b) => b - a));
				const view = await designViewFor(host.app, str(args, "file"));
				act(ctx, view, { doing: "Bringing in", target: new URL(url).hostname, mood: "typing" });
				const frames = await addCapturesToDesign(host.app, view, pages, host.captureFolder());
				act(ctx, view, { doing: "Captured", target: new URL(url).hostname, ids: view.editor.page.children.slice(-frames.length), expression: "love" });
				return text({ file: view.file?.path, frames, truncated: pages.some((p) => p.truncated) || undefined });
			},
		},
		{
			name: "import_svg",
			title: "Import an SVG as layers",
			description:
				"Adds an SVG drawing to a design as editable layers: a frame with its groups, rectangles, ellipses, paths and text. Give the markup, or the vault path of an .svg file. Use it to bring in icons, logos, illustrations, or whole screens exported as SVG from another app.",
			inputSchema: {
				type: "object",
				properties: {
					file: FILE,
					svg: { type: "string", description: "The SVG markup." },
					path: { type: "string", description: "Vault path of an .svg file, instead of svg." },
					name: { type: "string", description: "Name for the frame (default: the file name, or SVG)." },
					x: { type: "number", description: "Where its centre goes on the page; default the middle of the view." },
					y: { type: "number" },
				},
			},
			run: async (args, ctx) => {
				onlyUnlimited(ctx, "import SVG drawings as new frames");
				const view = await designViewFor(host.app, fileFor(ctx, str(args, "file")));
				let source = str(args, "svg") ?? "";
				let name = str(args, "name") ?? "SVG";
				const path = str(args, "path");
				if (!source && path) {
					const f = host.app.vault.getAbstractFileByPath(path);
					if (!(f instanceof TFile)) throw new Error(`No file ${path}`);
					source = await host.app.vault.read(f);
					if (!str(args, "name")) name = f.basename;
				}
				if (!source) throw new Error("Give svg (markup) or path (an .svg file in the vault)");
				act(ctx, view, { doing: "Bringing in", target: quote(name), mood: "typing" });
				const at = typeof args.x === "number" && typeof args.y === "number" ? { x: args.x, y: args.y } : undefined;
				const before = new Set(view.editor.doc.nodes.keys());
				const report = await view.importSvg(source, name, at);
				const root = view.editor.selection[0];
				if (!root || before.has(root)) throw new Error("Nothing was imported: the SVG has no drawable shapes, or could not be read.");
				act(ctx, view, { doing: "Imported", target: quote(name), ids: [root], expression: "love" });
				return text({ file: view.file?.path, frame: root, layers: view.editor.doc.nodes.size - before.size, ...(report ? { images: report.images, outlinedText: report.outlinedText, linesRestored: report.lines, summary: describeImport(name, report) } : {}) });
			},
		},
		{
			name: "check_shader",
			title: "Check a shader program",
			description:
				'Compiles a shader fill or effect program (the body of a WebGL 1 fragment shader, as in a .glsl file) and reports errors with the program\'s own line numbers, plus the settings it declares. Give a vault path or the source. Read guide topic "shaders" first.',
			inputSchema: {
				type: "object",
				properties: {
					path: { type: "string", description: "Vault path of a .glsl file." },
					source: { type: "string", description: "The program itself, instead of a path." },
				},
			},
			annotations: { readOnlyHint: true },
			run: async (args) => {
				const path = str(args, "path");
				let source = str(args, "source");
				if (!source && path) {
					const file = host.app.vault.getAbstractFileByPath(path);
					if (!(file instanceof TFile)) throw new Error(`No file ${path}`);
					source = await host.app.vault.read(file);
				}
				if (!source) throw new Error("Give path or source");
				const error = shaderRunner.check(source);
				const settings = shaderParams(source).map((p) => ({ param: p.name, label: p.label, min: p.min, max: p.max, default: p.value }));
				if (error === null && !/void\s+main\s*\(/.test(source)) return text({ ok: false, error: "No void main(): write one that sets gl_FragColor." });
				return text(error ? { ok: false, error, settings } : { ok: true, settings, note: isEffectProgram(source) ? "Compiles. It reads the layer or its backdrop, so use it as an effect: effects [{type:'shader', shader:'<vault path>', params:{...}}]." : "Compiles. Use it as a fill: {type:'shader', shader:'<vault path>', colors:[...], params:{...}}." });
			},
		},
		{
			name: "get_code",
			title: "Get code for a layer",
			description:
				"Returns HTML (or a JSX component) and CSS for a layer and its children: auto layout becomes flexbox, bound variables become CSS custom properties with a block per mode, and images are linked by vault path. Use it to build the design in a codebase.",
			inputSchema: {
				type: "object",
				properties: { file: FILE, id: { type: "string", description: "The layer, usually a top-level frame." }, format: { type: "string", enum: ["html", "jsx"], description: "Default html." } },
				required: ["id"],
			},
			annotations: { readOnlyHint: true },
			run: async (args, ctx) => {
				const view = await designViewFor(host.app, fileFor(ctx, str(args, "file")));
				const id = str(args, "id") ?? "";
				if (!view.editor.doc.get(id)) throw new Error(`No layer ${id}`);
				act(ctx, view, { doing: "Writing code for", target: quote(view.editor.doc.must(id).name), ids: [id], mood: "typing" });
				const code = toCode(view.editor.doc, id, { format: args.format === "jsx" ? "jsx" : "html" });
				return text(`${code.markup}\n/* CSS */\n${code.css}${code.assets.length ? `\n/* Images (vault paths): ${code.assets.join(", ")} */` : ""}`);
			},
		},
		{
			name: "get_handoff",
			title: "Hand a frame over to build in code",
			description:
				"Everything to build a frame in a codebase, in one call: a picture of it, the notes behind it (brief, copy, decisions, open comments), its tokens, the components it uses with their props, its images with their paths on disk, and generated JSX or HTML with CSS as a reference. Read guide topic \"code\" first.",
			inputSchema: {
				type: "object",
				properties: { file: FILE, id: { type: "string", description: "The frame, usually a top-level frame." }, format: { type: "string", enum: ["jsx", "html"], description: "The reference code's format. Default jsx." } },
				required: ["id"],
			},
			annotations: { readOnlyHint: true },
			run: async (args, ctx) => {
				const view = await designViewFor(host.app, fileFor(ctx, str(args, "file")));
				const ed = view.editor;
				const id = str(args, "id") ?? "";
				const n = ed.doc.get(id);
				if (!n) throw new Error(`No layer ${id}`);
				if (!view.file) throw new Error("The design has no file.");
				act(ctx, view, { doing: "Handing over", target: quote(n.name), ids: [id], mood: "reading" });
				const format = args.format === "html" ? "html" : "jsx";
				const code = toCode(ed.doc, id, { format });
				const adapter = host.app.vault.adapter;
				const onDisk = (p: string) => (adapter instanceof FileSystemAdapter ? adapter.getFullPath(p) : null);
				const page = ed.doc.pageOf(id)?.id;
				const about = page && n.parent === page ? annotationText(screenFacts(ed.doc, page, id)) : "";
				const notes = [about, await contextForAgent(host.app, view.file, ed.doc, id)].filter(Boolean).join("\n\n");
				const shot = await pngOf(view, [id], 2);
				return {
					content: [
						{ type: "image", data: shot.data, mimeType: "image/png" },
						{ type: "text", text: handoffText({ design: view.file.path, node: n, code, format, notes, imagePath: onDisk, shotScale: shot.scale }) },
					],
				};
			},
		},
		{
			name: "screenshot",
			title: "Screenshot",
			description: "Renders layers (or everything on the page) to a PNG so you can check how the design looks.",
			inputSchema: {
				type: "object",
				properties: {
					file: FILE,
					ids: { type: "array", items: { type: "string" }, description: "Layers to render. Omit for the whole page." },
					scale: { type: "number", description: "Pixels per unit (default 1). Large images are scaled down to 1600 px." },
				},
			},
			annotations: { readOnlyHint: true },
			run: async (args, ctx) => {
				const view = await designViewFor(host.app, fileFor(ctx, str(args, "file")));
				const ed = view.editor;
				const ids = Array.isArray(args.ids) && args.ids.length ? (args.ids as unknown[]).map(String) : ed.page.children.filter((id) => ed.doc.must(id).visible);
				for (const id of ids) if (!ed.doc.get(id)) throw new Error(`No layer ${id}`);
				if (!ids.length) return text("The page is empty.");
				act(ctx, view, { doing: "Taking a look at", target: ids.length === 1 ? quote(ed.doc.must(ids[0]).name) : quote(ed.page.name), ids, expression: "cool" });
				const shot = await pngOf(view, ids, typeof args.scale === "number" && args.scale > 0 ? args.scale : 1);
				return {
					content: [
						{ type: "image", data: shot.data, mimeType: "image/png" },
						{ type: "text", text: `${Math.round(shot.width)} × ${Math.round(shot.height)} at scale ${Math.round(shot.scale * 100) / 100}` },
					],
				};
			},
		},
	];
}
