import { type Doc, type Transaction, makeNode, newId } from "./document";
import type { AutoLayout, DNode, NodeType, Stroke, TextStyle, Variable, VariableCollection } from "./types";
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
	section: ["#f5f5f7", "#f8fce8", "#ffffff"],
	"section-line": ["#e4e4ea", "#dfe9b4", "#1c2b57"],
	chip: ["#e9e9ed", "#ecf6c4", "#dfe7f5"],
	"chip-strong": ["#2a2a2e", "#232b16", "#1c2b57"],
	"on-chip": ["#ffffff", "#d9f56a", "#ffffff"],
} satisfies Record<string, [string, string, string]>;

/** The wireframe blocks' own tokens. Each mode is a style, chosen apart from the look, down to how their outlines are drawn. */
export const BLOCK_TOKENS = "Blocks";
export const BLOCK_STYLES = ["Muted", "Paper", "Bright"] as const;

/** The handwriting Paper is written in, which comes with the plugin. */
export const HAND_FONT = "Patrick Hand";

/** Each token's colour in the styles, in order. Muted is one blue, from pale to deep. */
const BLOCK_COLORS = {
	"block-ground": ["#ffffff", "#ffffff", "#ffffff"],
	"block-soft": ["#eff4fa", "#ffffff", "#f3f0ff"],
	"block-rim": ["#d3e0ef", "#e8e8e6", "#d9d1ff"],
	"block-ink": ["#1f3553", "#1f1f1e", "#2a2350"],
	"block-word": ["#a2b8d3", "#5f5f5c", "#b3a9dc"],
	"block-main": ["#3d6699", "#1f1f1e", "#7c5cff"],
	"block-warm": ["#86a6cc", "#ffffff", "#ff8a65"],
	"block-sun": ["#c3d6eb", "#ffffff", "#ffc94d"],
	"block-fresh": ["#a5bedb", "#e8e8e6", "#58c9a6"],
	/** A picture's darker hill, and a screen's border. */
	"block-hill": ["#6588b3", "#a09f9a", "#7c5cff"],
	"block-edge": ["#c6d6e8", "#1f1f1e", "#d9d1ff"],
} satisfies Record<string, [string, string, string]>;

/** What Muted and Paper were at first; a design that still has these gets the new ones. */
const BLOCKS_BEFORE: Record<string, (string | number)[]> = {
	"block-ground": ["#ffffff", "#fefefc"],
	"block-soft": ["#f3f1ed", "#f4f4f1"],
	"block-rim": ["#ddd8d0", "#dcdbd6"],
	"block-ink": ["#3a3a42", "#1f1f1e"],
	"block-word": ["#b4aea5", "#8d8c88"],
	"block-main": ["#5f7186", "#1f1f1e"],
	"block-warm": ["#d0a898", "#fefefc"],
	"block-sun": ["#dcc794", "#e8e7e2"],
	"block-fresh": ["#a3b8a6", "#c6c5c0"],
	"block-hill": ["#7f91a3", "#a09f9a"],
	"block-edge": ["#ddd8d0", "#1f1f1e"],
	"block-wobble": [0, 1.4],
};

/** Each number in the styles, in order: corners, and the pen outlines are drawn with, which only Paper has. */
const BLOCK_NUMBERS = {
	"radius-block": [22, 14, 22],
	"radius-word": [99, 99, 99],
	"block-pen": [0, 2.5, 0],
	"block-wobble": [0, 0.5, 0],
} satisfies Record<string, [number, number, number]>;

export type BlockToken = keyof typeof BLOCK_COLORS;
export type KitToken = keyof typeof COLORS | BlockToken;

const isBlockToken = (name: string): boolean => name in BLOCK_COLORS || name in BLOCK_NUMBERS;

/** Each corner's roundness in the looks, in order. */
const CORNERS = {
	radius: [16, 16, 0],
	"radius-tile": [10, 10, 0],
	"radius-chip": [7, 7, 0],
} satisfies Record<string, [number, number, number]>;

export type CornerToken = keyof typeof CORNERS | keyof typeof BLOCK_NUMBERS;

/** A colour as the first look has it, for a layer whose token is gone. */
export const plainColor = (token: KitToken): string => ({ ...COLORS, ...BLOCK_COLORS })[token][0];

/** The design's kit tokens, if it has any yet. */
export function kitCollection(doc: Doc): VariableCollection | null {
	return collections(doc).find((c) => c.name === KIT_TOKENS) ?? null;
}

/** The design's block tokens, if it has any yet. */
export function blockCollection(doc: Doc): VariableCollection | null {
	return collections(doc).find((c) => c.name === BLOCK_TOKENS) ?? null;
}

interface TokenSet {
	name: string;
	modes: readonly string[];
	colors: Record<string, string[]>;
	numbers: Record<string, number[]>;
}
const KIT_SET: TokenSet = { name: KIT_TOKENS, modes: LOOKS, colors: COLORS, numbers: CORNERS };
const BLOCK_SET: TokenSet = { name: BLOCK_TOKENS, modes: BLOCK_STYLES, colors: BLOCK_COLORS, numbers: BLOCK_NUMBERS };

/** Every token of a set with its values in a collection's modes, matched by name. */
function variablesOf(set: TokenSet, modes: VariableCollection["modes"]): Variable[] {
	const at = (name: string) => Math.max(0, set.modes.indexOf(name));
	const make = (type: Variable["type"]) => ([name, values]: [string, (string | number)[]]): Variable => ({ id: newId(), name, type, values: Object.fromEntries(modes.map((m) => [m.id, values[at(m.name)]])) });
	return [...Object.entries(set.colors).map(make("color")), ...Object.entries(set.numbers).map(make("number"))];
}

/** Adds a set of tokens to the design the first time a piece needs them, and later ones it doesn't have yet. */
function ensureSet(tx: Transaction, set: TokenSet): VariableCollection {
	const had = collections(tx.doc).find((c) => c.name === set.name);
	const holder = variableHolder(tx.doc) as DNode;
	if (had) {
		const names = new Set(had.variables.map((v) => v.name));
		const missing = variablesOf(set, had.modes).filter((v) => !names.has(v.name));
		if (!missing.length) return had;
		const next = { ...had, variables: [...had.variables, ...missing] };
		tx.update(holder.id, { variables: (holder.variables ?? []).map((c) => (c.id === had.id ? next : c)) });
		return next;
	}
	const modes = set.modes.map((name) => ({ id: newId(), name }));
	const made: VariableCollection = { id: newId(), name: set.name, modes, variables: variablesOf(set, modes) };
	tx.update(holder.id, { variables: [...(holder.variables ?? []), made] });
	return made;
}

export const ensureKit = (tx: Transaction): VariableCollection => ensureSet(tx, KIT_SET);

export function ensureBlocks(tx: Transaction): VariableCollection {
	const c = ensureSet(tx, BLOCK_SET);
	const now: Record<string, (string | number)[]> = { ...BLOCK_COLORS, ...BLOCK_NUMBERS };
	let stale = false;
	const variables = c.variables.map((v) => {
		const values = { ...v.values };
		c.modes.forEach((m) => {
			const i = (BLOCK_STYLES as readonly string[]).indexOf(m.name);
			const was = BLOCKS_BEFORE[v.name]?.[i];
			if (was === undefined || values[m.id] !== was || was === now[v.name][i]) return;
			values[m.id] = now[v.name][i];
			stale = true;
		});
		return { ...v, values };
	});
	if (!stale) return c;
	const next = { ...c, variables };
	const holder = variableHolder(tx.doc) as DNode;
	tx.update(holder.id, { variables: (holder.variables ?? []).map((x) => (x.id === c.id ? next : x)) });
	return next;
}

/** The tokens a piece needs: the blocks' own only when it has any. */
export function tokensFor(tx: Transaction, part: Part): Variable[] {
	const block = (p: Part): boolean => Object.values(p.bind).some(isBlockToken) || p.kids.some(block);
	const kit = ensureKit(tx).variables.filter((v) => !isBlockToken(v.name));
	return block(part) ? [...kit, ...ensureBlocks(tx).variables] : kit;
}

/** The kit tokens some layers use, by id, so they can be found by name in another design. */
export function kitNames(doc: Doc, nodes: Iterable<DNode>): Record<string, string> | undefined {
	const names = new Map([...(kitCollection(doc)?.variables ?? []), ...(blockCollection(doc)?.variables ?? [])].map((v) => [v.id, v.name]));
	const out: Record<string, string> = {};
	for (const n of nodes) for (const id of Object.values(n.bindings ?? {})) if (names.has(id)) out[id] = names.get(id) as string;
	return Object.keys(out).length ? out : undefined;
}

/** Ties pasted layers to this design's kit tokens of the same names. */
export function adoptKit(tx: Transaction, nodes: Record<string, DNode>, names: Record<string, string>): void {
	const own = new Map(ensureKit(tx).variables.map((v) => [v.name, v.id]));
	if (Object.values(names).some(isBlockToken)) for (const v of ensureBlocks(tx).variables) own.set(v.name, v.id);
	for (const n of Object.values(nodes)) for (const [path, id] of Object.entries(n.bindings ?? {})) if (names[id] && own.has(names[id])) (n.bindings as Record<string, string>)[path] = own.get(names[id]) as string;
}

/** The look a page's pieces take. */
export function lookOf(doc: Doc, pageId: string): string {
	const c = kitCollection(doc);
	const m = c && doc.get(pageId)?.modes?.[c.id];
	return c?.modes.find((x) => x.id === m)?.name ?? c?.modes[0]?.name ?? LOOKS[0];
}

/** The style a page's wireframe blocks take. */
export function blockStyleOf(doc: Doc, pageId: string): string {
	const c = blockCollection(doc);
	const m = c && doc.get(pageId)?.modes?.[c.id];
	return c?.modes.find((x) => x.id === m)?.name ?? c?.modes[0]?.name ?? BLOCK_STYLES[0];
}

/** The look and the block style of a page as one name, for pictures of the kit's pieces. */
export const skinOf = (doc: Doc, pageId: string): string => `${lookOf(doc, pageId)}|${blockStyleOf(doc, pageId)}`;

/**
 * The stroke a filled block has, and its tokens: nothing to see until a style
 * gives it a pen. A word is outlined in its own colour, which leaves it a
 * marker stroke; the rest in ink.
 */
export function penOf(n: Pick<DNode, "type" | "name" | "kitPart">, fill: string): { stroke: Stroke; bind: Record<string, KitToken | CornerToken> } | null {
	if (!(fill in BLOCK_COLORS) || !["rect", "ellipse", "frame"].includes(n.type) || ["Eye", "Smile", "Handle"].includes(n.name) || n.kitPart === "key") return null;
	const color = n.name === "Word" ? (fill as BlockToken) : "block-ink";
	return { stroke: { color: plainColor(color), opacity: 1, width: 0, visible: true, align: "inside", wobble: 0 }, bind: { "strokes.0.color": color, "strokes.0.width": "block-pen", "strokes.0.wobble": "block-wobble" } };
}

/**
 * Brings blocks from before they had styles up to date: ties them to the
 * blocks' own tokens and gives them their strokes.
 */
export function renewBlocks(tx: Transaction, ids: Iterable<string>): void {
	const old = new Map((kitCollection(tx.doc)?.variables ?? []).filter((v) => isBlockToken(v.name)).map((v) => [v.id, v.name]));
	if (!old.size) return;
	const own = new Map(ensureBlocks(tx).variables.map((v) => [v.name, v.id]));
	for (const id of ids) {
		const n = tx.doc.get(id);
		const uses = Object.entries(n?.bindings ?? {}).filter(([, v]) => old.has(v));
		if (!n || !uses.length) continue;
		tx.mutate(id, (x) => {
			const names: Record<string, string> = Object.fromEntries(uses.map(([path, v]) => [path, old.get(v) as string]));
			// A screen's border was the pale tint, and has its own colour now.
			if (names["strokes.0.color"] && x.strokes[0]) {
				names["strokes.0.color"] = "block-edge";
				names["strokes.0.wobble"] = "block-wobble";
				x.strokes[0].wobble = 0;
			}
			if (x.name.endsWith(" hill") && names["fills.0.color"] === "block-main") names["fills.0.color"] = "block-hill";
			const pen = x.strokes.length ? null : penOf(x, names["fills.0.color"] ?? "");
			if (pen) {
				x.strokes = [pen.stroke];
				Object.assign(names, pen.bind);
			}
			x.bindings = { ...x.bindings, ...Object.fromEntries(Object.entries(names).map(([path, name]) => [path, own.get(name) as string])) };
		});
	}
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
		if (look.stroke in BLOCK_COLORS) {
			p.strokes[0].wobble = 0;
			bind["strokes.0.wobble"] = "block-wobble";
		}
	}
	if (look.topOnly && p.strokes?.[0]) p.strokes[0].widths = [look.weight ?? 1, 0, 0, 0];
	if (look.corners) {
		p.cornerRadius = { ...CORNERS, ...BLOCK_NUMBERS }[look.corners][0];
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
export function layersOf(p: Part, tokens: Variable[]): DNode[] {
	const bindings: Record<string, string> = {};
	const pen = p.props.strokes?.length ? null : penOf({ type: p.type, name: p.props.name ?? "", kitPart: p.props.kitPart }, p.bind["fills.0.color"] ?? "");
	if (pen) p = { ...p, props: { ...p.props, strokes: [pen.stroke] }, bind: { ...p.bind, ...pen.bind } };
	for (const [path, token] of Object.entries(p.bind)) {
		const v = tokens.find((x) => x.name === token);
		if (v) bindings[path] = v.id;
	}
	const root = makeNode(p.type, structuredClone(p.props));
	// Without its token (deleted from the design) a colour is the first look's.
	for (const [path, token] of Object.entries(p.bind)) {
		if (!(token in COLORS || token in BLOCK_COLORS)) continue;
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
