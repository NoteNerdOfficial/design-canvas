export type NodeType = "page" | "frame" | "group" | "rect" | "ellipse" | "polygon" | "path" | "line" | "text" | "icon";

export interface SolidPaint {
	type: "solid";
	/** #rrggbb */
	color: string;
	/** 0..1 */
	opacity: number;
	visible: boolean;
}

/** fill covers the shape; fit shows all of the image; crop places it where crop says; tile repeats it at its own size times scale. */
export type ImageScaleMode = "fill" | "fit" | "crop" | "tile";

/** An image from the vault, drawn inside the layer's shape. */
export interface ImagePaint {
	type: "image";
	/** Vault path of the image file. */
	path: string;
	/** fill crops to cover the shape; fit shows the whole image. */
	mode: ImageScaleMode;
	/** Crop mode: where the whole image sits, as fractions of the layer's width and height; the shape shows the part inside it. */
	crop?: { x: number; y: number; width: number; height: number };
	/** Tile mode: the size of each tile, as a multiple of the image's own size. 1 when left out. */
	scale?: number;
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

/**
 * Where a gradient sits, in fractions of the layer's box (0,0 top left, 1,1
 * bottom right; points may lie outside it). Linear runs from start to end.
 * Radial spreads from start, reaching its last colour at end one way and at
 * side the other. Angular sweeps around start, beginning towards end and
 * passing side a quarter of the way round.
 */
export interface GradientHandles {
	start: { x: number; y: number };
	end: { x: number; y: number };
	/** Radial and angular only: at a right angle to end, and as long, when left out. */
	side?: { x: number; y: number };
}

export interface GradientPaint {
	type: "gradient";
	kind: GradientKind;
	/** At least two stops, in offset order. */
	stops: GradientStop[];
	/** Degrees. Linear: the direction it runs, 0 up and 90 right. Angular: where the sweep starts. */
	angle: number;
	/** Its place, once moved or stretched. Left out, it fits the box: across it at the angle, or around its centre. */
	handles?: GradientHandles;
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

/** Where a stroke sits on a closed shape's outline: centred on it, inside it or outside it. */
export type StrokeAlign = "center" | "inside" | "outside";
/** How a stroke's corners are drawn. */
export type StrokeJoin = "miter" | "round" | "bevel";
/** How the ends of an open stroke, and of each dash, are drawn. */
export type StrokeCap = "butt" | "round" | "square";
/** solid draws one line; dashed repeats a dash and a gap; custom repeats any list of dashes and gaps. */
export type StrokeStyle = "solid" | "dashed" | "custom";

export interface Stroke {
	color: string;
	opacity: number;
	width: number;
	/** Frames and rectangles: a weight for each side (top, right, bottom, left), 0 for none. All sides take width when left out. */
	widths?: [number, number, number, number];
	visible: boolean;
	/** Closed shapes only; lines and open paths are always centred. Centred when left out. */
	align?: StrokeAlign;
	/** Rounded for lines, paths, stars and combined shapes when left out, mitred for the rest. */
	join?: StrokeJoin;
	/** Butt when left out (round with an arrow at an end). On lines and open paths, lineStart and lineEnd come first. */
	cap?: StrokeCap;
	/** Solid when left out. */
	style?: StrokeStyle;
	/** How far the line wanders from the outline, in px, as if drawn by hand. Straight when left out or 0. Not drawn for sides of their own or arrowheads. */
	wobble?: number;
	/** Dashed or custom: the lengths of dash, gap, dash, gap… repeated along the outline. */
	dash?: number[];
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

export type TextAlign = "left" | "center" | "right" | "justify";
export type TextCase = "upper" | "lower" | "title" | "small-caps";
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
	italic?: boolean;
	/** Where the text sits in a box taller than it; the top by default. */
	valign?: "middle" | "bottom";
	case?: TextCase;
	decoration?: "underline" | "strikethrough";
	/** Each paragraph is an item of a list. */
	list?: "bullet" | "number";
	/** Space between paragraphs, on top of the line height, in px. */
	paragraphSpacing?: number;
	/** How far a paragraph's first line starts in, in px. */
	paragraphIndent?: number;
	/** Cut off with "…" after this many lines; 0 is as many as fit the box. */
	maxLines?: number;
	/** Breaks lines so they come out about as long as each other. */
	balance?: boolean;
	/** Trims the box to the tops of the capitals and the last baseline. */
	trim?: boolean;
	/** The font's own features by tag, such as {"ss01": 1} or {"liga": 0}. */
	features?: Record<string, number>;
	/** A variable font's axes by tag, such as {"slnt": -10}. Weight is fontWeight. */
	axes?: Record<string, number>;
}

/** How a line or open path ends. round and square end the stroke itself; the rest put a head on it. */
export type LineCap = "none" | "round" | "square" | "arrow" | "triangle" | "triangle-reversed" | "circle" | "diamond";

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

/** The older, single-word transitions; read from files saved before transitions had settings. */
export type Transition = "instant" | "dissolve" | "slide" | "push";

/** How one screen of a prototype gives way to the next. */
export type TransitionType = "instant" | "dissolve" | "smart" | "move-in" | "move-out" | "push" | "slide-in" | "slide-out";
export type Direction = "left" | "right" | "up" | "down";
/** Curves for timing a transition: the standard eases, and springs that settle with some life. */
export type Easing = "linear" | "ease-in" | "ease-out" | "ease-in-out" | "ease-in-back" | "ease-out-back" | "ease-in-out-back" | "gentle" | "quick" | "bouncy" | "slow";

export interface TransitionSpec {
	type: TransitionType;
	/** move-in, move-out, push, slide-in and slide-out: which way it travels. Default left (the new screen comes from the right). */
	direction?: Direction;
	easing?: Easing;
	/** Milliseconds. Default 300. */
	duration?: number;
}

/** What sets an interaction off while the design plays. */
export type Trigger = "click" | "hover" | "press" | "enter" | "leave" | "delay" | "key";

export type OverlayPosition = "center" | "top" | "bottom" | "left" | "right" | "top-left" | "top-right" | "bottom-left" | "bottom-right";

export interface OverlaySpec {
	/** Where the overlay sits over the screen. Default center. */
	position?: OverlayPosition;
	/** Clicking outside it closes it. Default true. */
	closeOnOutside?: boolean;
	/** A colour laid over the screen behind it, such as #00000066; empty for none. */
	background?: string;
}

/**
 * Something a layer does while the design plays: what sets it off, and what
 * happens then: go to a frame, go back, open, swap or close an overlay,
 * scroll to a layer, or open a note or web address.
 */
export interface Interaction {
	/** Default click. hover and press undo themselves when the pointer leaves or lifts. */
	trigger?: Trigger;
	/** delay: milliseconds after the screen appears. */
	delay?: number;
	/** key: the key that sets it off, as KeyboardEvent.key ("ArrowRight", "Enter", "a"). */
	key?: string;
	action: "navigate" | "back" | "overlay" | "swap" | "close" | "scroll" | "open";
	/** navigate, overlay, swap: a top-level frame's id. scroll: a layer in the same frame. open: link text of a note, or a web address. */
	target?: string;
	/** How the screens change. A single word in older files. */
	transition?: TransitionSpec | Transition;
	/** overlay and swap: where the overlay sits and how it closes. */
	overlay?: OverlaySpec;
	/** navigate: keep the scroll position when the next screen scrolls too. */
	keepScroll?: boolean;
}

/** A named way into a prototype: playing starts from its frame. */
export interface FlowStart {
	frame: string;
	name: string;
}

/** A named text style or set of effects that layers share: change it once and they all follow. */
export interface SharedStyle {
	id: string;
	name: string;
	kind: "text" | "effect";
	text?: TextStyle;
	effects?: Effect[];
	/** The linked library it comes from, which is where it is changed. */
	library?: string;
}

/** A design this one takes components, tokens and styles from. */
export interface LibraryLink {
	id: string;
	/** Vault path of the library's design. */
	path: string;
	name: string;
	/** What was taken, by its id in the library, with a fingerprint of it as it was then: a difference is an update. */
	seen: Record<string, string>;
}

/** What a piece from the flow kit is. label belongs to a connector; area is a region behind the whole page, which carries what is in it. */
export type KitKind = "start" | "step" | "choice" | "dialog" | "page" | "area" | "connector" | "label" | "numbered" | "note" | "question" | "marker" | "spacing" | "gesture" | "status" | "sheet";

/** How a flow shape is filled. */
export type KitTone = "outline" | "tint" | "solid";

/** Marks a layer on the page as a piece of the flow kit: part of the story about the screens, not a screen itself. */
export interface KitPiece {
	kind: KitKind;
	tone?: KitTone;
	/** The layer it is about: it moves when that layer does. A label's is its connector. */
	for?: string;
	/** Where it sits from that layer's top-left corner (a sheet: from the bottom-left one). */
	at?: { x: number; y: number };
	/** Questions: answered. */
	done?: boolean;
}

export type JoinSide = "top" | "right" | "bottom" | "left";
export type JoinRoute = "elbow" | "straight" | "curve";

/** Makes a path a connector: it runs between two layers and follows them. */
export interface Join {
	from: string;
	to: string;
	/** The sides it leaves and arrives at; the ones that read best when left out. */
	fromSide?: JoinSide;
	toSide?: JoinSide;
	/** Default elbow. */
	route?: JoinRoute;
	/** Where the middle run of an elbow was pulled to, in designs from before bends. */
	bend?: JoinBend;
	/** An elbow's runs, where they were put by hand; its own way when left out. */
	bends?: JoinBends;
	/** An elbow that finds its own way round what lies between, again whenever that moves. */
	steer?: boolean;
	/** Places a steering elbow has to pass, from its start on. */
	via?: JoinVia[];
	/** Where the two layers were when bends or via were last right: when both move alike, those go along. */
	ends?: [JoinSpot, JoinSpot];
}

export interface JoinSpot {
	x: number;
	y: number;
}

/** The sides a hand-bent elbow runs between, and one place on the canvas for each run between its first and its last, which start from the layers. The runs are level and upright in turn. */
export interface JoinBends {
	from: JoinSide;
	to: JoinSide;
	runs: number[];
}

/** A place a run goes through; axis is the one it stays put on, so x for an upright run. */
export interface JoinVia extends JoinSpot {
	axis: "x" | "y";
}

/** How far a connector's middle run is from where it would be by itself, along one axis. It goes with what it joins. */
export interface JoinBend {
	axis: "x" | "y";
	by: number;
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
	/** Resizing one side by hand changes the other with it. */
	lockAspect?: boolean;
	text?: string;
	textStyle?: TextStyle;
	textResize?: TextResize;
	/** Frames only: stack children automatically. */
	layout?: AutoLayout | null;
	/** Auto layout frames that hug their height: no shorter than this. */
	minHeight?: number;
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
	/** Layers in a main component: what its instances can set from the panel, by the name shown there. */
	exposes?: { text?: string; visible?: string; swap?: string };
	/** Main components and component sets: what it is for and how to use it, as Markdown. */
	description?: string;
	/** Main components and component sets: where it is documented, a web address or link text to a note. */
	docs?: string;
	/** Pages only (the first page): the designs whose components, tokens and styles this one uses. */
	libraries?: LibraryLink[];
	/** A page outside the page list: it holds this design's copies of a library's components. */
	libraryOf?: string;
	/** Pages only (the first page): the file's variables. */
	variables?: VariableCollection[];
	/** Property paths (like "fills.0.color") that take their value from a variable id. */
	bindings?: Record<string, string>;
	/** Frames and pages: which mode of each collection applies inside. */
	modes?: Record<string, string>;
	/** A link to a note or other file, as link text such as "Folder/Note" or "Note#Heading". */
	link?: string;
	/** The links after the first, when there are several. Read them all with linksOf. */
	links?: string[];
	/** Pages only (the first page): the file's shared text and effect styles. */
	styles?: SharedStyle[];
	/** Text layers: the shared text style they use. */
	textStyleId?: string;
	/** The shared effect style the layer uses. */
	effectStyleId?: string;
	/** Prototypes: what this layer does while the design plays. */
	interactions?: Interaction[];
	/** Older files: a single click interaction. Read through interactionsOf(). */
	interaction?: Interaction;
	/** Top-level frames: how their content scrolls while the design plays when it is bigger than the frame. */
	protoScroll?: "none" | "vertical" | "horizontal" | "both";
	/** Layers in a scrolling frame: stay put while the rest scrolls. */
	scrollFixed?: boolean;
	/** Pages: the named ways into the prototype. */
	flows?: FlowStart[];
	/** Pages: the colour around the screens while the prototype plays. */
	protoBackground?: string;
	/** Text layers: their words come from a note (a section, a block or a property) and follow it as it changes. */
	textFrom?: TextFrom;
	/** Polygons and stars: how many corners (or star points). */
	pointCount?: number;
	/** Stars: the inner corners' distance from the centre, from 0 to 1; 0 or none is a plain polygon. */
	innerRadius?: number;
	/** Lines and open paths: how each end is drawn. As the stroke's cap has it when left out. */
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
	/** Paths: further closed outlines of the same shape, in the same space as points: its holes, and parts apart from the first. */
	contours?: PathPoint[][];
	/** Paths with several outlines: true when every outline flips inside and outside; otherwise only outlines drawn the other way cut holes. */
	evenOdd?: boolean;
	/** Icons: the icon's name in its set, such as "heart". Drawn in the first fill's colour. */
	icon?: string;
	/** Icons: the set the icon comes from; default lucide. */
	iconSet?: string;
	/** Icons: stroke weight in the icon's own units (24 across for most sets); default the set's own. */
	iconStroke?: number;
	/** A wireframe block's words, picture, person or key, which each style draws its own way. */
	art?: BlockArt;
	/** A piece of the flow kit. */
	kit?: KitPiece;
	/** Paths: a connector between two layers. */
	join?: Join;
	/** Layers in a kit piece: what they hold, such as "label", "number", "status" or "section:Notes". */
	kitPart?: string;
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
	/** The linked library it comes from, which is where it is changed. */
	library?: string;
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

/** What part of a wireframe block stands for, so a style can draw it as shapes or by hand. */
export interface BlockArt {
	kind: "words" | "person" | "picture" | "key";
	/** Words and keys: what it says by hand. */
	text?: string;
	/** Words: how long each is on each line, and how tall, as shapes. */
	lines?: number[][];
	height?: number;
	/** Words: the token of their colour. */
	color?: string;
	/** Pictures: the scene shown as shapes. */
	scene?: "day" | "dusk" | "night";
	/** Keys: a number is drawn as shapes too; a face, this wide, is only drawn as shapes. */
	digit?: boolean;
	face?: number;
	/** It is drawn by hand now. */
	hand?: boolean;
}
