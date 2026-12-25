/** What the page walker records for one element, text run, image or SVG. Coordinates are page pixels. */
export interface CapturedNode {
	kind: "box" | "text" | "image" | "svg";
	/** A readable name: tag plus id, class or label. */
	name: string;
	tag: string;
	x: number;
	y: number;
	w: number;
	h: number;
	style: CapturedStyle;
	text?: string;
	/** Images: the image URL (or data: URL). */
	src?: string;
	/** Images: how the image fills its box. */
	fit?: "fill" | "fit";
	/** SVG: the element's markup. */
	svg?: string;
	/** What the page calls an image or icon: its alt text, title, or the button it is in. */
	label?: string;
	children: CapturedNode[];
}

export interface CapturedStyle {
	background?: string;
	backgroundImage?: string;
	/** "fit" when the page sizes the background to fit inside its box (contain). */
	backgroundFit?: "fit" | "tile";
	/** Tiled backgrounds: each tile's size as a multiple of the image's own. */
	backgroundScale?: number;
	color?: string;
	opacity?: number;
	borderWidth?: number;
	borderColor?: string;
	/** Dashed or dotted borders. */
	borderDash?: "dashed" | "dotted";
	radius?: number;
	shadow?: string;
	clip?: boolean;
	fontFamily?: string;
	fontSize?: number;
	fontWeight?: number;
	lineHeight?: number | null;
	letterSpacing?: number;
	textAlign?: string;
	display?: string;
	flexDirection?: string;
	flexWrap?: string;
	justify?: string;
	align?: string;
	gap?: number;
	rowGap?: number;
	padding?: [number, number, number, number];
	position?: string;
	/** The computed z-index; set when it is a number. */
	zIndex?: number;
	flexGrow?: number;
	alignSelf?: string;
}

export interface CapturedPage {
	url: string;
	title: string;
	width: number;
	height: number;
	background: string;
	root: CapturedNode;
	/** True when the walker stopped early at its node limit. */
	truncated: boolean;
}
