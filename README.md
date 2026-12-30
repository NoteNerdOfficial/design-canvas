# Design Canvas

Design interfaces on an infinite canvas inside Obsidian. Frames, shapes, text, auto layout, components, tokens, gradients, live shaders and effects, all saved as plain `.design` files in your vault. Coding agents can read and edit the same files through a local agent server.

![The Design Canvas editor: layers on the left, a liquid glass card selected on the canvas, its effects in the properties panel](docs/media/editor.png)

## Why design in your vault

**Your context stays with the design.** The brief, the research, the meeting notes and the decisions already live in your vault. Designs sit beside them: embed a frame in the note that explains it, link a layer to the spec it answers, and turn a note into a design to start from. Agents read those same notes before they design, so they work from what you wrote, not from a one-line prompt.

**Version history with Git.** A design is a plain `.design` file of formatted JSON. Commit it next to your notes or code and Git shows what changed line by line: a renamed layer, a new colour, a moved frame. Branch it, review it and roll it back with tools you already use.

**Light, local and yours.** Design Canvas runs inside Obsidian: no separate app, no account and no cloud. Designs work offline, sync however your vault syncs, and open in any text editor. If you stop using the plugin, your files are still there and still readable.

## Design on the canvas

An infinite canvas with pages, frames and the tools you would expect, laid out with smart guides and snapping. Everything is a real layer you can select, edit and take apart.

**Canvas and tools**
- Move, scale, frame, rectangle, ellipse, polygon, star, line, arrow, pen, text, icon, image and sticky note tools
- Smart guides, equal-spacing guides, pixel grid and snapping
- Measurements while you design: hold `⌥` to see the distance to the layer you hover, the space between two selected layers, and a frame's padding and gaps
- Pages listed at the top of the Layers tab (fold them to a single row, drag the edge to resize, + to add), a layers panel with drag to reorder (the front layer is listed first, and auto layout lists its layers in the order they flow; click a layer to select it and bring it into view, a frame or group again to open or close it; auto layout frames show which way they flow: stacked, side by side or a grid, and hovering one shows its padding, gaps and children on the canvas), find, align and distribute
- **Swap positions** (`⌥ X`): two selected layers trade places, their order in auto layout, or their frames. Or drag the dot in the middle of one onto the other. It works inside an instance too, which then keeps its own order
- Two floating panels you can widen by dragging their edge and hide one at a time; `⌘ \` hides everything, toolbar included, and brings it all back
- A toolbar you can put on any edge: drag its grip to the top, bottom or either side (it sits beside the panel there), or right-click it and pick a position

### Auto layout

Stack a frame's children in a row, a column or a grid, and they stay in place as content changes. Set the gap and padding, and let each child hug its content, fill the space left or keep a fixed size.

![Auto layout samples: a stack of three items, a row and a grid of coloured squares, and a fixed child beside one that fills the space left](docs/media/layout.png)

- Auto layout with direction, gap, padding, alignment, and hug, fill or fixed sizing
- Drag to reorder: the others glide aside, and a layer trades places with its neighbour once its edge passes the neighbour's middle. A frame beside it takes it in when it fits there and you hold it over the middle
- Grid layout in rows of equal columns
- Resizing constraints for layers in ordinary frames

### Components and tokens

Build a part once and reuse it: edit the main component and every instance follows, while instances keep the labels and colours you changed. Name your colours as tokens and switch a frame, or the whole design, between light and dark.

![The same card in light and dark modes using shared tokens, beside a Button component and three instances labelled Save, Share and Continue](docs/media/components-tokens.png)

- Components, instances with overrides, and variants. Press the **+** under a component to add a variant: both go in a component set, and every instance can switch between them in the panel on the right. The **Assets** tab shows each one as a preview card; rest on a card to see it larger, then drag it onto the canvas to place an instance
- **Linked libraries**: use another design's components, tokens and styles. Link it in the **Libraries** tab, then place its components like your own. Go to a library component's main component and **Back** returns you to the design you were in. When the library changes, a badge says so; look through what is new, with before and after pictures, and take what you want. Instances keep their own changes. Your design keeps a copy of what it uses, so it still opens, exports and embeds if the library is moved or deleted
- **Component properties**: select a main component and press **+** next to Properties to add a variant, text, boolean or instance swap property. Click a property to rename it, change its values or set what instances start with. Each instance then has it in the panel on the right, with no digging through layers
- **Instance swap**: let each instance choose the component in one spot, such as a button's icon, from a list with pictures of your own and your libraries' components
- **Component configuration**: describe what a component is for, in Markdown, and link its documentation, a note or a web page. Both show on every instance
- **Swap** an instance for another component and keep your changes, **push** an instance's changes to its main component, or **select all instances** of a component (right-click, or the ⋯ menu in the panel on the right)
- **Detach instance** (`⌥ ⌘ B`) turns an instance into plain layers, and **Remove component** turns a main component, or a set with its variants, back into a frame. Its instances keep their look as plain layers. Agents can do both
- **Back**: after going to a main component, a search result or a comment, one click (or `⌥ ⌘ ←`) returns you to the page, view and selection you left
- Variables and tokens with light and dark modes, and dozens of starter design systems. Assets shows one set at a time, colours as swatches and numbers as values, in the mode your selection sees; the ones it uses are outlined
- **Lock aspect ratio**: the link icon beside W and H keeps a layer's proportions, whether you type a size or drag a handle
- **Selection colours**: select a frame or several layers to see every colour in them, tokens by name. Change one, or swap it for a token, and it changes everywhere in the selection
- Bind a token from the diamond inside a field, with a searchable list that previews each value
- **Agents' answers where you can see them**: Review shows each answer in full, formatted, under what you asked; a new one shows beside its pin, or as a notice when you are elsewhere. Reply to a new agent or to any Claude session open in Terminus
- **Typography**: search every font on your computer, or add your own font files to the vault; set case, decoration, lists, paragraph spacing, truncation, vertical trim and balanced lines; turn on the features a font has, such as tabular numbers and stylistic sets, by name; and move a variable font's axes
- **Select matching…** (right-click a layer, or the command) selects every layer on the page with the same fill, stroke, font, style, component, kind or name; **Rename layers…** renames a selection together with a pattern such as `Card $n`, or find and replace, with a preview
- Shared text and effect styles: save a heading or a card shadow once, apply it from the Text or Effects menu or the Assets tab, and update every layer that uses it in one go
- Icon sets you can download or import

### Paint and shapes

- Solid, linear, radial and angular gradient, image and shader fills, edited in one floating panel. Images can fill, fit or repeat as tiles
- A colour picker with an eyedropper and the colours the design already uses
- **Gradients on the canvas**: while a gradient's editor is open, drag its ends to stretch and turn it, its centre to put it anywhere, and its colour stops along the line. A radial or angular gradient also has a handle that makes it an ellipse. Points snap to the layer's edges and middle (hold `⌃` to place them freely, `⇧` for steps of 45°). Click the line to add a stop, and press Delete to remove the one you picked
- Strokes inside, centred on or outside the outline, with joins, ends and solid, dashed or custom dash patterns. Lines and open paths have a start point and an end point: none, round, square, or a line, triangle, reversed triangle, circle or diamond head. On frames and rectangles, choose which sides have the stroke, with a weight for each if you like
- **Paste into another frame** puts layers where they were in the first: select the frame and paste. If they would land outside it, they go to its middle, arranged as they were
- **Pick a colour** (⌃I): click anywhere on the screen to give the selected layers that colour
- **Paste to replace** (⇧⌘R) swaps the selected layers for the one you copied, in the same place
- **Copy and paste properties** (⌥⌘C, ⌥⌘V) gives one layer's fills, strokes, corners, effects, opacity and text style to every layer you select, tokens and shared styles included. Size, position and words stay as they are
- A page map (⇧M, or from the zoom menu) to see the whole page and jump around it
- Image crop: double-click an image (or choose Crop on its fill) to drag it inside its shape and scale it by the corners
- Boolean shapes (union, subtract, intersect, exclude) that stay editable
- Masks, including gradient masks, and blend modes per layer

### Areas

An area (⇧S, beside Frame in the toolbar) marks out a part of the page, such as one feature or one flow. It is always behind everything else, and whatever lies fully inside it moves, copies, exports and is deleted with it. Frames in an area are still screens, with their own names, links and sheets.

- Select an area by its name or its edge; dragging on its empty space selects what is in it. Double-click the name to change it
- Right-click a selection to put an area around it, or a large frame to turn it into an area
- **Remove area, keep what is in it** (⇧⌘G) takes only the area away

### Modes

The switch at the top of the canvas changes what the panels, toolbar and right-click menu are for. Each mode remembers which panels you had open, and every open design follows.

| Mode | | What it is for | What can change |
| --- | --- | --- | --- |
| **Design** | `⌥ 1` | Drawing and editing | Everything |
| **Review** | `⌥ 2` | Comments, and requests for agents | Comments and requests |
| **Flow** | `⌥ 3` | User flows, wireframes and handoff notes | Everything |
| **Prototype** | `⌥ 4` | Linking screens and playing them | Links and starting points |
| **Dev** | `⌥ 5` | Measurements, tokens, code and export | A sheet's status |

### Flows, wireframes and handoff notes

**Flow** mode is for working out how a product goes from step to step, and for writing down what a developer needs to know. Its **Flow kit** tab holds the pieces: click one or drag it onto the canvas. They are ordinary layers, so you can restyle them, and they stay when you switch modes.

- **Start from a template**: flows (sign up, checkout, password reset), wireframes (phones, a web page, a dashboard, one page at every size) and handoffs (every state of a screen, a flow with its sheets), in one of three looks: Ink, Citrus or Navy
- **Wireframes from the toolbar**: a tray of screens, chunky blocks for early ideas (words, pictures, people, chats, charts) and more detailed parts, with letter and number keyboards in both. Blocks come in three styles: Muted in blues, Paper with pen lines and handwriting, and Bright. Click to add one after another, or drag. Phones come with or without a status bar, and every screen in the common phone, tablet and desktop sizes, which you can change later
- **Signs to put on a screen**: markers, gestures, and a status with its own icon
- **Pluses**: select a step or a screen and click a plus to add what comes next, already connected. Drag a plus to a frame, or to an item inside one, to connect the two (hold `⌘` for the whole frame), or to an empty spot to choose what goes there. Connectors follow what they join and are always on top, and double-clicking one gives it a label
- **Choose the side**: a connector uses whichever sides read best until you pick one. Let go on one of the dots around a frame, or click a connector and drag either end along the frame's edge to its top, bottom, left or right. Let go in the middle, or pick the wand in the panel, to make it automatic again
- **Bend it anywhere**: click a right-angled connector and drag the bar on any stretch to slide it. Pull the first or last stretch to add a bend beside the frame, or one of the small dots on a long stretch to move only that half. Stretches snap in line with each other and to the middle of the gaps between frames (hold `Ctrl` to skip that). Double-click a bar to take out a bend you made, or use **Reset the bends** to start again. Bends stay where you put them when one frame moves, and go along when both do
- **Route around frames**: turn this on for a connector and it finds its own way round what is between its ends, again whenever something moves. Drag any stretch into another gap to lead it through there; double-click the dot that leaves to let go. Turn it off to keep the line as it is and bend it by hand
- **Annotations**: numbered notes, questions, markers, spacing, gestures and statuses. Drop one on a layer and it sits beside the screen with a line to that layer
- **Sheets**: a page under a screen with its status, ticket, state, breakpoint and sections you can rename, add and remove. In Dev, a developer can change a sheet's status
- **Notes in your vault**: save annotations and sheets as notes, and changes go both ways. Select a sheet and click the note button beside it to save it, or to open its note once it has one. Drag a note onto the canvas in Flow to make a card of it
- **My kit**: save any selection to use again in every design
- **Connect to the rest**: turn connectors into prototype links, or links into connectors, and import or export `.canvas` files
- **A short right-click menu**: the flow actions and the basics, with everything else under **More options…**
- **A handoff list**: the Handoff view in the right panel shows how far each screen is and what it still needs, with buttons to add its sheet or ticket, answer its questions and approve it
- **Out of the way**: a toolbar button hides every flow piece in the other modes
- **Agents** can read a flow, build one, and get the sheet, annotations and open questions when a screen is handed over

### Prototypes

- **Link by dragging.** In Prototype, select a layer and drag the **+** on its edge onto the screen it should open. Click an arrow to pick it, drag its end to another screen, or drop it off any screen (or press Delete) to remove it. `⇧ P` shows every link on the page while you design.
- **Every trigger.** On click, while hovering, while pressing, mouse enter and leave, after a delay (splash screens, carousels) and key presses. Hovers and presses undo themselves when the pointer leaves or lifts.
- **Every action.** Navigate, back, open an overlay, swap or close it, scroll to a layer, or open a note or web address. Overlays sit where you place them, with a dim behind and closing on an outside click if you like.
- **Transitions.** Instant, dissolve, smart animate, move in and out, push, and slide in and out, from any side. Easings include springs (gentle, quick, bouncy, slow) with their curve shown beside them. **Smart animate** moves, resizes and recolours layers with the same name between screens, so cards expand and tabs glide.
- **Scrolling.** Let a tall screen scroll, and pin its header or tab bar with **Fixed**.
- **Starting points.** Name one for each journey, and set the background shown around the screens. Click its label on the canvas to play it.
- **Check.** With nothing selected, the panel lists screens no flow reaches, screens with no way out, and links that go nowhere. Click one to go to it.

**Play** in Prototype's toolbar runs the design full screen; the arrow beside it picks the flow, and the button after it plays from the selected screen. Back retraces your steps, playing each transition in reverse. Prototypes play inside embeds in notes too, and agents can build them, triggers, transitions and all.

## Effects

Every layer can carry a stack of effects. The classics are here, and a set of live shader effects turns any layer, frame or group into glass, chrome, foil or light.

### Liquid glass

Glass reads whatever is behind the layer, then blurs and bends it at the edges like a thick pane. Move it and the refraction follows.

![A liquid glass card sliding over coloured shapes, bending them at its edges](docs/media/liquid-glass.gif)

### Shine once, or keep moving

Shaders can loop, or play once and rest on their last frame. Metal plays one sweep of light and settles; holographic foil and the outline glow keep going.

![A chrome card with one sweep of light, a shifting holographic card and a button with a travelling glow](docs/media/metal-shine.gif)

### The full set

Twenty-one shader effects, each with its own settings:

![A gallery of effect cards: metal, holographic, glow, outline glow, bloom, soft focus, RGB split, pixelate, dither, duotone, CRT screen, heat haze, film grain, noise, texture and ripple](docs/media/effects-gallery.png)

| Light and glass | Colour and texture | Motion and distortion |
| --- | --- | --- |
| Glass, Frosted glass | Duotone, Dither | Ripple, Heat haze |
| Metal, Holographic | Noise, Film grain | Shimmer (one sweep of light) |
| Glow, Outline glow | Texture, Pixelate | CRT screen |
| Bloom, Soft focus | RGB split | Progressive blur, Progressive background blur |

### Shadows and blurs

Drop shadows with spread (negative spread included), inner shadows, layer blur and background blur. A drop shadow can also be kept from showing through see-through fills.

![An inset card made with two inner shadows, a card with a soft spread shadow, and a frosted bar blurring the picture behind it](docs/media/shadows-and-blurs.png)

<img src="docs/media/effects-menu.png" alt="The Effects menu: drop shadow, inner shadow, layer blur and background blur, then every shader effect with a short description" width="420">

## Shader fills

Fills drawn by a small program that runs for every pixel, playing on the canvas: mesh gradients, aurora light, liquid noise, grain and halftone. Pick up to four colours and tune each program's settings.

![Five animated shader fills: mesh, aurora, liquid, grain and halftone](docs/media/shader-fills.gif)

### Write your own

A shader is a `.glsl` file in your vault holding the body of a WebGL 1 fragment shader. Declare a setting with a comment and it appears in the properties panel; save the file and every design using it redraws.

```glsl
uniform float u_bands; // 1..20 = 6 Bands
void main() {
	float t = fract(v_uv.y * u_bands + u_time * 0.2);
	gl_FragColor = vec4(dc_ramp(t), 1.0);
}
```

A program that reads the layer (`dc_image`) or what is behind it (`dc_backdrop`) becomes an effect instead of a fill:

```glsl
uniform float u_amount; // 0..1 = 0.5 Amount
void main() {
	vec4 c = dc_image(v_uv);
	float grey = dot(c.rgb, vec3(0.299, 0.587, 0.114));
	gl_FragColor = vec4(mix(c.rgb, vec3(grey), u_amount), c.a);
}
```

Programs get the layer's size, the time, a seed, your colours and helpers for noise, blurs and edge lighting. **Fill › Shader › New shader file…** starts one from a commented template.

## In your vault

### The notes behind every design

The **Notes** tab in the left panel shows what a design, or the selected frame, is connected to: the decisions about it, the notes that embed or link it, and the notes its layers point to. Click one to open it in a tab, ⌘-click to open it to the right, or right-click to open it in a new tab, below or in a new window.

![The Notes tab for a Cart frame: one decision, a sprint review note that embeds the frame, and three notes linked from its layers, beside the Cart frame on the canvas with a decision mark next to its name](docs/media/notes-tab.png)

- **Decisions.** Choose **New decision for this frame** to start a note beside the design, linked to the frame. Beside a frame's name, a scales icon counts its decisions and a page icon counts the notes behind it. A sheet, or anything else without a name above it, has the page icon at its corner. Rest on an icon to read how the notes begin, and click a note to open it, or ⌘-click to open it to the right. With one note, clicking the icon opens it. Decisions start from your own templates. The arrow beside the button lists them and has **Edit the template**, which copies the built-in one into your templates folder to change. Add more and choose between them; the folder is set in settings. Templates can use `{{frame}}`, `{{design}}`, `{{designLink}}`, `{{title}}` and `{{date}}`.
- **Comments are notes.** Press `C`, or go to **Review**, and click a layer to pin a comment to it, with a priority if it matters. Click other layers to mention them, and use **+** to attach images, files and notes; replies take the same. Drag the box aside when it covers something. The switch in the box makes it a comment for people or a request for an agent. Commenting stays on until you press Escape or pick another tool. Each comment is a small note in a **Comments** folder beside the design, so you can open, search and link it like any other. A solid pin needs you, one with its colours swapped is waiting on someone else or on you to send it, and a sparkle marks agents. Pins show in Review, and `⇧ C` shows or hides them in any mode. Click one to read the thread with the layer it's about, reply (`⌘ ↩`), step through comments, or **Resolve & next**. Review's panel lists threads under **Agents**, **People** and **All**, what needs you first, with resolved ones a click away; the mode switch counts what needs you. Comments are signed with your name, so others syncing the vault or the repository can tell who wrote what: it comes from your Git settings until you set one from the menu at the top of Review (or in settings), and the comment box asks for it if there's none. Agents read open comments with the rest of the context, and can comment, reply and resolve; their comments are marked as written by an agent.
- **Ask agents on the canvas.** Write a request on a layer and send it, or gather a few and send them together from the foot of Review. The agent answers on the pin and leaves it open for you to check. Reply there to ask for a change, or resolve it. In the box, `@` mentions a layer, `/` adds a skill, and **+** attaches images, files and notes. Choose where it goes: a new agent on the model you pick, any Claude session already open in Terminus, whichever group it is in, a prompt to copy, or **Don't send, add to list** to keep it for later. **Hand to agent** in a comment's thread passes a teammate's comment on, and the answer lands in the same thread.
- **Context for every layer.** At the top of the right panel, **Linked notes** links the selected layer to as many notes as you need: a brief, research, a spec. Agents read them before they design, and they show in the Notes tab. Select a layer in any mode and click the note button beside it to open them; a screen has them by its name.
- **Text from notes.** Link a text layer to a note's section (`Copy deck#Hero`), block (`Copy deck#^tagline`) or property, and a change in either updates the other: edit the copy in the note and every design that uses it follows, or edit the text on the canvas and the note is updated. Link it however suits you:
  - **Choose from a list.** At the top of the right panel, **Text from** lets you pick the note, then the part of it. Each part shows the words it holds.
  - **A whole frame at once.** Right-click a frame and choose **Link text to a note…**. Every text layer gets a row, already matched to the note's headings and properties by name. Change any row, add a new heading for a layer, and pick whether the words come from the note or from the design.
  - **Drag and drop.** Drag a heading from the Outline, or a `[[Note#Heading]]` link, onto a text layer.
- **Agents use them too.** Before designing, agents read the same notes: the brief, the copy and the decisions. They can write new notes, point text layers at them, and record decisions the way you would.

### Version history

A design's history comes from Git. Click the history button in the toolbar (or choose **Version history** from the canvas's right-click menu, the tab's menu, the command palette, or a design's **⋯** menu in **All designs**), and its commits open in a tab, following the design through renames. Pick one to see it beside the commit before, or beside the design as it is now, with what changed marked: added layers in green, removed in red and changed in amber.

On a page with many frames, the comparison opens on the first frame that changed and steps through the rest with `←` `→`; frames without changes step back. The list of changes beside it names each changed layer and what changed about it, such as **Moved 24 right** or **Fill #5b4fe0 → #3b82f6**: click one, or press `↓`, to zoom to it. Scroll to pan, pinch or `⌘`-scroll to zoom, and both sides move together so the same spot lines up. Switch to **Swipe** to see one view and drag a divider between before and after, which shows small shifts best. **Uncommitted changes** sits at the top while the design differs from its last commit; **Commit…** commits that design alone. Any commit can be restored, whole or in part: **Restore…** asks whether to bring back the layer or frame in view or the whole design, and what happens to the current one. **Replace it** puts the earlier one in its place. **Keep both** leaves the current one alone and adds the earlier frame beside it, named with its date, or saves the earlier design as a new file.

Commit however you like: from here, from the terminal, or with a Git plugin that commits on a schedule. If the vault isn't a Git repository yet, the tab offers to set one up. History needs the desktop app and Git installed.

### Embed designs in notes

Put an embed in a note and the design shows there, effects and all. Change the design and the note follows.

| To show | Write |
| --- | --- |
| A design's first page | `![[Showcase.design]]` |
| Another page | `![[Showcase.design#Checkout/]]` |
| One frame, sheet or other layer | `![[Showcase.design#Home]]` |
| A frame on a certain page | `![[Showcase.design#Checkout/Home]]` |
| Any of these at a set width, in pixels | `![[Showcase.design#Home\|400]]` |

Names are the ones in the Layers panel, and capitals don't matter. A slash after a name means a page, so `#Checkout/` is the page and `#Checkout` is a frame of that name if there is one. When frames on different pages share a name, put the page in front, or you get the one on the first page. Without the `!` you get a link that opens the design there.

When the frame is part of a prototype, it plays right in the note: its buttons move between frames, and a small bar goes back, restarts, plays full screen or opens the design.

A design much larger than the note, such as a user flow, gets zoom buttons when you point at it. Hold Ctrl or Cmd and scroll, or pinch, to zoom; drag to pan once zoomed; or open it full screen, where scrolling zooms by itself and `+`, `-` and `0` work too. It is drawn afresh at every zoom, so small text stays sharp.

![A note embedding a frame from a design: as the name, button colour and a shape change in the design, the picture in the note updates](docs/media/note-embed.gif)

### Capture a website

Enter a web address, a local server (`localhost:3000`, a network address, or just `:3000`) or an HTML file (a full path, a `file://` link, or one picked from the vault), choose a width and capture the page as editable layers: text you can edit, auto layout where the page uses flexbox, and its repeated colours, sizes and spacing as tokens.

**Inspect**, beside the address, shows an element's size, spacing and styles as you point at it. Click one to capture just that element.

The page's images and icons are saved in a folder for each site, such as `Captures/example.com`, where Obsidian puts your attachments. Capturing the same page again reuses the files that are already there. To keep them somewhere else, choose **In the folder set below** in the settings and type a folder: `Captures/{{site}}` is beside the design, `../assets` is up one level and `/Assets/web` starts from the vault root. `{{site}}` and `{{design}}` stand for their names.

![The capture tab loading a landing page, then the design it was captured into, with a card's title selected in the layers panel](docs/media/website-capture.gif)

### Bring in designs from other apps

Design Canvas doesn't open other apps' own file formats, but most design apps can copy or export a frame as SVG.

- **Paste an SVG** onto the canvas, or run the command **Import SVG as layers** for an SVG file in your vault. Shapes, paths and text come in as editable layers, and the import rebuilds what it can of the structure: backgrounds become frames that hold their contents, layers stacked with equal gaps get auto layout, and icons drawn more than once become one component with instances. Shapes with holes stay one editable path, and a filled outline that is really a line becomes a line again. A short report says how many pictures came in as images and how many shapes look like text turned into outlines. Pictures are saved in `assets/<design>` beside the design, as are images you paste or drop; **Where to save imported files** in the settings changes that.
- **Ask an agent** when the other app has its own agent tools connected. The agent reads the design there, then rebuilds it here with auto layout, components and variables, following the built-in guide for bringing in designs.
- **Place a PNG** as an image to trace over when neither is available.

### Dev

**Dev** (`⌥ 5`) shows sizes and positions within the frame, type, colours with the tokens behind them, effects, and the layer's own CSS, read-only. Click any value to copy it, and hover another layer to see the distance to it, or select two to see the space between them. A selected frame shows its padding and gaps on the canvas, with their token names. With nothing selected, the panel lists the page's frames and the design's tokens.

### Export

- PNG, JPG or WebP with every fill and effect, at 0.5x to 4x
- PDF: select several frames to get one document with a page each, every page the frame's size
- SVG with gradients, shadows, inner shadows and blurs; shader fills come in as pictures
- HTML or JSX with CSS: flexbox from auto layout, CSS grid from grid layout, custom properties from tokens

### From design to code

The **Code** section in Dev copies a frame as code or saves it beside the design.

- **Real elements.** Layers named Button, Nav, Header, Footer, Sidebar, Section, List or Form become those elements, the largest text becomes headings, and picture layers become images.
- **Components stay components.** In JSX, each component is written once as a function. Its text layers become props, its variants become a prop each, and every instance becomes a use of it with only what it changes.
- **Tokens stay tokens.** Bound colours, radii and gaps become CSS custom properties, with a block for each mode.

**Build in your codebase.** Right-click a frame and choose **Build in your codebase…** (also in the Code section, and the command **Build the selected frame in your codebase**). Pick your app's folder and an agent builds the frame in that codebase:
- It looks around first and writes the screen in your app's own framework and style.
- It reuses your components and maps the design's tokens to your theme.
- It works from a picture of the frame, the notes behind it (brief, copy, decisions and open comments) and the generated code.
- When it's done, it compares its result with the picture.

Choose what wins where the design and your code differ:
- **Keep your codebase's look** (the default): your components and tokens stay as they are, and the design gives the layout and content. The agent lists where its build looks different from the design.
- **Match the design exactly**: the design's colours, sizes and shapes win. The agent adds styles or variants where your components differ, without changing how they look elsewhere.

Anything you write in Instructions wins over either choice.

With Terminus, choose who builds it: a new agent on the model you pick, which asks before it changes your code, or a Claude session already open there, which keeps its own permissions and needs the design tools connected. Without Terminus, copy the prompt and give it to an agent of your own that has the design tools connected.

### Also in your vault

- Link layers to notes, keep templates, and turn a note into a design
- A read-only viewer on mobile
- With [Vault Publisher](https://community.obsidian.md/plugins/vault-publisher), notes that embed a design, page or frame publish with the picture in place. Prototypes publish as a picture of their first screen

## Working with agents

Design Canvas runs a small agent server so coding agents that speak MCP can design with you. Agents can read the layer tree, edit layers in batches, take screenshots, get a frame handed over to build in code, check shader programs and read built-in design guides. They also read the notes behind a design: what its layers link to, the notes that embed it and the decisions about it, and they can follow links from there.

Agents build with auto layout: the built-in guides tell them to make every container a frame with a direction, gap and padding, so a design they make stays tidy when you change its content. If an edit leaves a frame with layers placed side by side by hand, the agent is told which frame and the auto layout that would hold it.

A pixel character walks to whatever an agent is working on and says what it is doing, so you can watch the design come together. A moving outline marks the layers being changed, and they light up briefly when the work is done. Click the character to hide it from its menu, or press `⇧ ⌘ \`. It stays at its work when you look elsewhere: a marker at the edge of the canvas points to it, and a click takes you there. When there is nothing to do, it waits in Review: say hello.

![An agent building a profile card on the canvas: the character walks to each new layer and says what it is adding, then the card turns to liquid glass](docs/media/agent.gif)

1. Open **Settings › Design Canvas › Agent server** and turn it on.
2. Under **Connect an agent**, copy the command or configuration for your agent.
3. Ask the agent to design something in a `.design` file.

**Test the connection** in the same settings checks the server and, on networks with a proxy, whether `127.0.0.1` is left out of it.

### With Terminus

With the [Terminus](https://community.obsidian.md/plugins/terminus) plugin, a note can become a design, and one design can have a team of agents.

**Design a note.** Right-click a note and choose **Design this in Terminus…** (also the command **Design this note in Terminus**). A new design is made beside the note and embedded at its end, and an agent reads the note and the notes it links to, then designs it in the note's own words. You watch it fill in, in the note.

**Send frames to agents.** Right-click a frame, or several, and choose **Send to agents in Terminus…** (also the command **Send selected frames to agents in Terminus**).

<p>
<img src="docs/media/terminus-menu.png" width="330" alt="The canvas menu for a selected frame, with Send to agents in Terminus near the bottom">
<img src="docs/media/terminus-dialog.png" width="470" alt="The Send to agents dialog: Variations chosen, three agents with the directions Refine, Bolder and New layout, a brief, and Start 3 agents">
</p>

- **Variations:** copies of the frame go beside it, one per agent, and each agent takes its own direction: refine, bolder, new layout, simpler, playful, denser, or its own call.
- **Split the work:** each selected frame goes to its own agent, which keeps it consistent with the others through the design's tokens, components and text styles.
- **One brief** for all of them, and up to six agents.
- **A model and a place**, in the menu under the brief: Claude Code's default, or Fable, Opus, Sonnet or Haiku, which the dialog remembers, in a new Terminus group or as tabs in one that is open already.

The agents start as Claude Code sessions in Terminus. Each gets a colour, its own character on the canvas and its own connection, and can change only its own frames. Design tools run without asking; anything else waits for you in the Terminus agent inbox. Click an agent's character to show its terminal.

**Requests join the design's group.** An agent started from a request or from **Build in your codebase** opens as a tab in the Terminus group about that design, when one is open, and in a new group otherwise. The menu on the send button picks another group or a new one, remembered for that design, and the model. This needs a Terminus that can add to an open group; with an older one, each agent opens in a group of its own.

![Three agents working on copies of a sign-up form at once, each with its own coloured character: one refines it, one makes it bolder and dark, one centres it on a soft lilac card](docs/media/terminus-agents.gif)

## Shortcuts

| Tools | | Edit | | View | |
| --- | --- | --- | --- | --- | --- |
| Move | `V` | Duplicate | `⌘ D` | Pan | `Space` drag |
| Scale | `K` | Group | `⌘ G` | Zoom | `⌘` scroll |
| Frame | `F` | Frame selection | `⌥ ⌘ G` | Zoom to fit | `⇧ 1` |
| Rectangle | `R` | Auto layout | `⇧ A` | Zoom to selection | `⇧ 2` |
| Ellipse | `O` | Use as mask | `⌃ ⌘ M` | Hide or show all panels | `⌘ \` |
| Text | `T` | Create component | `⌥ ⌘ K` | Show grid | `⌘ '` |
| Pen | `P` | Find | `⌘ F` | Hide agent character | `⇧ ⌘ \` |
| Comment | `C` | Paste to replace | `⇧ ⌘ R` | Page map | `⇧ M` |
| Design mode | `⌥ 1` | Review mode | `⌥ 2` | Show all links | `⇧ P` |
| Copy properties | `⌥ ⌘ C` | Paste properties | `⌥ ⌘ V` | Go back | `⌥ ⌘ ←` |
| Prototype mode | `⌥ 4` | Dev mode | `⌥ 5` | Show or hide pins | `⇧ C` |
| Icon | `I` | Pick a colour | `⌃ I` | Flow mode | `⌥ 3` |

With nothing selected, the properties panel lists every shortcut.

## Privacy and network use

Your designs are plain files in your vault, and nothing in them is sent anywhere unless you ask:

- **New versions:** once a day the plugin asks GitHub (`api.github.com`) for the number of its latest release, and shows it at the bottom of the properties panel when it is later than yours. Nothing about you or your designs is sent. Turn it off with **Tell me about new versions** in the settings.
- **Agent server:** off until you turn it on. It listens only on `127.0.0.1` and needs a token you can change at any time.
- **Website capture:** loads the address you enter and saves that page's images into your vault. HTML files on your computer are read from disk.
- **Skills:** to list the skills you can add to a request, the plugin reads their names and descriptions from `~/.claude` (your skills, and those of the Claude Code plugins you turned on) and from `.claude/skills` in your vault and codebase folder. Desktop only.
- **Fonts:** the font list reads the names of the fonts on your computer.
- **Icon sets:** downloaded from the jsDelivr CDN only when you choose a set in **Download icon sets**.
- **Version history:** read from Git on this computer with `git log`, `git show` and `git status`. The plugin commits only when you choose **Commit…**, and it never fetches or pushes.

There is no telemetry.

## Building from source

```sh
npm install
npm run build   # type-checks and bundles main.js
npm test        # runs the engine tests
```

## License

[MIT](LICENSE). Third-party code and data are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Install

Design Canvas is in Obsidian's community plugins:

1. Open **Settings › Community plugins** and choose **Browse**.
2. Search for **Design Canvas**, then choose **Install** and **Enable**.

Or open [Design Canvas in the community plugin directory](https://community.obsidian.md/plugins/design-canvas).

The first time it runs, Design Canvas offers a welcome design: a page each for layout, components and tokens, effects, shader fills, shadows and blurs, agents and your vault, with sticky notes of things to try. It is only added to your vault if you open it, at the top as `Welcome to Design Canvas.design`. Open it later with the **Open welcome design** command or from the plugin's settings.

Create a design of your own with the **Create new design** command, or from the pen icon at the bottom of the ribbon. Its menu also has **New design in…**, which lets you name the design, choose its folder, give it a folder of its own and start a brief note beside it. The menu also starts a design from a template, captures a website, and reopens your five most recent designs.

**All designs** (at the top of the same menu, or the **Open all designs** command) shows every design in the vault as a grid of pictures, newest edit first. Search by name or folder, keep to one folder, and right-click a design to open it to the right, in a new window or with the usual file actions. An empty page offers the same with **Or open another design**.
