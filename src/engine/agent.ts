import { areaContents, isArea } from "./areas";
import { linksOf, setLinks } from "./node-links";
import { withText } from "./text-options";
import { findDesignSystem, mergeDesignSystem } from "./design-systems";
import { canRemoveComponent, createInstance, detachInstance, instanceRootOf, removeComponent } from "./components";
import { Doc, makeNode, newId } from "./document";
import { Editor } from "./editor";
import { defaultLayout } from "./layout";
import { ACTIONS, EASINGS, TRANSITION_TYPES, TRIGGERS, interactionsOf, setInteractions } from "./prototype";
import { applyStyleIn, createStyleIn, sharedStyles } from "./styles";
import { AutoLayout, BLEND_MODES, DNode, Effect, Interaction, NodeType, OverlaySpec, TransitionSpec, Paint, ShaderPaint, ShaderPlay, Stroke, TextStyle, Variable, VariableType, JoinSide, KitTone } from "./types";
import { canJoin, partOf, pieceText } from "./flow";
import { answerIn, connect, freeSpot, putPiece, toneIn } from "./flow-kit";
import { type SheetFacts, putSheet, writeSheet } from "./flow-sheets";
import { PIECES, pieceDef } from "./kit-pieces";
import { gradientCss, parseGradient } from "./paint";
import { LINE_CAPS } from "./line-ends";
import { SIDES, setSideWeights, weightText, type Weights } from "./stroke";
import { BUILTIN_EFFECTS, BUILTIN_SHADERS, builtinEffect, builtinShader, defaultEffect, defaultShader, isShaderFile } from "./shader";
import { collections, defaultCollection, findVariable, variableHolder } from "./variables";

/**
 * Edits an agent can make, applied together as one undoable step. Ids may be
 * "$name" to point at a layer or variable created earlier in the same batch
 * with ref "name".
 */
export type AgentOp =
	| { op: "create"; type: NodeType; parent?: string; index?: number; ref?: string; props?: AgentProps }
	| { op: "update"; id: string; props: AgentProps }
	| { op: "delete"; id: string }
	| { op: "move"; id: string; parent: string; index?: number }
	| { op: "create_component"; id: string }
	| { op: "detach_instance"; id: string }
	| { op: "remove_component"; id: string }
	| { op: "create_instance"; main: string; parent?: string; x?: number; y?: number; ref?: string; props?: AgentProps }
	| { op: "add_variable"; type: VariableType; name: string; values?: Record<string, string | number>; ref?: string }
	| { op: "set_variable"; id: string; name?: string; values: Record<string, string | number> }
	| { op: "bind"; id: string; path: string; variable: string | null }
	| { op: "set_mode"; id: string; mode: string | null }
	| { op: "select"; ids: string[] }
	| { op: "add_page"; name?: string; ref?: string }
	| { op: "show_page"; id: string }
	| { op: "add_design_system"; name: string; ref?: string }
	| { op: "create_style"; kind: "text" | "effect"; from: string; name?: string; ref?: string }
	| { op: "apply_style"; ids: string[]; style: string }
	| { op: "add_piece"; piece: string; x?: number; y?: number; parent?: string; index?: number; text?: string; for?: string; width?: number; height?: number; after?: string; side?: JoinSide; label?: string; tone?: KitTone; ref?: string }
	| { op: "set_piece"; id: string; text?: string; tone?: KitTone; answered?: boolean }
	| { op: "connect"; from: string; to: string; label?: string; dashed?: boolean; ref?: string }
	| ({ op: "set_sheet"; screen: string; ref?: string } & SheetFacts);

/** What an agent may set on a page with update. */
const PAGE_PROPS = new Set(["name", "fill", "fills", "flows", "protoBackground"]);

/** Layer properties an agent may set, plus a few shorthands. */
export type AgentProps = Partial<Omit<DNode, "id" | "type" | "parent" | "children" | "textStyle" | "layout">> & {
	textStyle?: Partial<TextStyle>;
	/** Partial auto layout merged onto the current one (or defaults); padding may be one number. null removes it. */
	layout?: (Partial<Omit<AutoLayout, "padding">> & { padding?: number | Partial<AutoLayout["padding"]> }) | null;
	/** Shorthand: one solid fill. */
	fill?: string | null;
	/** Shorthand: one stroke. */
	stroke?: { color: string; width?: number } | string | null;
};

export interface AgentResult {
	/** Ids of everything created, by ref (or by op index when no ref was given). */
	created: Record<string, string>;
}

const ALLOWED = new Set([
	"name", "x", "y", "width", "height", "rotation", "visible", "locked", "opacity", "fills", "strokes", "effects", "cornerRadius",
	"clipsContent", "lockAspect", "text", "textResize", "sizing", "absolute", "constraints", "bindings", "link", "pointCount", "innerRadius", "lineStart", "lineEnd", "points", "closed", "contours", "evenOdd", "cornerRadii", "arcStart", "arcSweep", "arcInner", "icon", "iconSet", "iconStroke",
	"blendMode", "isMask", "booleanOp", "interaction", "interactions", "protoScroll", "scrollFixed", "flows", "protoBackground",
]);
function checkPoints(value: unknown, at: string): void {
	const isXY = (v: unknown): boolean => !!v && typeof v === "object" && Number.isFinite((v as { x: unknown }).x) && Number.isFinite((v as { y: unknown }).y);
	if (!Array.isArray(value)) throw new OpError(`${at}: expected a list of points like {"x":0,"y":0}`);
	value.forEach((p, i) => {
		if (!isXY(p)) throw new OpError(`${at}[${i}]: expected {"x":number,"y":number}`);
		for (const h of ["in", "out"] as const) {
			const v = (p as Record<string, unknown>)[h];
			if (v !== undefined && !isXY(v)) throw new OpError(`${at}[${i}].${h}: expected {"x":number,"y":number} (offset from the point)`);
		}
	});
}

const TYPES: NodeType[] = ["frame", "group", "rect", "ellipse", "polygon", "path", "line", "text", "icon"];
const HEX = /^#[0-9a-f]{6}$/i;

class OpError extends Error {}

function hex(value: unknown, where: string): string {
	if (typeof value !== "string") throw new OpError(`${where}: expected a colour like #1a2b3c`);
	let v = value.trim();
	if (/^#[0-9a-f]{3}$/i.test(v)) v = "#" + v.slice(1).split("").map((c) => c + c).join("");
	if (!HEX.test(v)) throw new OpError(`${where}: expected a colour like #1a2b3c, got ${value}`);
	return v.toLowerCase();
}

/** A shader fill from an agent: a built-in id or a .glsl path, with colours and params on top of its defaults. */
function shaderFill(p: Partial<ShaderPaint>, at: string): ShaderPaint {
	const id = typeof p.shader === "string" ? p.shader.trim() : "";
	if (!id) throw new OpError(`${at}.shader: expected a built-in shader (${BUILTIN_SHADERS.map((b) => b.id).join(", ")}) or the vault path of a .glsl file`);
	if (!builtinShader(id) && !isShaderFile(id)) throw new OpError(`${at}.shader: no built-in shader ${id}; use one of ${BUILTIN_SHADERS.map((b) => b.id).join(", ")} or a path ending in .glsl`);
	const base = defaultShader(builtinShader(id) ? id : "mesh");
	const colors = Array.isArray(p.colors) ? p.colors.slice(0, 4).map((c, i) => hex(c, `${at}.colors.${i}`)) : base.colors;
	const params: Record<string, number> = { ...(builtinShader(id) ? base.params : { speed: 0.5, seed: 0 }) };
	for (const [k, v] of Object.entries(p.params ?? {})) params[k] = num(v, `${at}.params.${k}`);
	const play = playOf(p.play, `${at}.play`);
	return { type: "shader", shader: id, colors, params, ...(play ? { play } : {}), opacity: p.opacity ?? 1, visible: p.visible ?? true };
}

function playOf(v: unknown, at: string): ShaderPlay | undefined {
	if (v === undefined || v === null) return undefined;
	if (v !== "loop" && v !== "once") throw new OpError(`${at}: expected "loop" or "once"`);
	return v;
}

/** Effects from an agent: shadows and blurs as given, shader effects on top of a built-in's defaults. */
function parseEffects(value: unknown, at: string): Effect[] {
	if (!Array.isArray(value)) throw new OpError(`${at}: expected a list`);
	return (value as Record<string, unknown>[]).map((e, i): Effect => {
		const where = `${at}.${i}`;
		if (e.type === "drop-shadow" || e.type === "inner-shadow") {
			const inner = e.type === "inner-shadow";
			const spread = e.spread === undefined || e.spread === null ? 0 : num(e.spread, `${where}.spread`);
			return {
				type: inner ? "inner-shadow" : "drop-shadow",
				color: hex(e.color ?? "#000000", `${where}.color`),
				opacity: num(e.opacity ?? 0.25, `${where}.opacity`),
				x: num(e.x ?? 0, `${where}.x`),
				y: num(e.y ?? (inner ? 2 : 4), `${where}.y`),
				blur: num(e.blur ?? (inner ? 4 : 8), `${where}.blur`),
				...(spread ? { spread } : {}),
				...(!inner && e.showBehind === false ? { showBehind: false } : {}),
				visible: e.visible !== false,
			};
		}
		if (e.type === "layer-blur" || e.type === "background-blur") return { type: e.type, radius: num(e.radius ?? (e.type === "layer-blur" ? 4 : 16), `${where}.radius`), visible: e.visible !== false };
		if (e.type !== "shader") throw new OpError(`${where}.type: expected drop-shadow, inner-shadow, layer-blur, background-blur or shader`);
		const id = typeof e.shader === "string" ? e.shader.trim() : "";
		const ids = BUILTIN_EFFECTS.map((b) => b.id).join(", ");
		if (!builtinEffect(id) && !isShaderFile(id)) throw new OpError(`${where}.shader: expected a built-in effect (${ids}) or the vault path of a .glsl file`);
		const base = builtinEffect(id) ? defaultEffect(id) : { colors: ["#ffffff"], params: { speed: 0.5, seed: 0, cycle: 3 } as Record<string, number>, play: undefined };
		const colors = Array.isArray(e.colors) ? e.colors.slice(0, 4).map((c, k) => hex(c, `${where}.colors.${k}`)) : base.colors;
		const params = { ...base.params };
		for (const [k, v] of Object.entries((e.params as Record<string, unknown> | undefined) ?? {})) params[k] = num(v, `${where}.params.${k}`);
		const play = playOf(e.play, `${where}.play`) ?? base.play;
		return { type: "shader", shader: id, colors, params, ...(play ? { play } : {}), visible: e.visible !== false };
	});
}

function num(value: unknown, where: string): number {
	if (typeof value !== "number" || !Number.isFinite(value)) throw new OpError(`${where}: expected a number`);
	return value;
}

/** Applies agent props to a node in place, checking types. */
const ONE_OF = (xs: string[]) => xs.join(", ");

/** Checks one interaction an agent sent and resolves its target. */
function parseInteraction(value: unknown, at: string, frameRef: (target: string) => string): Interaction {
	const v = value as Record<string, unknown> | null;
	const actions = ACTIONS.map((a) => a.action as string);
	if (!v || typeof v !== "object" || !actions.includes(v.action as string)) throw new OpError(`${at}: expected {"trigger":"click","action":"navigate","target":"<frame>"}; action is one of ${ONE_OF(actions)}`);
	const action = v.action as Interaction["action"];
	const trigger = (v.trigger ?? "click") as string;
	if (!TRIGGERS.some((t) => t.trigger === trigger)) throw new OpError(`${at}.trigger: one of ${ONE_OF(TRIGGERS.map((t) => t.trigger))}`);
	const out: Interaction = { action };
	if (trigger !== "click") out.trigger = trigger as Interaction["trigger"];
	if (trigger === "delay") out.delay = typeof v.delay === "number" ? Math.max(0, v.delay) : 800;
	if (trigger === "key") {
		if (typeof v.key !== "string" || !v.key) throw new OpError(`${at}.key: the key, as KeyboardEvent.key ("ArrowRight", "Enter", "a")`);
		out.key = v.key;
	}
	const needs = action === "navigate" || action === "overlay" || action === "swap" || action === "scroll" || action === "open";
	if (needs) {
		if (typeof v.target !== "string" || !v.target.trim()) throw new OpError(`${at}.target: ${action === "open" ? "a note or web address" : action === "scroll" ? "the layer to scroll to" : "the frame (id, $ref or top-level frame name)"}`);
		out.target = action === "open" ? v.target.trim().replace(/^\[\[|\]\]$/g, "") : frameRef(action === "scroll" ? `@${v.target.trim()}` : v.target.trim());
	}
	const t = v.transition;
	if (t !== undefined && t !== null) {
		const spec = typeof t === "string" ? { type: t } : (t as Record<string, unknown>);
		const types = TRANSITION_TYPES.map((x) => x.type as string);
		const legacy = spec.type === "slide" ? "move-in" : spec.type;
		if (!types.includes(legacy as string)) throw new OpError(`${at}.transition.type: one of ${ONE_OF(types)}`);
		if (spec.direction !== undefined && !["left", "right", "up", "down"].includes(spec.direction as string)) throw new OpError(`${at}.transition.direction: left, right, up or down`);
		if (spec.easing !== undefined && !EASINGS.some((e) => e.easing === spec.easing)) throw new OpError(`${at}.transition.easing: one of ${ONE_OF(EASINGS.map((e) => e.easing))}`);
		out.transition = {
			type: legacy as TransitionSpec["type"],
			...(spec.direction ? { direction: spec.direction as TransitionSpec["direction"] } : {}),
			...(spec.easing ? { easing: spec.easing as TransitionSpec["easing"] } : {}),
			...(typeof spec.duration === "number" ? { duration: Math.max(0, Math.min(10000, spec.duration)) } : {}),
		};
	}
	if ((action === "overlay" || action === "swap") && v.overlay && typeof v.overlay === "object") {
		const o = v.overlay as Record<string, unknown>;
		const positions = ["center", "top", "bottom", "left", "right", "top-left", "top-right", "bottom-left", "bottom-right"];
		if (o.position !== undefined && !positions.includes(o.position as string)) throw new OpError(`${at}.overlay.position: one of ${ONE_OF(positions)}`);
		out.overlay = {
			...(o.position ? { position: o.position as OverlaySpec["position"] } : {}),
			...(typeof o.closeOnOutside === "boolean" ? { closeOnOutside: o.closeOnOutside } : {}),
			...(typeof o.background === "string" ? { background: o.background } : {}),
		};
	}
	if (action === "navigate" && v.keepScroll === true) out.keepScroll = true;
	return out;
}

function applyProps(n: DNode, props: AgentProps, where: string, frameRef: (target: string) => string = (t) => t): void {
	for (const [key, value] of Object.entries(props)) {
		if (value === undefined) continue;
		const at = `${where}.${key}`;
		switch (key) {
			case "fill":
				n.fills = value === null ? [] : [{ type: "solid", color: hex(value, at), opacity: 1, visible: true }];
				continue;
			case "stroke": {
				if (value === null) n.strokes = [];
				else {
					const s: Partial<Stroke> & { color: string } = typeof value === "string" ? { color: value } : (value as Stroke);
					n.strokes = [{ color: hex(s.color, at), opacity: 1, width: s.width ?? 1, visible: true, ...strokeOptions(s, at) }];
				}
				continue;
			}
			case "fills":
				if (!Array.isArray(value)) throw new OpError(`${at}: expected a list`);
				n.fills = (value as Paint[]).map((p, i): Paint => {
					if (p.type === "image") return { type: "image", path: String(p.path), mode: p.mode === "fit" || p.mode === "tile" ? p.mode : "fill", ...(p.mode === "tile" && typeof p.scale === "number" && p.scale > 0 ? { scale: p.scale } : {}), opacity: p.opacity ?? 1, visible: p.visible ?? true };
					if (p.type === "gradient") {
						try {
							return parseGradient(p as unknown as Record<string, unknown>, hex, `${at}.${i}`);
						} catch (e) {
							throw new OpError(e instanceof Error ? e.message : String(e));
						}
					}
					if (p.type === "shader") return shaderFill(p, `${at}.${i}`);
					return { type: "solid", color: hex((p as { color?: unknown }).color, `${at}.${i}.color`), opacity: p.opacity ?? 1, visible: p.visible ?? true };
				});
				continue;
			case "effects":
				n.effects = parseEffects(value, at);
				continue;
			case "strokes":
				if (!Array.isArray(value)) throw new OpError(`${at}: expected a list`);
				n.strokes = (value as Stroke[]).map((s, i) => ({ color: hex(s.color, `${at}.${i}.color`), opacity: s.opacity ?? 1, width: s.width ?? 1, visible: s.visible ?? true, ...strokeOptions(s, `${at}.${i}`) }));
				continue;
			case "textStyle": {
				const base: TextStyle = n.textStyle ?? { fontFamily: "Inter", fontSize: 16, fontWeight: 400, lineHeight: null, letterSpacing: 0, align: "left" };
				n.textStyle = withText(base, value as Partial<TextStyle>);
				continue;
			}
			case "interaction":
			case "interactions": {
				if (value === null) {
					setInteractions(n, []);
					continue;
				}
				const list = Array.isArray(value) ? value : [value];
				const parsed = list.map((v, i) => parseInteraction(v, Array.isArray(value) ? `${at}.${i}` : at, frameRef));
				// "interaction" adds to what the layer does on that trigger; "interactions" replaces the whole list.
				if (key === "interaction") {
					const keep = interactionsOf(n).filter((x) => (x.trigger ?? "click") !== (parsed[0].trigger ?? "click"));
					setInteractions(n, [...keep, ...parsed]);
				} else setInteractions(n, parsed);
				continue;
			}
			case "protoScroll":
				if (!["none", "vertical", "horizontal", "both"].includes(value as string)) throw new OpError(`${at}: one of none, vertical, horizontal, both`);
				if (value === "none") delete n.protoScroll;
				else n.protoScroll = value as DNode["protoScroll"];
				continue;
			case "scrollFixed":
				if (value) n.scrollFixed = true;
				else delete n.scrollFixed;
				continue;
			case "flows": {
				if (n.type !== "page") throw new OpError(`${at}: flows go on a page`);
				if (!Array.isArray(value)) throw new OpError(`${at}: expected [{"frame":"<frame id, $ref or name>","name":"Checkout"}]`);
				n.flows = (value as { frame?: unknown; name?: unknown }[]).map((f, i) => {
					if (typeof f?.frame !== "string" || !f.frame.trim()) throw new OpError(`${at}.${i}.frame: the frame the flow starts at`);
					return { frame: frameRef(f.frame.trim()), name: typeof f.name === "string" && f.name.trim() ? f.name.trim() : `Flow ${i + 1}` };
				});
				if (!n.flows.length) delete n.flows;
				continue;
			}
			case "protoBackground":
				if (value === null || value === "") delete n.protoBackground;
				else n.protoBackground = hex(value, at);
				continue;
			case "link": {
				const list = value === null ? [] : Array.isArray(value) ? value : [value];
				if (list.some((l) => typeof l !== "string")) throw new OpError(`${at}: expected link text such as "Folder/Note", a list of them, or null`);
				setLinks(n, list as string[]);
				continue;
			}
			case "textFrom": {
				if (n.type !== "text") throw new OpError(`${at}: only text layers take their words from a note`);
				if (value === null) {
					delete n.textFrom;
					continue;
				}
				const v = typeof value === "string" ? { link: value } : (value as { link?: unknown; property?: unknown });
				if (!v || typeof v.link !== "string" || !v.link.trim()) throw new OpError(`${at}: expected link text such as "Copy#Hero", or {"link":"Copy","property":"tagline"}, or null`);
				if (v.property !== undefined && (typeof v.property !== "string" || !v.property.trim())) throw new OpError(`${at}.property: expected a property name`);
				n.textFrom = { link: v.link.trim().replace(/^\[\[|\]\]$/g, ""), ...(typeof v.property === "string" ? { property: v.property.trim() } : {}) };
				continue;
			}
			case "layout": {
				if (n.type !== "frame") throw new OpError(`${at}: only frames have auto layout`);
				if (value === null) {
					n.layout = null;
					continue;
				}
				const v = value as NonNullable<AgentProps["layout"]>;
				const added = !n.layout;
				const base = n.layout ?? defaultLayout(v.direction ?? "vertical");
				const padding = typeof v.padding === "number" ? { top: v.padding, right: v.padding, bottom: v.padding, left: v.padding } : { ...base.padding, ...v.padding };
				n.layout = { ...base, ...v, padding };
				// A new auto-layout frame hugs its content unless told otherwise.
				if (added && !n.sizing && !props.sizing) n.sizing = { h: "hug", v: "hug" };
				continue;
			}
			default:
				if (!ALLOWED.has(key)) throw new OpError(`${at}: unknown property`);
				if (["x", "y", "width", "height", "rotation", "opacity", "cornerRadius", "pointCount", "innerRadius", "arcStart", "arcSweep", "arcInner", "iconStroke"].includes(key)) num(value, at);
				if ((key === "icon" || key === "iconSet") && (typeof value !== "string" || !value.trim())) throw new OpError(`${at}: expected an icon name, such as "heart"`);
				if (key === "cornerRadii" && value !== null && !(Array.isArray(value) && value.length === 4 && (value as unknown[]).every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0))) throw new OpError(`${at}: expected four radii [top-left, top-right, bottom-right, bottom-left], or null`);
				if (key === "lineStart" || key === "lineEnd") {
					if (!LINE_CAPS.includes(value as never)) throw new OpError(`${at}: expected one of ${LINE_CAPS.join(", ")}`);
					if (n.type !== "line" && n.type !== "path") throw new OpError(`${at}: only lines and open paths have ends`);
				}
				if ((key === "closed" || key === "evenOdd" || key === "isMask") && typeof value !== "boolean") throw new OpError(`${at}: expected true or false`);
				if (key === "blendMode" && !BLEND_MODES.includes(value as never)) throw new OpError(`${at}: expected one of ${BLEND_MODES.join(", ")}`);
				if (key === "booleanOp") {
					if (value !== null && !["union", "subtract", "intersect", "exclude"].includes(value as string)) throw new OpError(`${at}: expected "union", "subtract", "intersect", "exclude" or null`);
					if (n.type !== "group") throw new OpError(`${at}: only groups combine shapes; group the shapes first`);
					if (value === null) {
						delete n.booleanOp;
						continue;
					}
				}
				if (key === "points") checkPoints(value, at);
				if (key === "contours") {
					if (value === null) {
						delete n.contours;
						continue;
					}
					if (!Array.isArray(value)) throw new OpError(`${at}: expected a list of outlines, each a list of points`);
					value.forEach((c, i) => checkPoints(c, `${at}[${i}]`));
				}
				if (key === "cornerRadii" && value === null) {
					delete n.cornerRadii;
					continue;
				}
				(n as unknown as Record<string, unknown>)[key] = value;
		}
	}
	if (n.width < 0 || n.height < 0) throw new OpError(`${where}: size cannot be negative`);
}

/** Applies a batch of agent edits as one undoable step; nothing changes if any edit fails. */
export function applyAgentOps(ed: Editor, ops: AgentOp[]): AgentResult {
	const refs = new Map<string, string>();
	const created: Record<string, string> = {};
	const doc = ed.doc;
	const resolve = (id: string | undefined, where: string): string => {
		if (!id) throw new OpError(`${where}: missing id`);
		const real = id.startsWith("$") ? refs.get(id.slice(1)) : id;
		if (!real) throw new OpError(`${where}: no layer or variable created with ref ${id}`);
		return real;
	};
	const node = (id: string | undefined, where: string, linked = false): DNode => {
		const n = doc.get(resolve(id, where));
		if (!n) throw new OpError(`${where}: no layer ${id}`);
		if (doc.pageOf(n.id)?.libraryOf && !linked) throw new OpError(`${where}: ${n.name} is in a linked library; change it in the library's design`);
		return n;
	};
	const modeId = (name: string, where: string): string => {
		const c = collections(doc)[0];
		const m = c?.modes.find((x) => x.id === name || x.name.toLowerCase() === name.toLowerCase());
		if (!m) throw new OpError(`${where}: no mode ${name}; modes are ${c?.modes.map((x) => x.name).join(", ") ?? "none yet"}`);
		return m.id;
	};
	// A frame to go to, by id, by $ref from this batch, or by its name.
	const frameRef = (target: string): string => {
		const id = target.startsWith("$") ? refs.get(target.slice(1)) : target;
		if (id && doc.get(id)?.type === "frame") return id;
		// Scrolling to a layer: "@layer" marks a target that need not be a frame.
		if (id?.startsWith("@")) {
			const raw = id.slice(1);
			const lid = raw.startsWith("$") ? refs.get(raw.slice(1)) : raw;
			if (lid && doc.get(lid)) return lid;
			const named = [...doc.nodes.values()].find((n) => n.name.trim().toLowerCase() === raw.toLowerCase() && !doc.pageOf(n.id)?.libraryOf);
			if (!named) throw new OpError(`no layer ${raw} to scroll to`);
			return named.id;
		}
		const named = [...doc.nodes.values()].find((n) => n.type === "frame" && n.name.trim().toLowerCase() === target.toLowerCase() && doc.get(n.parent)?.type === "page" && !doc.get(n.parent)?.libraryOf);
		if (!named) throw new OpError(`no frame ${target} to go to`);
		return named.id;
	};
	let showAfter: string | null = null;
	ed.transact("Agent edit", (tx) => {
		const holder = variableHolder(doc);
		const withVariables = (fn: (n: DNode) => void) => {
			if (!holder) throw new OpError("the design has no page");
			tx.mutate(holder.id, (h) => {
				// The first set is the design's own; a linked library's are changed in the library.
				if (!h.variables?.length || h.variables[0].library) h.variables = [defaultCollection(), ...(h.variables ?? [])];
				fn(h);
			});
		};
		ops.forEach((op, i) => {
			const where = `operations[${i}] (${op.op})`;
			const remember = (ref: string | undefined, id: string) => {
				if (ref) refs.set(ref, id);
				created[ref ?? String(i)] = id;
			};
			switch (op.op) {
				case "create": {
					if (!TYPES.includes(op.type)) throw new OpError(`${where}: type must be one of ${TYPES.join(", ")}`);
					const parent = op.parent ? node(op.parent, where) : ed.page;
					if (!["page", "frame", "group"].includes(parent.type)) throw new OpError(`${where}: a ${parent.type} cannot hold layers`);
					const n = makeNode(op.type, {});
					if (op.type === "frame" && parent.type === "page") n.name = ed.nextName("Frame");
					if (op.type === "text") {
						n.text = "Text";
						// Text given a width wraps; otherwise it grows to fit.
						n.textResize = op.props?.width !== undefined ? "height" : "width";
					}
					applyProps(n, op.props ?? {}, where, frameRef);
					if (op.type === "text" && !op.props?.name && n.text) n.name = n.text.slice(0, 40).split("\n")[0];
					tx.insert(n, parent.id, op.index);
					if (op.type === "text") ed.fitText(tx, n.id);
					remember(op.ref, n.id);
					break;
				}
				case "update": {
					const n = node(op.id, where);
					if (n.type === "page") {
						// A page has a name and a background, and nothing else to set.
						const props = op.props ?? {};
						const other = Object.keys(props).filter((k) => !PAGE_PROPS.has(k));
						if (other.length) throw new OpError(`${where}: a page takes only name, fill or fills (its background), flows and protoBackground, not ${other.join(", ")}`);
						if (props.name !== undefined && !(typeof props.name === "string" && props.name.trim())) throw new OpError(`${where}: a page needs a name`);
						tx.mutate(n.id, (m) => applyProps(m, typeof props.name === "string" ? { ...props, name: props.name.trim() } : props, where, frameRef));
						break;
					}
					// What is in an area goes with it, unless this same list has already moved it.
					const from = { x: n.x, y: n.y };
					const held = areaContents(doc, n.id).filter((c) => {
						const was = tx.changes.get(c)?.before;
						return !was || (was.x === doc.must(c).x && was.y === doc.must(c).y);
					});
					tx.mutate(n.id, (m) => applyProps(m, op.props ?? {}, where, frameRef));
					if (held.length && (n.x !== from.x || n.y !== from.y)) ed.moveBy(tx, held, { x: n.x - from.x, y: n.y - from.y });
					ed.markEdited(n.id);
					if (n.type === "text" && (op.props.text !== undefined || op.props.textStyle || op.props.textResize)) ed.fitText(tx, n.id);
					break;
				}
				case "delete": {
					const n = node(op.id, where);
					if (n.type === "page") throw new OpError(`${where}: pages cannot be deleted`);
					tx.remove(n.id);
					break;
				}
				case "move": {
					const n = node(op.id, where);
					const parent = node(op.parent, where);
					if (!["page", "frame", "group"].includes(parent.type)) throw new OpError(`${where}: a ${parent.type} cannot hold layers`);
					if (n.id === parent.id || doc.isAncestor(n.id, parent.id)) throw new OpError(`${where}: cannot move a layer inside itself`);
					tx.reparent(n.id, parent.id, op.index);
					break;
				}
				case "create_style": {
					if (op.kind !== "text" && op.kind !== "effect") throw new OpError(`${where}: kind is "text" or "effect"`);
					const n = node(op.from, where);
					if (op.kind === "text" && n.type !== "text") throw new OpError(`${where}: a text style comes from a text layer`);
					const st = createStyleIn(ed, tx, op.kind, n.id, op.name);
					remember(op.ref, st.id);
					break;
				}
				case "apply_style": {
					const id = op.style?.startsWith("$") ? refs.get(op.style.slice(1)) : op.style;
					const st = sharedStyles(doc).find((x) => x.id === id || x.name.toLowerCase() === String(op.style).toLowerCase());
					if (!st) throw new OpError(`${where}: no style ${op.style}; styles are ${sharedStyles(doc).map((x) => x.name).join(", ") || "none yet"}`);
					if (!Array.isArray(op.ids)) throw new OpError(`${where}: ids is a list of layers`);
					applyStyleIn(ed, tx, op.ids.map((x) => node(x, where).id), st);
					break;
				}
				case "create_component": {
					const n = node(op.id, where);
					if (n.type !== "frame" || n.instanceOf) throw new OpError(`${where}: only a frame that is not an instance can become a component`);
					tx.update(n.id, { isComponent: true });
					break;
				}
				case "detach_instance": {
					const n = node(op.id, where);
					const root = instanceRootOf(doc, n.id);
					if (!root) throw new OpError(`${where}: ${n.name} is not an instance`);
					if (root.id !== n.id) throw new OpError(`${where}: ${n.name} is inside the instance ${root.name} (${root.id}); detach that one`);
					detachInstance(tx, n.id);
					break;
				}
				case "remove_component": {
					const n = node(op.id, where);
					if (!n.isComponent && !n.isComponentSet) throw new OpError(`${where}: ${n.name} is not a component${n.instanceOf ? "; it is an instance, so use detach_instance" : ""}`);
					if (doc.pageOf(n.id)?.libraryOf) throw new OpError(`${where}: ${n.name} comes from a linked library; change it in the library's design`);
					if (!canRemoveComponent(doc, n)) throw new OpError(`${where}: ${n.name} is a variant; give the set it is in (${n.parent}) to turn them all into frames, or delete the variant`);
					removeComponent(tx, n.id);
					break;
				}
				case "create_instance": {
					const main = node(op.main, where, true);
					if (!main.isComponent) throw new OpError(`${where}: ${main.name} is not a component`);
					const parent = op.parent ? node(op.parent, where) : ed.page;
					const inst = createInstance(tx, main.id, parent.id, { x: op.x ?? 0, y: op.y ?? 0 });
					if (op.props) tx.mutate(inst.id, (m) => applyProps(m, op.props ?? {}, where, frameRef));
					remember(op.ref, inst.id);
					break;
				}
				case "add_variable": {
					if (op.type !== "color" && op.type !== "number") throw new OpError(`${where}: type must be color or number`);
					const id = newId();
					withVariables((h) => {
						const c = (h.variables ?? [])[0];
						const values: Record<string, string | number> = {};
						for (const m of c.modes) values[m.id] = op.type === "color" ? "#000000" : 0;
						for (const [k, v] of Object.entries(op.values ?? {})) values[modeId(k, where)] = op.type === "color" ? hex(v, `${where}.values.${k}`) : num(v, `${where}.values.${k}`);
						// A single value applies to every mode.
						const given = Object.values(op.values ?? {});
						if (given.length === 1) for (const m of c.modes) values[m.id] = op.type === "color" ? hex(given[0], where) : num(given[0], where);
						c.variables.push({ id, name: op.name, type: op.type, values });
					});
					remember(op.ref, id);
					break;
				}
				case "set_variable": {
					const id = resolve(op.id, where);
					const found = findVariable(doc, id);
					if (!found) throw new OpError(`${where}: no variable ${op.id}`);
					if (found.collection.library) throw new OpError(`${where}: ${found.variable.name} comes from a linked library; change it in the library's design`);
					withVariables((h) => {
						const v = (h.variables ?? []).flatMap((c) => c.variables).find((x) => x.id === id);
						if (!v) return;
						if (op.name) v.name = op.name;
						for (const [k, val] of Object.entries(op.values ?? {})) v.values[modeId(k, where)] = v.type === "color" ? hex(val, where) : num(val, where);
					});
					break;
				}
				case "bind": {
					const n = node(op.id, where);
					let vid = op.variable === null ? null : resolve(op.variable, where);
					// A variable may also be named, as "primary" or "Collection/primary".
					if (vid && !findVariable(doc, vid)) vid = variableByName(doc, vid)?.id ?? null;
					if (op.variable !== null && !vid) throw new OpError(`${where}: no variable ${op.variable}`);
					tx.mutate(n.id, (m) => {
						if (vid) m.bindings = { ...m.bindings, [op.path]: vid };
						else if (m.bindings) delete m.bindings[op.path];
					});
					break;
				}
				case "set_mode": {
					const n = node(op.id, where);
					const c = collections(doc)[0];
					if (!c) throw new OpError(`${where}: the design has no variables yet`);
					const mode = op.mode === null ? null : modeId(op.mode, where);
					tx.mutate(n.id, (m) => {
						if (mode) m.modes = { ...m.modes, [c.id]: mode };
						else if (m.modes) delete m.modes[c.id];
					});
					break;
				}
				case "select":
					ed.selection = op.ids.map((id) => resolve(id, where)).filter((id) => doc.nodes.has(id));
					break;
				case "add_page": {
					const page = tx.addPage(makeNode("page", { name: typeof op.name === "string" && op.name.trim() ? op.name.trim() : `Page ${doc.pages.length + 1}` }));
					remember(op.ref, page.id);
					showAfter = page.id;
					break;
				}
				case "add_design_system": {
					const system = findDesignSystem(String(op.name ?? ""));
					if (!system) throw new OpError(`${where}: no design system ${op.name}; call the guide tool with topic "design-systems" for the list`);
					let id = "";
					if (!holder) throw new OpError("the design has no page");
					tx.mutate(holder.id, (h) => {
						h.variables ??= [];
						id = mergeDesignSystem(h.variables, system);
					});
					remember(op.ref, id);
					break;
				}
				case "show_page": {
					const id = resolve(op.id, where);
					if (doc.get(id)?.type !== "page") throw new OpError(`${where}: ${op.id} is not a page`);
					showAfter = id;
					break;
				}
				case "add_piece": {
					if (!pieceDef(op.piece)) throw new OpError(`${where}: piece must be one of ${PIECES.map((p) => p.id).join(", ")}`);
					if (op.tone && !["outline", "tint", "solid"].includes(op.tone)) throw new OpError(`${where}: tone must be outline, tint or solid`);
					const parent = op.parent ? node(op.parent, where) : undefined;
					if (parent && parent.type !== "page" && parent.type !== "frame") throw new OpError(`${where}: parts go in a frame`);
					const about = op.for ? node(op.for, where) : undefined;
					const after = op.after ? node(op.after, where) : undefined;
					const root = putPiece(ed, tx, op.piece, { at: { x: op.x ?? 0, y: op.y ?? 0 }, parent: parent?.id, index: op.index, text: op.text, for: about?.id, width: op.width, height: op.height });
					// With no place given, it goes beside what it follows or is about, clear of the rest.
					const beside = after ?? about;
					if (beside && op.x === undefined && op.y === undefined) {
						const b = doc.worldBounds(beside.id);
						const top = [...doc.ancestors(beside.id)].reverse().find((a) => a.parent === ed.pageId) ?? beside;
						const t = doc.worldBounds(top.id);
						const down = op.side === "bottom";
						const spot = freeSpot(doc, ed.pageId, { x: down ? b.x + (b.width - root.width) / 2 : t.x + t.width + 80, y: down ? t.y + t.height + 80 : b.y + (b.height - root.height) / 2, width: root.width, height: root.height }, down ? "right" : "bottom", new Set([root.id]));
						ed.placeAt(tx, root.id, { x: Math.round(spot.x), y: Math.round(spot.y) });
					}
					if (after) connect(ed, tx, after.id, root.id, { label: op.label });
					if (about && ["note", "numbered", "question"].includes(root.kit?.kind ?? "")) connect(ed, tx, root.id, about.id, { dashed: true, leader: true });
					if (op.tone) toneIn(tx, doc, root.id, op.tone);
					remember(op.ref, root.id);
					break;
				}
				case "set_piece": {
					const n = node(op.id, where);
					if (!n.kit) throw new OpError(`${where}: ${n.name} is not a flow piece; use update`);
					if (op.text !== undefined && isArea(n)) tx.update(n.id, { name: String(op.text) });
					else if (op.text !== undefined) {
						const t = partOf(doc, n.id, "label") ?? partOf(doc, n.id, "body");
						if (!t) throw new OpError(`${where}: ${n.name} has no words of its own; for a sheet use set_sheet`);
						tx.update(t.id, { text: String(op.text) });
						ed.fitText(tx, t.id);
					}
					if (op.tone) {
						if (!["outline", "tint", "solid"].includes(op.tone)) throw new OpError(`${where}: tone must be outline, tint or solid`);
						toneIn(tx, doc, n.id, op.tone);
					}
					if (op.answered !== undefined) answerIn(ed, tx, n.id, !!op.answered);
					break;
				}
				case "connect": {
					const [from, to] = [node(op.from, where), node(op.to, where)];
					if (from.id === to.id || !canJoin(doc, from.id) || !canJoin(doc, to.id)) throw new OpError(`${where}: connect two different layers or pieces`);
					remember(op.ref, connect(ed, tx, from.id, to.id, { label: op.label, dashed: op.dashed }));
					break;
				}
				case "set_sheet": {
					const n = node(op.screen, where);
					const { state, status, ticket, breakpoint, sections } = op;
					const facts: SheetFacts = JSON.parse(JSON.stringify({ state, status, ticket, breakpoint, sections })) as SheetFacts;
					let id = n.kit?.kind === "sheet" ? n.id : null;
					if (!id) {
						if (n.parent !== ed.pageId || n.type !== "frame" || n.kit) throw new OpError(`${where}: screen must be a top-level frame on the page shown, or a sheet`);
						id = putSheet(ed, tx, n.id, facts).id;
					}
					writeSheet(ed, tx, id, facts);
					remember(op.ref, id);
					break;
				}
				default:
					throw new OpError(`${where}: unknown operation`);
			}
		});
	});
	if (showAfter) {
		const keep = ed.selection;
		ed.showPage(showAfter);
		ed.selection = keep.filter((id) => ed.pageOf(id) === ed.pageId);
	}
	return { created };
}

export function isAgentError(err: unknown): err is Error {
	return err instanceof OpError;
}

/** A compact description of a layer and (to a depth) its children, for agents to read. */
export function summarize(ed: Editor, id: string, depth: number): Record<string, unknown> {
	const doc = ed.doc;
	const n = doc.must(id);
	const out: Record<string, unknown> = { id: n.id, type: n.type, name: n.name };
	if (n.type !== "page") {
		Object.assign(out, { x: round(n.x), y: round(n.y), width: round(n.width), height: round(n.height) });
		if (n.rotation) out.rotation = n.rotation;
		if (!n.visible) out.visible = false;
		if (n.opacity !== 1) out.opacity = n.opacity;
		const fills = n.fills.filter((f) => f.visible).map((f) => (f.type === "solid" ? (f.opacity === 1 ? f.color : `${f.color} ${Math.round(f.opacity * 100)}%`) : f.type === "gradient" ? gradientCss(f, n) : f.type === "shader" ? `shader:${f.shader}` : `image:${f.path}`));
		if (fills.length) out.fills = fills;
		const strokes = n.strokes.filter((s) => s.visible).map((s) => [`${weightText(n, s)} ${s.color}`, s.align && s.align !== "center" ? s.align : "", s.style && s.style !== "solid" ? `${s.style}${s.dash ? ` ${s.dash.join(" ")}` : ""}` : ""].filter(Boolean).join(" "));
		if (strokes.length) out.strokes = strokes;
		if (n.cornerRadius) out.cornerRadius = n.cornerRadius;
		if (n.blendMode && n.blendMode !== "normal") out.blendMode = n.blendMode;
		if (n.isMask) out.isMask = true;
		if (n.booleanOp) out.booleanOp = n.booleanOp;
		if (n.type === "path") Object.assign(out, { points: n.points ?? [], ...(n.closed ? { closed: true } : {}), ...(n.contours?.length ? { contours: n.contours } : {}), ...(n.evenOdd ? { evenOdd: true } : {}) });
		if (n.type === "icon") Object.assign(out, { icon: n.icon, iconSet: n.iconSet ?? "lucide", ...(n.iconStroke !== undefined ? { iconStroke: n.iconStroke } : {}) });
		if (n.type === "polygon") Object.assign(out, { pointCount: n.pointCount ?? 3, ...(n.innerRadius ? { innerRadius: n.innerRadius } : {}) });
		if (n.lineStart && n.lineStart !== "none") out.lineStart = n.lineStart;
		if (n.lineEnd && n.lineEnd !== "none") out.lineEnd = n.lineEnd;
		if (n.effects.length) out.effects = n.effects.map((e) => (e.type === "shader" ? `shader:${e.shader}${e.play === "once" ? " (once)" : ""}` : e.type));
		if (n.type === "text") {
			out.text = n.text;
			if (n.textFrom) out.textFrom = n.textFrom;
			const s = n.textStyle;
			if (s) out.font = `${s.fontWeight} ${s.fontSize}px ${s.fontFamily}${s.align !== "left" ? ` ${s.align}` : ""}`;
			if (s) {
				const { fontFamily: _f, fontSize: _s, fontWeight: _w, lineHeight: _l, letterSpacing: _p, align: _a, ...extra } = s;
				if (Object.keys(extra).length) out.textOptions = extra;
			}
		}
		if (n.kit) out.piece = { ...n.kit, text: pieceText(doc, n.id) || undefined };
		if (n.join) out.connects = { from: n.join.from, to: n.join.to };
		if (n.link) out.link = n.links ? linksOf(n) : n.link;
		if (n.textStyleId) out.textStyleName = sharedStyles(doc).find((x) => x.id === n.textStyleId)?.name ?? "(missing style)";
		if (n.effectStyleId) out.effectStyleName = sharedStyles(doc).find((x) => x.id === n.effectStyleId)?.name ?? "(missing style)";
		const acts = interactionsOf(n);
		if (acts.length) out.interactions = acts.map((i) => (i.target && i.action !== "open" ? { ...i, targetName: doc.get(i.target)?.name ?? "(missing)" } : i));
		if (n.protoScroll) out.protoScroll = n.protoScroll;
		if (n.scrollFixed) out.scrollFixed = true;
		if (n.flows) out.flows = n.flows.map((f) => ({ ...f, frameName: doc.get(f.frame)?.name ?? "(missing frame)" }));
		if (n.layout) out.layout = n.layout;
		if (n.sizing && (n.sizing.h !== "fixed" || n.sizing.v !== "fixed")) out.sizing = n.sizing;
		if (n.constraints) out.constraints = n.constraints;
		if (n.isComponent) out.component = true;
		if (n.isComponentSet) out.componentSet = true;
		if (n.lockAspect) out.lockAspect = true;
		if (n.description) out.description = n.description;
		if (n.docs) out.docs = n.docs;
		if (n.instanceOf) out.instanceOf = n.instanceOf;
		if (n.overrides?.length) out.overrides = n.overrides;
		if (n.bindings) out.bindings = Object.fromEntries(Object.entries(n.bindings).map(([p, v]) => [p, findVariable(doc, v)?.variable.name ?? v]));
	}
	if (n.modes) {
		const c = collections(doc)[0];
		const m = c && n.modes[c.id] ? c.modes.find((x) => x.id === n.modes?.[c.id])?.name : null;
		if (m) out.mode = m;
	}
	if (n.children.length) {
		if (depth > 0) out.children = n.children.map((c) => summarize(ed, c, depth - 1));
		else out.childCount = n.children.length;
	}
	return out;
}

/** Variables with values keyed by mode name, for agents. */
export function describeVariables(ed: Editor): Record<string, unknown> {
	const c = collections(ed.doc)[0];
	if (!c) return { modes: [], variables: [] };
	return {
		modes: c.modes.map((m) => m.name),
		variables: c.variables.map((v) => ({ id: v.id, name: v.name, type: v.type, values: Object.fromEntries(c.modes.map((m) => [m.name, v.values[m.id]])) })),
	};
}

function round(v: number): number {
	return Math.round(v * 100) / 100;
}

/** A variable by its name, or by "Collection/name" when names repeat across collections. */
function variableByName(doc: Doc, name: string): Variable | null {
	const slash = name.indexOf("/");
	for (const c of collections(doc)) {
		if (slash > 0 && c.name.toLowerCase() !== name.slice(0, slash).toLowerCase()) continue;
		const want = (slash > 0 ? name.slice(slash + 1) : name).toLowerCase();
		const v = c.variables.find((x) => x.name.toLowerCase() === want);
		if (v) return v;
	}
	return null;
}

/** A stroke's optional settings from an agent, checked. */
function strokeOptions(s: Partial<Stroke>, at: string): Partial<Stroke> {
	const out: Partial<Stroke> = {};
	const pick = <K extends "align" | "join" | "cap" | "style">(key: K, allowed: readonly Stroke[K][]) => {
		const v = s[key];
		if (v === undefined) return;
		if (!allowed.includes(v)) throw new OpError(`${at}.${key}: expected one of ${allowed.join(", ")}`);
		out[key] = v;
	};
	pick("align", ["center", "inside", "outside"]);
	pick("join", ["miter", "round", "bevel"]);
	pick("cap", ["butt", "round", "square"]);
	pick("style", ["solid", "dashed", "custom"]);
	if (s.wobble !== undefined) {
		if (typeof s.wobble !== "number" || !(s.wobble >= 0)) throw new OpError(`${at}.wobble: expected how far the line wanders in px, such as 1.5`);
		out.wobble = Math.min(10, s.wobble);
	}
	if (s.dash !== undefined) {
		if (!Array.isArray(s.dash) || s.dash.some((v) => typeof v !== "number" || !(v >= 0))) throw new OpError(`${at}.dash: expected a list of lengths, such as [4, 2]`);
		out.dash = s.dash.slice(0, 16);
		if (!out.style) out.style = s.dash.length > 2 ? "custom" : "dashed";
	}
	const sides = (s as { sides?: unknown }).sides;
	if (s.widths !== undefined || sides !== undefined) {
		const width = s.width ?? 1;
		if (s.widths !== undefined && (!Array.isArray(s.widths) || s.widths.length !== 4 || s.widths.some((v) => typeof v !== "number" || !(v >= 0)))) throw new OpError(`${at}.widths: expected four weights, top, right, bottom, left, such as [0, 0, 1, 0]`);
		if (s.widths === undefined && (!Array.isArray(sides) || !sides.length || sides.some((v) => !(SIDES as readonly unknown[]).includes(v)))) throw new OpError(`${at}.sides: expected a list of ${SIDES.join(", ")}`);
		const drawn: Stroke = { color: s.color ?? "#000000", opacity: 1, width, visible: true };
		setSideWeights(drawn, s.widths ? ([...s.widths] as Weights) : (SIDES.map((side) => ((sides as unknown[]).includes(side) ? width : 0)) as Weights));
		out.width = drawn.width;
		if (drawn.widths) out.widths = drawn.widths;
	}
	return out;
}
