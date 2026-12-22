/**
 * Design guidance for agents, read through the guide tool. Each topic is
 * short enough to read before starting and concrete enough to follow: real
 * numbers, an order of work, and what to check at the end.
 */

export const GUIDE_TOPICS: Record<string, { title: string; text: string }> = {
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
- Name every layer for what it is ("Price", "Plan card", "Primary button"), not "Frame 12".`,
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
- Before building, check get_variables. Captured websites bring a "Captured styles" collection (Text 1, Background 1, Accent 1, Radius 8, Spacing 16 ...): reuse those to match the site.
- Otherwise add a small set: colours for background, surface, border, text, text secondary, accent, accent text; numbers for radius and the spacing steps you use.
- Give colour variables a value for each mode (Light and Dark), then bind fills and strokes to them with bind (path fills.0.color, strokes.0.color). Bind radius (cornerRadius) and spacing (layout.gap, layout.padding.top ...) too where it helps.
- Preview dark mode with set_mode on a copy of the screen.

Components
- When something appears more than once (button, card, list row, nav item), build it once as a frame, create_component, then place copies with create_instance.
- Instances can change their own text and colours; everything else follows the main component. Edit the main to change all of them.
- Name components for what they are ("Button", "Plan card"); the assets list shows them by name.
- Keep components small and nest them: a card can contain button instances.`,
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
