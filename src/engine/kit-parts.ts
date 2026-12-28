import { type Doc, type Transaction, makeNode, newId } from "./document";
import type { AutoLayout, DNode, NodeType, TextStyle, Variable, VariableCollection } from "./types";
import { collections, variableHolder } from "./variables";

/**
 * What the flow kit's pieces are built with: the "Flow kit" tokens their
 * colours and corners come from, so a look is a token mode, and the parts
 * that become ordinary layers.
 */

export const KIT_TOKENS = "Flow kit";
export const LOOKS = ["Ink", "Citrus", "Navy"] as const;

/** Each token's colour in the looks, in order. */
const COLORS = {
	ground: ["#ffffff", "#ffffff", "#ffffff"],
	ink: ["#17171c", "#1c2410", "#14213d"],
	muted: ["#6b6b76", "#66705a", "#5c6985"],
	line: ["#17171c", "#1c2410", "#14213d"],
	accent: ["#17171c", "#d4f34a", "#14213d"],
	"on-accent": ["#ffffff", "#1c2410", "#ffffff"],
	tint: ["#ece9ff", "#f1fbd0", "#e3e9f7"],
	connector: ["#7c5cff", "#7f9a1a", "#4c74c9"],
	hairline: ["#e4e4ea", "#dde3d0", "#d5dcea"],
	question: ["#fff1cc", "#fff1cc", "#fff1cc"],
	"question-ink": ["#5c4300", "#5c4300", "#5c4300"],
	spacing: ["#e5484d", "#e5484d", "#e5484d"],
	"wire-ground": ["#ffffff", "#ffffff", "#ffffff"],
	"wire-fill": ["#ececf1", "#eaeee0", "#e6eaf3"],
	"wire-line": ["#b9b9c6", "#b3bba1", "#a9b4cc"],
	"wire-ink": ["#3a3a45", "#3a4429", "#2c3a58"],
	"wire-strong": ["#4a4a57", "#465233", "#33456b"],
	"block-ground": ["#ffffff", "#ffffff", "#ffffff"],
	"block-soft": ["#f3f0ff", "#f5fadc", "#ecf2fd"],
	"block-rim": ["#d9d1ff", "#dcec9c", "#c6d6f7"],
	"block-ink": ["#2a2350", "#2b3516", "#14213d"],
	"block-word": ["#b3a9dc", "#b3c083", "#9db0d6"],
	"block-main": ["#7c5cff", "#86ab12", "#3566d6"],
	"block-warm": ["#ff8a65", "#ff9142", "#ee6c5c"],
	"block-sun": ["#ffc94d", "#ffd23f", "#f5c451"],
	"block-fresh": ["#58c9a6", "#3fae7c", "#6bb8e8"],
	section: ["#f5f5f7", "#f8fce8", "#ffffff"],
	"section-line": ["#e4e4ea", "#dfe9b4", "#1c2b57"],
	chip: ["#e9e9ed", "#ecf6c4", "#dfe7f5"],
	"chip-strong": ["#2a2a2e", "#232b16", "#1c2b57"],
	"on-chip": ["#ffffff", "#d9f56a", "#ffffff"],
} satisfies Record<string, [string, string, string]>;

export type KitToken = keyof typeof COLORS;

/** Each corner's roundness in the looks, in order. */
const CORNERS = {
	radius: [16, 16, 0],
	"radius-tile": [10, 10, 0],
	"radius-chip": [7, 7, 0],
	"radius-block": [22, 22, 6],
	"radius-word": [99, 99, 3],
} satisfies Record<string, [number, number, number]>;

export type CornerToken = keyof typeof CORNERS;

/** A colour as the first look has it, for a layer whose token is gone. */
export const plainColor = (token: KitToken): string => COLORS[token][0];

/** The design's kit tokens, if it has any yet. */
export function kitCollection(doc: Doc): VariableCollection | null {
	return collections(doc).find((c) => c.name === KIT_TOKENS) ?? null;
}

/** Every token with its values in a set's modes, matched by name. */
function kitVariables(modes: VariableCollection["modes"]): Variable[] {
	const at = (name: string) => Math.max(0, LOOKS.findIndex((l) => l === name));
	const make = (type: Variable["type"]) => ([name, values]: [string, (string | number)[]]): Variable => ({ id: newId(), name, type, values: Object.fromEntries(modes.map((m) => [m.id, values[at(m.name)]])) });
	return [...Object.entries(COLORS).map(make("color")), ...Object.entries(CORNERS).map(make("number"))];
}

/** Adds the kit's tokens to the design the first time a piece needs them, and later ones it doesn't have yet. */
export function ensureKit(tx: Transaction): VariableCollection {
	const had = kitCollection(tx.doc);
	const holder = variableHolder(tx.doc) as DNode;
	if (had) {
		const names = new Set(had.variables.map((v) => v.name));
		const missing = kitVariables(had.modes).filter((v) => !names.has(v.name));
		if (!missing.length) return had;
		const next = { ...had, variables: [...had.variables, ...missing] };
		tx.update(holder.id, { variables: (holder.variables ?? []).map((c) => (c.id === had.id ? next : c)) });
		return next;
	}
	const modes = LOOKS.map((name) => ({ id: newId(), name }));
	const made: VariableCollection = { id: newId(), name: KIT_TOKENS, modes, variables: kitVariables(modes) };
	tx.update(holder.id, { variables: [...(holder.variables ?? []), made] });
	return made;
}

/** The kit tokens some layers use, by id, so they can be found by name in another design. */
export function kitNames(doc: Doc, nodes: Iterable<DNode>): Record<string, string> | undefined {
	const names = new Map(kitCollection(doc)?.variables.map((v) => [v.id, v.name]));
	const out: Record<string, string> = {};
	for (const n of nodes) for (const id of Object.values(n.bindings ?? {})) if (names.has(id)) out[id] = names.get(id) as string;
	return Object.keys(out).length ? out : undefined;
}

/** Ties pasted layers to this design's kit tokens of the same names. */
export function adoptKit(tx: Transaction, nodes: Record<string, DNode>, names: Record<string, string>): void {
	const own = new Map(ensureKit(tx).variables.map((v) => [v.name, v.id]));
	for (const n of Object.values(nodes)) for (const [path, id] of Object.entries(n.bindings ?? {})) if (names[id] && own.has(names[id])) (n.bindings as Record<string, string>)[path] = own.get(names[id]) as string;
}

/** The look a page's pieces take. */
export function lookOf(doc: Doc, pageId: string): string {
	const c = kitCollection(doc);
	const m = c && doc.get(pageId)?.modes?.[c.id];
	return c?.modes.find((x) => x.id === m)?.name ?? c?.modes[0]?.name ?? LOOKS[0];
}

// ------------------------------------------------------------- building

/** A layer being put together: its settings, tokens by property path, and what is in it. */
export interface Part {
	type: NodeType;
	props: Partial<DNode>;
	bind: Record<string, KitToken | CornerToken>;
	kids: Part[];
}

export const paint = (opacity = 1) => ({ type: "solid" as const, color: "#ffffff", opacity, visible: true });
export const pad = (v: number, h = v): AutoLayout["padding"] => ({ top: v, right: h, bottom: v, left: h });
export const stack = (o: Partial<AutoLayout> = {}): AutoLayout => ({ direction: "vertical", gap: 8, padding: pad(0), justify: "start", align: "start", ...o });
export const row = (o: Partial<AutoLayout> = {}): AutoLayout => stack({ direction: "horizontal", align: "center", ...o });
export const FILL_HUG = { h: "fill", v: "hug" } as const;
export const HUG = { h: "hug", v: "hug" } as const;

export interface Look {
	fill?: KitToken;
	stroke?: KitToken;
	/** The stroke's weight; 1 when left out. */
	weight?: number;
	dashed?: boolean;
	/** Drawn along the top only. */
	topOnly?: boolean;
	/** Corners that change with the look. */
	corners?: CornerToken;
}

export function shape(type: NodeType, props: Partial<DNode>, look: Look = {}, kids: Part[] = []): Part {
	const bind: Part["bind"] = {};
	const p: Partial<DNode> = { fills: [], ...(type === "frame" ? { clipsContent: false } : {}), ...props };
	if (look.fill) {
		p.fills = [paint()];
		bind["fills.0.color"] = look.fill;
	}
	if (look.stroke) {
		p.strokes = [{ color: "#000000", opacity: 1, width: look.weight ?? 1, visible: true, align: "inside", ...(look.dashed ? { style: "dashed" as const, dash: [6, 5] } : {}) }];
		bind["strokes.0.color"] = look.stroke;
	}
	if (look.topOnly && p.strokes?.[0]) p.strokes[0].widths = [look.weight ?? 1, 0, 0, 0];
	if (look.corners) {
		p.cornerRadius = CORNERS[look.corners][0];
		bind.cornerRadius = look.corners;
	}
	return { type, props: p, bind, kids };
}

export const box = (props: Partial<DNode>, look: Look = {}, kids: Part[] = []) => shape("frame", props, look, kids);

export function words(text: string, color: KitToken, style: Partial<TextStyle> = {}, props: Partial<DNode> = {}): Part {
	const size = style.fontSize ?? 14;
	return {
		type: "text",
		props: {
			text,
			name: "Text",
			textResize: "height",
			sizing: FILL_HUG,
			textStyle: { fontFamily: "Inter", fontSize: size, fontWeight: 400, lineHeight: Math.round(size * 1.4), letterSpacing: 0, align: "left", ...style },
			fills: [paint()],
			...props,
		},
		bind: { "fills.0.color": color },
		kids: [],
	};
}

export const label = (text: string, color: KitToken, style: Partial<TextStyle> = {}) => words(text, color, { fontWeight: 500, align: "center", ...style }, { name: "Label", kitPart: "label" });
export const picture = (icon: string, color: KitToken, size = 16): Part => ({ type: "icon", props: { name: "Icon", icon, width: size, height: size, fills: [paint()], kitPart: "icon" }, bind: { "fills.0.color": color }, kids: [] });

/** Turns parts into layers, the outermost first, with their tokens bound. */
export function layersOf(p: Part, tokens: VariableCollection): DNode[] {
	const bindings: Record<string, string> = {};
	for (const [path, token] of Object.entries(p.bind)) {
		const v = tokens.variables.find((x) => x.name === token);
		if (v) bindings[path] = v.id;
	}
	const root = makeNode(p.type, structuredClone(p.props));
	// Without its token (deleted from the design) a colour is the first look's.
	for (const [path, token] of Object.entries(p.bind)) {
		if (!(token in COLORS)) continue;
		const target = path.startsWith("fills") ? root.fills[0] : root.strokes[0];
		if (target && "color" in target) target.color = plainColor(token as KitToken);
	}
	if (Object.keys(bindings).length) root.bindings = bindings;
	const out = [root];
	for (const k of p.kids) {
		const kid = layersOf(k, tokens);
		kid[0].parent = root.id;
		root.children.push(kid[0].id);
		out.push(...kid);
	}
	return out;
}

/** A square with an icon in it, in colours that stay the same in every look. */
export function tile(name: string, icon: string, color: string, ink: string, size: number, props: Partial<DNode> = {}, look: Look = {}): Part {
	const p = box({ name, width: size, height: size, layout: row({ justify: "center" }), sizing: { h: "fixed", v: "fixed" }, ...props }, look, [picture(icon, "ground", Math.round(size * 0.55))]);
	p.props.fills = [{ ...paint(), color }];
	p.kids[0].bind = {};
	p.kids[0].props.fills = [{ ...paint(), color: ink }];
	return p;
}
