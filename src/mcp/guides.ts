import { DESIGN_SYSTEMS, describeDesignSystem } from "../engine/design-systems";
import { BUILTIN_EFFECTS, BUILTIN_SHADERS, shaderParams } from "../engine/shader";

/**
 * Design guidance for agents, read through the guide tool. Each topic is
 * short enough to read before starting and concrete enough to follow: real
 * numbers, an order of work, and what to check at the end.
 */

export const GUIDE_TOPICS: Record<string, { title: string; text: string | (() => string) }> = {
	code: {
		title: "Building a design in code",
		text: `How to turn a frame into code in the user's codebase.

1. Learn the codebase before reading the design: the framework, how styles are written (CSS files, CSS modules, utility classes, styled components), the components that already exist, and where the theme or tokens live.
2. Call get_handoff on the frame. It returns a picture of the frame (what to match), the notes behind it (brief, copy, decisions, open comments), the components it uses with their props, its images with their paths on disk, and reference code.
3. Build it the codebase's way:
- The reference code is generated: use it for structure and values, then write the code as the codebase would. Don't paste it in whole.
- Layer names became elements: layers named Button, Nav, Header, Footer, Sidebar, Section, List or Form are those elements; the largest text sizes are headings. Check that this matches what the screen means.
- Components in the design are components in the reference (JSX): text layers became props, variants became a prop per variant property. Map each to the codebase's own component when one exists.
- Tokens: the reference's CSS custom properties are the design's variables, with a block for each mode (light and dark). Use the codebase's matching tokens; add new ones only where there is no match.
- Sizes: the design has fixed sizes where the screen was drawn at one width. Keep widths fluid (flex, grid, max-width) unless the design fixed them on purpose, such as icons and avatars.
- Images: copy them from their paths on disk into the codebase's assets.
- The sheet and annotations, when the frame has them, say how it should behave and what is still undecided. Don't guess at an open question: raise it.
- Prototype links (interactions) say where buttons and links go; wire them to the codebase's routes.
4. Run the app if you can, look at the screen and compare it with the picture. Fix spacing, type and colour that differ.
5. Say which files you added or changed. If something in the design can't be built as drawn, say what and why, rather than leaving it out quietly.`,
	},
	principles: {
		title: "Design principles",
		text: `How to make screens that look considered rather than assembled.

Work in this order: structure, then spacing, then type, then colour, then detail. Get the layout right in greys before choosing colours.

Spacing
- Use one scale for every gap and padding: 4, 8, 12, 16, 24, 32, 48, 64, 96. Never 10, 15 or 25.
- Space shows grouping: things that belong together sit closer (8-12) than things that don't (24-48). A section's padding is larger than the gaps inside it.
- Build every container as a frame with auto layout (layout: direction, gap, padding). Do not place children by hand with x and y unless they overlap on purpose.
- Let text and containers hug their content; use fill sizing for things that stretch, such as inputs and buttons in a column.

Type
- One family is enough (Inter is the default); use weight and size for hierarchy, not more fonts.
- A scale: 12 (captions), 14 (secondary and UI), 16 (body), 20, 24, 32, 40-56 (display). Use three or four sizes on a screen, not seven.
- Body text: 16, line height about 1.5 (24). Headings: tighter line height (1.1-1.25) and weight 600-700.
- Keep lines of reading text to 50-75 characters (about 560-680 px at 16).
- Secondary text is a lighter colour, not a smaller size alone.

Colour
- Start neutral: a background, a surface (cards), a border, and two or three text colours (primary, secondary, faint).
- Add one accent for the primary action and the current state. Use it sparingly: if everything is accent, nothing is.
- Text needs contrast: at least 4.5:1 for body text, 3:1 for large text and icons. Light grey text on white usually fails.
- Make colours variables (add_variable) and bind layers to them, so a dark mode is one set_mode away.

Detail
- Corner radius: pick one or two (for example 8 for controls, 12-16 for cards) and keep them.
- Shadows are subtle: y 1-4, blur 4-16, opacity 0.06-0.12. Prefer a 1 px border to a heavy shadow.
- Align edges. Things in a column share a left edge; numbers in a table align right.
- Name every layer for what it is ("Price", "Plan card", "Primary button"), not "Frame 12".
- Nested corners: an inner radius is the outer radius minus the padding between them (a 16 card with 8 padding holds 8-radius items), not just the next size down.

Words
- Use as few words as carry the meaning: headlines around six words, at most one short supporting line per section, no filler adjectives and no exclamation marks.
- A first view should read in seconds: roughly 60 words or fewer. If a section needs three sentences to explain itself, fix its layout instead.
- Start a section with its heading. Don't put a small label, category or "eyebrow" above a heading.
- Labels, table headers and badges are sentence case at normal letter spacing, never tiny spaced capitals.
- Don't join two facts with a dot ("Ari · 18 min"): lead with the one that matters and let the other recede by size or colour.
- Never invent customers, quotes, user counts or awards. Use clear placeholders and say so.

Hierarchy
- Give each screen one main task. Show at most three major regions and five visible actions at first; move the rest lower or behind a tab.
- The main figure or heading is at least 1.5 times the body size; bold is for that, section headings and active values.
- Show the selected item with its fill, weight or text colour, not a coloured bar down its left edge. The same goes for callouts.
- Icons, not emoji, for status and actions.`,
	},
	mobile: {
		title: "Mobile screens",
		text: `Phone screens, such as an app's sign-in, list or detail screen.

- Frame: 390 × 844 (or 375 × 812). Name it after the screen ("Sign in").
- Make the frame itself vertical auto layout with padding 16-24 at the sides; let the content set the height, or fix the height and let a middle section fill.
- Status bar room: 44-54 px at the top. Home indicator room: about 34 px at the bottom.
- Touch targets are at least 44 × 44. Buttons: height 48-56, full width (fill) in forms, radius 10-14.
- Text: body 16-17, secondary 14-15, titles 28-34 bold. Never below 12.
- Navigation: a top bar (height 44-56) with the title, or a large title (32-34) under it; a bottom tab bar (height about 83 with the home area) for 3-5 main sections, icons with labels.
- Lists: rows 56-72 high, 16 padding, a thin divider or 8 gap between cards.
- Forms: one column, label above the field, fields 48-52 high, 12-16 between fields, the main action at the bottom of the form.
- Keep one primary action per screen, in the accent colour.`,
	},
	web: {
		title: "Web pages and landing pages",
		text: `Marketing and landing pages, documentation pages and other long web pages.

- Frame width 1440 (desktop); content sits in a centred column of 1120-1200 with 24-40 side padding. Also try 768 (tablet) and 390 (phone) once the desktop works.
- Build the page as a vertical stack of sections, each a full-width frame with its own padding (64-120 top and bottom) and a centred inner column.
- Header: 64-80 high, logo left, 3-6 links, one action button right.
- Hero: one headline (48-64, weight 700, at most two lines), one supporting sentence (18-20, secondary colour, max width about 640), one or two buttons (the main one in the accent colour), and an image or product shot.
- Features: three or four items in a horizontal row (each fill width), each with an icon or small image, a 20-24 title and two lines of 16 text.
- Social proof, pricing and a final call to action follow; end with a footer of links in 14.
- Repeated items (feature cards, pricing plans, testimonials) are one component with instances, so a change to one reaches all.
- Alternate section backgrounds (background, surface) to separate sections without lines.`,
	},
	dashboard: {
		title: "Dashboards and app screens",
		text: `Data-heavy desktop screens: dashboards, admin tools, settings.

- Frame 1440 × 900. A sidebar (220-260 wide) with navigation, and a main area with a top bar (56-64) and a content area with 24-32 padding.
- Use horizontal auto layout for the sidebar and main area; the main area fills.
- Start the content with the page title (24-28) and the main actions on the right of it.
- Summary cards: a row of 3-4 equal cards (fill), each with a label (13-14, secondary), a value (24-32, weight 600) and a small change indicator.
- Tables: header row 40 with 12-13 secondary text, body rows 48-56, cells padded 12-16, numbers right aligned, a thin border between rows. Show 6-10 rows, not 3.
- Charts: draw them simply with rectangles and lines; label the axes and keep gridlines faint.
- Density: 14 for most text; 13 for table detail; keep 8-16 gaps.
- Settings: a two-column form (label and help on the left, control on the right) or one column of grouped sections with headings.`,
	},
	components: {
		title: "Components and tokens",
		text: `Reuse, so designs stay consistent and quick to change.

Tokens (variables)
- Before building, check get_variables. To start from a finished set, add a ready-made design system (see the "design-systems" topic). Captured websites bring a "Captured styles" collection (Text 1, Background 1, Accent 1, Radius 8, Spacing 16 ...): reuse those to match the site.
- Otherwise add a small set: colours for background, surface, border, text, text secondary, accent, accent text; numbers for radius and the spacing steps you use.
- Give colour variables a value for each mode (Light and Dark), then bind fills and strokes to them with bind (path fills.0.color, strokes.0.color). Bind radius (cornerRadius) and spacing (layout.gap, layout.padding.top ...) too where it helps.
- Preview dark mode with set_mode on a copy of the screen.

Components
- When something appears more than once (button, card, list row, nav item), build it once as a frame, create_component, then place copies with create_instance. To take that back, use detach_instance on one copy or remove_component on the component; never rebuild the layers by hand.
- Instances can change their own text and colours; everything else follows the main component. Edit the main to change all of them.
- Name components for what they are ("Button", "Plan card"); the assets list shows them by name.
- Keep components small and nest them: a card can contain button instances.`,
	},
	"design-systems": {
		title: "Ready-made design systems",
		text: () => `Start a design from a finished set of tokens instead of inventing colours.

- Add one with the edit operation { op: "add_design_system", name: "Atelier" }. It adds a collection named after the system with these variables:
  colours: background, foreground, card, card-foreground, popover, popover-foreground, primary, primary-foreground, secondary, secondary-foreground, muted, muted-foreground, accent, accent-foreground, destructive, destructive-foreground, success, success-foreground, warning, warning-foreground, border, input, ring, chart-1 to chart-5;
  numbers: radius-sm, radius-md, radius-lg, radius-xl, and the spacing steps space-inset, space-card, space-gap, space-section.
- Bind by name: { op: "bind", id, path: "fills.0.color", variable: "primary" }, or "Atelier/primary" when two collections share a name.
- Pair each surface with its text: card with card-foreground, primary with primary-foreground. Use muted-foreground for secondary text, border for lines, primary for the one main action.
- Use radius-lg for cards and radius-md for controls; the nested-corner rule in "principles" still applies.
- Set text in the system's typeface (fontFamily), listed below; "system font" means leave the default.
- Systems marked "light and dark" have both modes: preview with set_mode.
- Adding the same system again refreshes its values and keeps bindings.

Systems (name: modes, typeface, card corners):
${DESIGN_SYSTEMS.map((d) => `- ${d.name}: ${describeDesignSystem(d)}`).join("\n")}`,
	},
	converting: {
		title: "Bringing in a design from another app",
		text: `Moving an existing design into this one, from files or from another design app.

Start with what the other app can give you, in this order:
1. Its own agent tools. If the user has another design app's tools connected (an MCP server), use them to read the design: its pages, frames, positions, sizes, fills, strokes, text, auto layout, components and variables. Then rebuild it here (below). Never try to open or decode another app's own file format; go through its tools or its export.
2. SVG. Most apps export a frame as SVG, and many agent tools return one. Pass it to import_svg (the markup, or a vault path). Shapes, paths, groups and text come in as editable layers, positioned as drawn. The import also rebuilds what structure it can: a background rectangle and the layers it encloses become a frame, layers stacked with equal gaps get auto layout, and icons drawn more than once become a component with instances. Check the result with get_tree, then fix the rest by hand: rows of text with icons, components beyond icons, and variables.
3. Images. A PNG export, placed as an image fill, is a reference to trace, not a design.

Rebuilding from another app's tree
- Work one screen (top-level frame) at a time, with one edit call each, using refs so children can name their parents.
- Map the layers: frames to frame, rectangles to rect (cornerRadius, or cornerRadii per corner), ellipses to ellipse, text to text with textStyle (fontFamily, fontSize, fontWeight, lineHeight, letterSpacing, align), lines to line, and vector shapes to path (points with curve handles) or to import_svg of that one shape's SVG.
- Keep auto layout as auto layout: direction, gap, padding, justify and align; children's fill or hug sizing goes in sizing.
- Positions: in auto layout frames, order matters and x and y don't; elsewhere x and y are relative to the parent.
- Components: build the main component first (create, then create_component), then place instances with create_instance and override their text and colours.
- Variables: recreate colour and number variables with their modes (add_variable with values per mode), or pick the closest ready-made system with add_design_system, then bind.
- Images: export them from the other app into the vault and use an image fill with that path.
- Icons: when the other app names its icons from the Lucide set, make icon layers with the same name, size and colour. For icons from other sets, ask the other app for each icon as SVG and pass it to import_svg, then move the imported frame where the icon sat.
- Gradients: linear, radial and angular gradients map to gradient fills; a mesh or noise fill can become a shader fill (see the "shaders" topic). Masks map to isMask, boolean shapes to a group with booleanOp, and blend modes to blendMode.
- Fonts: keep the family name. When it isn't installed, text falls back to a font of the same kind (sans, serif or monospace); say which fonts the user may want to install.

After importing an SVG
- import_svg reports what became of the drawing: images (pictures it kept as images), outlinedText (shapes that look like words turned into outlines) and linesRestored. When outlinedText isn't 0, take a screenshot, read the words, and replace those shapes with real text layers in the closest font, or ask the user for the wording.
- An SVG has no auto layout. Rows and columns that should flow become frames with layout; repeated pieces become components; colours that repeat become variables.
- Gradients come in as their first colour; filters, masks and clip paths are dropped. Shapes with holes are paths with contours. Mention these to the user if the drawing used them, and rebuild them with gradient fills, isMask or booleanOp where it matters.

Finish with the "review" steps: screenshot each screen and compare it with the original.`,
	},
	shaders: {
		title: "Shader fills and effects",
		text: () => `Small graphics programs that run for every pixel. A shader fill paints a shape: moving gradients, grain, aurora light, liquid noise, halftone. A shader effect reworks a whole layer, children included: glass, metal, foil. Use them for a hero background, a card or a brand moment, not for every surface.

Using one
- A fill {"type":"shader","shader":"<id or path>","colors":[...],"params":{...}} on a rect, ellipse, frame or any shape. Text can't take one.
- Built-in programs, with their settings (params) and ranges:
${BUILTIN_SHADERS.map((b) => `  - ${b.id} (${b.name}): ${shaderParams(b.source).map((p) => `${p.name} ${p.min}..${p.max}, default ${p.value}`).join("; ")}. Default colours ${b.colors.join(", ")}.`).join("\n")}
- Every shader also takes speed (0 holds still; 0.5 is calm, 2 is lively), seed (any number: a different pattern) and cycle (seconds at speed 1 for one cycle; default 3).
- "play":"once" plays one cycle and rests on its last frame, such as a single shine across metal; "loop" (the default) keeps going. Programs read the progress through a cycle as u_cycle (0 to 1); dc_ease(t) smooths it.

Effects
- An effect {"type":"shader","shader":"<id or path>","params":{...},"play":"loop"|"once"} in a layer's effects. It applies to the layer as drawn, children included, so put it on a frame or group to treat a whole card or screen.
- Built-in effects:
${BUILTIN_EFFECTS.map((b) => `  - ${b.id} (${b.name}: ${b.hint.toLowerCase()}${b.once ? "; plays once" : ""}): ${shaderParams(b.source).map((p) => `${p.name} ${p.min}..${p.max}, default ${p.value}`).join("; ") || "no settings"}.${b.colors.length ? ` Colours ${b.colors.join(", ")}.` : ""}`).join("\n")}
- Glass reads what is behind the layer: give the layer a light, mostly transparent fill (or none) and put something colourful under it. Effects with a reach setting (glow, RGB split, ripple) draw that far outside the layer.
- Up to four colours. Pick them from the design's palette so the shader belongs to the page; dark-to-light ramps read best.

Writing your own
- A shader file is a .glsl file in the vault, holding the body of a WebGL 1 fragment shader (GLSL ES 1.0). Put it in a Shaders folder next to the design, then use its vault path as "shader".
- These are declared for you; don't declare them again: varying vec2 v_uv (0,0 top left to 1,1); uniform vec2 u_resolution (the layer's size); uniform float u_time (seconds times speed); uniform float u_seed; uniform vec3 u_color0 to u_color3; uniform float u_colorCount; and helpers float dc_hash(vec2), float dc_noise(vec2) (smooth, 0..1), float dc_fbm(vec2) (layered noise), vec3 dc_ramp(float t) (the colours as a gradient, t from 0 to 1).
- An effect program also gets: uniform sampler2D u_image (the layer as drawn; read it with vec4 dc_image(vec2 uv)), what is behind the layer (vec4 dc_backdrop(vec2 uv), vec4 dc_backdrop_blur(vec2 uv, float radius)), float dc_alpha_blur(vec2 uv, float radius), float dc_luma(vec2 uv) and float dc_luma_blur(vec2 uv, float radius) (brightness of the layer), vec3 dc_bevel_normal(vec2 uv, float radius) (a surface normal from the layer's edges, for lighting) and vec2 dc_px() (one pixel in uv). Using any of these makes the program an effect; using a backdrop one makes it work on what is behind, inside the layer's shape. A setting named reach sets how far it draws outside the layer.
- Write void main() and set gl_FragColor. Declare settings as "uniform float u_name; // min..max = default Label"; each becomes a field in the fill's settings and a key in params ("name").
- Check a program with check_shader before using it: it compiles the code and reports errors with the program's own line numbers, and lists the settings it found.
- After you save a change to the file, every design using it redraws straight away. Screenshot to see it; looping shaders show their first frame in screenshots and exports, play-once shaders their last.

Code and export
- PNG and SVG exports include the shader as a picture. Code export uses its colours as a CSS gradient, so tell the user a shader needs its own canvas code on a real site.`,
	},
	prototypes: {
		title: "Prototypes: links, transitions, overlays and flows",
		text: `A prototype is the design's top-level frames played as screens. Layers get interactions: a trigger, an action and how it moves.

Build one
1. Make the screens as top-level frames, one per state. For a change on the same screen (a menu opening, a tab chosen), make another frame that differs only there.
2. Name layers the same on both screens when they are the same thing: smart animate moves, resizes and recolours layers whose names match, and fades the rest. That is how cards expand and tabs slide.
3. Put interactions on the button or card itself, not on its text. One edit can set them all: { op: "update", id, props: { interactions: [ ... ] } }.
4. Add a flow on the page for each journey: { op: "update", id: "<page id>", props: { flows: [{ "frame": "Home", "name": "Checkout" }] } }.
5. Read it back with read: each layer lists interactions with targetName, so check every target is the screen you meant.

Choosing transitions
- Forward through a journey: move-in or push, direction left. Back: the action back plays the way in reversed, so leave its transition out.
- Same screen, new state: smart, 300 to 450 ms, easing gentle or ease-out.
- Sheets and menus: overlay with move-in, direction up, position bottom; dialogs: overlay, dissolve, position center, background "#00000066".
- Hovers and presses: trigger hover or press with swap/overlay or navigate to a hover-state frame, smart, 150 to 200 ms. They undo when the pointer leaves or lifts.
- Springs (gentle, quick, bouncy, slow) overshoot a little and feel physical; use bouncy sparingly. Keep durations 150 to 500 ms.

Other details
- Splash screens and carousels: a frame with trigger delay (ms) and navigate.
- Long pages: protoScroll "vertical" on the frame, and scrollFixed: true on its header and tab bar. Content below the frame's height scrolls into view.
- Keyboard: trigger key with key "ArrowRight", "Enter" or a letter.
- Anchors: action scroll with target the layer's id or name.
- Links out: action open with a note name or https address.

Tell the user they can play it with the play button, pick links on the canvas in Prototype mode, and press ⇧P to see every link.`,
	},
	flows: {
		title: "User flows, wireframes and handoff annotations",
		text: `Flows are drawn with pieces: ready-made layers joined by connectors that follow them. The user edits them in Flow mode. Read what is there first with get_flow.

Pieces (add_piece with "piece"):
- Flow: start (also the end), step, choice (a question the flow splits on), dialog, page, area (a named region behind everything; what lies fully inside it moves with it, and stays on the page rather than in it. Give "width" and "height"; "text" is its name).
- Wireframe screens: phone, phone-status (with the time and battery), tablet, browser, and simple-phone and simple-browser for plain ones. They take "width" and "height": 390 × 844, 402 × 874 and 412 × 915 are common phones, 768 × 1024 and 820 × 1180 tablets, 1280 × 800 and 1440 × 900 laptops.
- Parts go inside a screen with "parent" and stack in order, so leave out x and y. In a browser, the parent is its Content frame. Detailed: heading, text, button, input, search, select, checkbox, radio, toggle, alert, image, avatar, list-row, card, navigation, tabs, table, chart, loading, keyboard, number-keyboard, bottom-bar, status-bar.
- Blocks, for early ideas: simple-title, simple-text, simple-block (a picture), simple-button, simple-search, simple-row, simple-toggle, simple-media (picture and words), simple-strip (pictures to swipe), simple-people, simple-card, simple-grid (stickers), simple-chat, simple-progress, simple-chart, simple-tabs, simple-sheet, simple-keyboard, simple-numbers; for web pages simple-header, simple-hero, simple-columns. Blocks take one of three styles, modes of the "Blocks" tokens: Muted (blues), Paper (pen lines and handwriting, black and white) or Bright. Only Paper has words to read. They belong in simple-phone and simple-browser. Keep one screen all blocks or all detailed.
- Annotate: numbered, note, question, marker (a number), spacing; gesture-tap, gesture-swipe, gesture-scroll and so on; status-in-review and so on; marker-good, marker-careful, marker-problem, marker-key-point and so on. Give "for" the layer it is about: the card goes beside the screen with a line to that layer.

Operations:
- {"op":"add_piece","piece":"start","x":0,"y":0,"text":"Opens the app","ref":"a"}
- {"op":"add_piece","piece":"choice","after":"$a","text":"First visit?","ref":"b"} places it to the right of what it follows and connects the two ("side":"bottom" goes down instead; "label" names the connector).
- {"op":"connect","from":"$b","to":"$c","label":"Yes"} joins any two pieces, screens or layers; "dashed":true for a secondary path.
- {"op":"set_piece","id":"...","text":"...","tone":"outline"|"tint"|"solid","answered":true} changes a piece; answered is for questions.
- {"op":"set_sheet","screen":"<top-level frame>","status":"In review","ticket":"ABC-12","state":"Default","breakpoint":"Phone","sections":{"User story":"...","Notes":"..."}} adds the sheet under a screen, or changes what it says. Statuses: Draft, In progress, In review, Approved, In development, Done. Usual sections: Notes, Questions, What's changed, Custom parts, User story, States.

Good flows:
- One start, one thing per step, written as what the person does ("Picks a date"). Put decisions in a choice and label every way out of it.
- Leave room: add_piece finds a free place when you give "after" and no x or y. Go left to right; use side "bottom" for a branch.
- When the screens exist, connect the screens (or the button that leads on) rather than drawing boxes for them.
- Ask what you don't know with a question piece on the layer in doubt, rather than guessing. Don't change a status to Approved yourself while questions are open.
- Words that come from a note (textFrom) go back into the note when you change them.`,
	},
	review: {
		title: "Checking your work",
		text: `Look at the result before saying it is done.

1. Take a screenshot of each frame you made or changed (screenshot with ids: [the frame's id]). Look at it, don't assume.
2. Check: nothing overlaps or is cut off; text is not wrapping where it shouldn't (set textResize "width" for one-line labels); spacing follows the scale; edges line up.
3. Check contrast: body text against its background at least 4.5:1.
4. Check consistency: the same kind of thing looks the same everywhere (buttons, cards, headings); repeated items are instances.
5. Check names: every layer has a meaningful name.
6. Fix what you find with one more edit, then screenshot again.
7. Finish with select on the frames you made so the user sees them, and say briefly what you built and any choices they may want to change.`,
	},
};

/** The topics, as listed in the guide tool's description and in its answer. */
export function topicList(): string {
	return Object.entries(GUIDE_TOPICS)
		.map(([id, t]) => `- ${id}: ${t.title}`)
		.join("\n");
}

export function topicText(id: string): string | undefined {
	const t = GUIDE_TOPICS[id];
	return t && (typeof t.text === "function" ? t.text() : t.text);
}
