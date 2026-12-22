export type NodeType = "page" | "frame" | "group" | "rect" | "ellipse" | "polygon" | "path" | "line" | "text" | "icon";

export interface SolidPaint {
	type: "solid";
	/** #rrggbb */
	color: string;
	/** 0..1 */
	opacity: number;
	visible: boolean;
}

/** fill covers the shape; fit shows all of the image; crop places it where crop says. */
export type ImageScaleMode = "fill" | "fit" | "crop";

/** An image from the vault, drawn inside the layer's shape. */
export interface ImagePaint {
	type: "image";
	/** Vault path of the image file. */
	path: string;
	/** fill crops to cover the shape; fit shows the whole image. */
	mode: ImageScaleMode;
	/** Crop mode: where the whole image sits, as fractions of the layer's width and height; the shape shows the part inside it. */
	crop?: { x: number; y: number; width: number; height: number };
	opacity: number;
	visible: boolean;
}

export interface GradientStop {
	/** Where the colour sits along the gradient, 0..1. */
	offset: number;
	color: string;
	opacity: number;
}

/** linear runs along a direction; radial spreads from the centre; angular sweeps around it. */
export type GradientKind = "linear" | "radial" | "angular";

export interface GradientPaint {
	type: "gradient";
	kind: GradientKind;
	/** At least two stops, in offset order. */
	stops: GradientStop[];
	/** Degrees. Linear: the direction it runs, 0 up and 90 right. Angular: where the sweep starts. */
	angle: number;
	opacity: number;
	visible: boolean;
}

/**
 * A fill drawn by a small graphics program: a built-in one, or a .glsl
 * file in the vault. Colours and params feed the program's inputs.
 */
export interface ShaderPaint {
	type: "shader";
	/** A built-in shader's id, such as "mesh", or the vault path of a .glsl file. */
	shader: string;
	/** Up to four colours, as #rrggbb. */
	colors: string[];
	/** Named inputs, such as scale, speed, seed and cycle, plus any the file declares. */
	params: Record<string, number>;
	/** loop repeats; once plays one cycle and then rests on its last frame. Default loop. */
	play?: ShaderPlay;
	opacity: number;
	visible: boolean;
}

export type ShaderPlay = "loop" | "once";

export type Paint = SolidPaint | ImagePaint | GradientPaint | ShaderPaint;

export type BlendMode =
	| "normal"
	| "multiply"
	| "screen"
	| "overlay"
	| "darken"
	| "lighten"
	| "color-dodge"
	| "color-burn"
	| "hard-light"
	| "soft-light"
	| "difference"
	| "exclusion"
	| "hue"
	| "saturation"
	| "color"
	| "luminosity";

export const BLEND_MODES: BlendMode[] = ["normal", "multiply", "screen", "overlay", "darken", "lighten", "color-dodge", "color-burn", "hard-light", "soft-light", "difference", "exclusion", "hue", "saturation", "color", "luminosity"];

/** How a boolean group combines its children's shapes into one. */
export type BooleanOp = "union" | "subtract" | "intersect" | "exclude";

export const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"];

export interface Stroke {
	color: string;
	opacity: number;
	width: number;
	visible: boolean;
}

export interface DropShadow {
	type: "drop-shadow";
	color: string;
	opacity: number;
	x: number;
	y: number;
	blur: number;
	/** Grows (or, below 0, shrinks) the shadow's shape before blurring. Default 0. */
	spread?: number;
	/** false cuts the shadow away under the layer, so it doesn't show through see-through fills. Default true. */
	showBehind?: boolean;
	visible: boolean;
}

/** A shadow cast inside the layer's shape, as if its edges were raised. */
export interface InnerShadow {
	type: "inner-shadow";
	color: string;
	opacity: number;
	x: number;
	y: number;
	blur: number;
	spread?: number;
	visible: boolean;
}

/** Blurs what is behind the layer, inside its shape. */
export interface BackgroundBlur {
	type: "background-blur";
	radius: number;
	visible: boolean;
}

export interface LayerBlur {
	type: "layer-blur";
	radius: number;
	visible: boolean;
}

/**
 * A shader program run on the layer: a layer effect reworks the drawn layer
 * (children included); a backdrop effect, whose program reads the backdrop,
 * reworks what is behind the layer inside its shape, under its own paint.
 */
export interface ShaderEffect {
	type: "shader";
	/** A built-in effect's id, such as "metal", or the vault path of a .glsl file. */
	shader: string;
	colors: string[];
	params: Record<string, number>;
	play?: ShaderPlay;
	visible: boolean;
}

export type Effect = DropShadow | InnerShadow | LayerBlur | BackgroundBlur | ShaderEffect;

export type TextAlign = "left" | "center" | "right";
/** width: grows horizontally; height: fixed width, grows vertically; fixed: both fixed. */
export type TextResize = "width" | "height" | "fixed";

export interface TextStyle {
	fontFamily: string;
	fontSize: number;
	fontWeight: number;
	/** Line height in px; null means automatic (1.2 × size). */
	lineHeight: number | null;
	letterSpacing: number;
	align: TextAlign;
}

export type LineCap = "none" | "arrow";

/**
 * One point of a path, in the layer's own space. in and out are its curve
 * handles, as offsets from the point; a point without them is a corner.
 */
export interface PathPoint {
	x: number;
	y: number;
	in?: { x: number; y: number };
	out?: { x: number; y: number };
}

/** grid places children in rows of equal columns. */
export type LayoutDirection = "horizontal" | "vertical" | "grid";
export type LayoutAlign = "start" | "center" | "end";
export type LayoutJustify = LayoutAlign | "space-between" | "space-around";

/** Stacks a frame's children in a row or column. */
export interface AutoLayout {
	direction: LayoutDirection;
	gap: number;
	padding: { top: number; right: number; bottom: number; left: number };
	/** Placement along the direction. */
	justify: LayoutJustify;
	/** Placement across the direction. In a grid: vertical placement inside each cell, with justify horizontal. */
	align: LayoutAlign;
	/** Grid only: how many columns; default 2. */
	columns?: number;
	/** Grid only: space between rows; default the gap. */
	rowGap?: number;
}

/** fixed keeps the size; hug fits the content; fill takes the space left in an auto-layout parent. */
export type SizingMode = "fixed" | "hug" | "fill";

export type HConstraint = "left" | "right" | "left-right" | "center" | "scale";
export type VConstraint = "top" | "bottom" | "top-bottom" | "center" | "scale";

/**
 * One layer. Position is relative to the parent; the local transform is
 * translate(x, y) then rotate(rotation) around the layer's own origin.
 */
/** Where a text layer's words come from: link text such as "Copy#Hero" or "Copy#^tagline", or a property of the note. */
export interface TextFrom {
	link: string;
	property?: string;
}

/** How a prototype moves from one frame to the next. */
export type Transition = "instant" | "dissolve" | "slide" | "push";

/**
 * What happens when the layer is clicked while the design plays: go to a
 * frame on the same page, go back, or open a note or web address.
 */
export interface Interaction {
	action: "navigate" | "back" | "open";
	/** navigate: the frame's id. open: link text of a note, or a web address. */
	target?: string;
	/** navigate and back: how the frames change. Default dissolve. */
	transition?: Transition;
}

/** A named text style or set of effects that layers share: change it once and they all follow. */
export interface SharedStyle {
	id: string;
	name: string;
	kind: "text" | "effect";
	text?: TextStyle;
	effects?: Effect[];
}

export interface DNode {
	id: string;
	type: NodeType;
	name: string;
	parent: string | null;
	children: string[];
	x: number;
	y: number;
	width: number;
	height: number;
	/** Degrees, clockwise. */
	rotation: number;
	visible: boolean;
	locked: boolean;
	opacity: number;
	/** How the layer mixes with what is under it; default normal. */
	blendMode?: BlendMode;
	/** This layer masks the layers above it in the same parent: they show only where it is opaque. It isn't drawn itself. */
	isMask?: boolean;
	/** Groups only: combine the children's shapes into one, drawn with the group's own fills and strokes. */
	booleanOp?: BooleanOp;
	fills: Paint[];
	strokes: Stroke[];
	effects: Effect[];
	cornerRadius: number;
	clipsContent?: boolean;
	text?: string;
	textStyle?: TextStyle;
	textResize?: TextResize;
	/** Frames only: stack children automatically. */
	layout?: AutoLayout | null;
	/** How width (h) and height (v) are decided inside or by auto layout. Default fixed. */
	sizing?: { h: SizingMode; v: SizingMode };
	/** Keeps a child of an auto-layout frame out of the flow, placed freely. */
	absolute?: boolean;
	/** How a child of a normal frame follows when the frame is resized. Default left and top. */
	constraints?: { h: HConstraint; v: VConstraint };
	/** Frames only: this frame is a main component that instances copy. */
	isComponent?: boolean;
	/** Frames only: holds variants of one component. */
	isComponentSet?: boolean;
	/** Instance roots: the main component they copy. */
	instanceOf?: string;
	/** Nodes in an instance: the node of the main component they mirror. */
	sourceId?: string;
	/** Nodes in an instance: properties changed here, which the main no longer updates. */
	overrides?: string[];
	/** Pages only (the first page): the file's variables. */
	variables?: VariableCollection[];
	/** Property paths (like "fills.0.color") that take their value from a variable id. */
	bindings?: Record<string, string>;
	/** Frames and pages: which mode of each collection applies inside. */
	modes?: Record<string, string>;
	/** A link to a note or other file, as link text such as "Folder/Note" or "Note#Heading". */
	link?: string;
	/** Pages only (the first page): the file's shared text and effect styles. */
	styles?: SharedStyle[];
	/** Text layers: the shared text style they use. */
	textStyleId?: string;
	/** The shared effect style the layer uses. */
	effectStyleId?: string;
	/** Prototypes: what clicking this layer does while the design plays. */
	interaction?: Interaction;
	/** Text layers: their words come from a note (a section, a block or a property) and follow it as it changes. */
	textFrom?: TextFrom;
	/** Polygons and stars: how many corners (or star points). */
	pointCount?: number;
	/** Stars: the inner corners' distance from the centre, from 0 to 1; 0 or none is a plain polygon. */
	innerRadius?: number;
	/** Lines: an arrowhead at either end. */
	lineStart?: LineCap;
	lineEnd?: LineCap;
	/** Rectangles and frames: top-left, top-right, bottom-right, bottom-left radii; when set, used instead of cornerRadius. */
	cornerRadii?: [number, number, number, number];
	/** Ellipses: where the arc starts (degrees, clockwise from 3 o'clock), how far it goes (360 is whole), and the hole's size (0 to 1). */
	arcStart?: number;
	arcSweep?: number;
	arcInner?: number;
	/** Paths: their points, stretched to the layer's size, and whether the last joins the first. */
	points?: PathPoint[];
	closed?: boolean;
	/** Icons: the icon's name in its set, such as "heart". Drawn in the first fill's colour. */
	icon?: string;
	/** Icons: the set the icon comes from; default lucide. */
	iconSet?: string;
	/** Icons: stroke weight in the icon's own units (24 across for most sets); default the set's own. */
	iconStroke?: number;
}

export interface VariableMode {
	id: string;
	name: string;
}

export type VariableType = "color" | "number";

export interface Variable {
	id: string;
	name: string;
	type: VariableType;
	/** Value per mode id: #rrggbb for colours. */
	values: Record<string, string | number>;
}

/** Named values with one column per mode, such as Light and Dark. */
export interface VariableCollection {
	id: string;
	name: string;
	modes: VariableMode[];
	variables: Variable[];
}

export interface DesignFile {
	format: "design-canvas";
	version: 1;
	pages: string[];
	nodes: Record<string, DNode>;
}

export const CONTAINER_TYPES: ReadonlySet<NodeType> = new Set<NodeType>(["page", "frame", "group"]);

export function isContainer(node: DNode): boolean {
	return CONTAINER_TYPES.has(node.type);
}
