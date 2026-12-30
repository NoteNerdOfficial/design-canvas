# Design Canvas plan

An agent-first design canvas inside Obsidian. Frames, auto layout and components, website capture into editable layers, and an MCP server so coding agents can read and edit designs. It is an original tool with its own look. It does not copy any other product's code, assets or visual design.

## Principles

- **Open files.** Designs are plain JSON (`.design`) in the vault, readable in git diffs and linkable from notes.
- **Engine first.** `src/engine/` has no Obsidian imports. The document model, commands, rendering, hit testing and snapping can be tested on their own.
- **Every change is a command.** The UI, keyboard, MCP server and future scripting all go through the same editor API, with undo and redo.
- **Feel is the product.** Drags, snapping, cursors and selection rules get as much attention as features.
- **Obsidian-native.** Colours come from the theme, plus embeds, links and templates.

## Architecture

| Layer | Choice |
|---|---|
| Document model | Flat map of typed nodes (page, frame, group, rect, ellipse, line, text; later image, component, instance), transactions with undo and redo |
| Rendering | Own Canvas2D renderer with a camera (pan and zoom), HiDPI, overlays in screen space; WebGL later if needed |
| Layout | `yoga-layout` (MIT, WASM) for auto layout in Phase 2 |
| Text | Canvas measurement with wrapping; a shaping library later |
| UI | Obsidian `TextFileView`: canvas, layers panel, properties panel, floating toolbar |
| Website capture | Desktop only: Electron `<webview>`, injected DOM walker (rects, computed styles, text runs, images, SVG), turned into nodes |
| Agent control | Local MCP server (HTTP on localhost) started by the plugin |
| Export | SVG, PNG, PDF; HTML/CSS and React from frames |

Obsidian rule: load Node and Electron modules with `require()`, never `import()`, and gate them behind `Platform.isDesktop`.

## Phases

### Phase 0: Spike
- [x] Plugin scaffold (esbuild, TypeScript, eslint with the obsidianmd config)
- [x] `.design` file type with its own view, saved to the vault
- [x] Canvas with pan and zoom; select and move shapes

### Phase 1: Core editor (weeks 2 to 5)
- [x] Tools: move, frame, rectangle, ellipse, line, text, hand
- [x] Layer tree: frames clip content, groups, nesting, z-order
- [x] Selection rules: click selects a top-level layer, double-click drills in, Cmd-click selects deep, shift adds, marquee
- [x] Transforms: move, resize (8 handles, Shift keeps the ratio, Alt resizes from the centre), rotate (Shift snaps to 15°)
- [x] Smart guides: snap edges and centres to siblings and parent; pixel grid rounding
- [x] Properties panel: position, size, rotation, opacity, radius, fills, strokes, effects (drop shadow, layer blur), text style
- [x] Number fields you can scrub by dragging their label
- [x] Layers panel: tree, rename, hide, lock, drag to reorder or reparent; auto layout listed in the order it flows
- [x] Undo and redo, copy, cut, paste (and paste plain text as a text layer), duplicate, Alt-drag duplicate
- [x] Keyboard shortcuts: tools, nudge, group, ungroup, frame selection, z-order, zoom to fit or selection
- [x] Align and distribute
- [x] Export the selection as PNG (2x) or SVG
- [x] Canvas background follows the theme or a per-design colour; text placed on the canvas defaults to a readable colour
- [x] Images (drop or paste from the vault)
- [x] Equal-spacing guides and Alt-hover distance measurements

### Phase 2: Auto layout and components (weeks 5 to 8)
- [x] Auto layout: direction, gap, padding, alignment, hug, fill and fixed sizing (built-in layout engine)
- [x] Resizing constraints for children of normal frames
- [x] Components, instances, overrides, variants
- [x] Variables and tokens with light and dark modes

### Phase 3: MCP and agent workflow (weeks 6 to 9, alongside Phase 2)
- [x] Local MCP server with tools: read tree, batch edit, screenshot a node, get styles and variables
- [x] Agents design from a prompt; the same commands as the UI

### Phase 4: Website capture (weeks 8 to 11)
- [x] URL bar view with viewport presets
- [x] Webview loads the page, the injected walker records boxes, styles, text, images and SVG
- [x] Conversion: drop wrappers that draw nothing, flex containers become auto layout, repeated subtrees become candidate components
- [x] Capture at several widths, one frame each

### Phase 5: Obsidian-native features (weeks 10 to 12)
- [x] Embed frames in notes (`![[file.design#Frame]]`) with live previews
- [x] Links from layers to notes
- [x] Templates; turn a note into a design

### Phase 6: Feel and polish (ongoing)
- [x] Smooth drags, snapping thresholds, cursor states, 60 fps on large files (cached frame bitmaps, text layout cache; about 58 fps panning 6,400 layers)
- [x] Code export (HTML or JSX with CSS: flexbox from auto layout, custom properties from variables; `get_code` agent tool)
- [x] Read-only viewer on mobile (pan, pinch, double tap to zoom to a frame, tap to follow links; capture and the agent server stay desktop-only)

### Phase 7: Workspace and assets
- [x] Copies of top-level frames get the next free number; layers inside frames keep their name
- [x] Floating panels over a full-size canvas; properties in the usual order (alignment, position and size, auto layout, appearance, fill, stroke, effects, export)
- [x] Toolbar: shapes menu (rectangle, ellipse, line, polygon, star, arrow), capture button, sticky notes, find, assets
- [x] Left panel tabs: Layers and Assets (components with previews; tokens one set at a time, a row for each family, in the mode the selection sees)
- [x] Tokens from captured websites: repeated colours, type sizes, radii and spacing become variables bound to the layers
- [x] Agent design guides: layout, spacing, type, colour, components and variables, checking work with screenshots, guides per kind of screen
- [x] Pen tool: paths drawn point by point, with point editing

### Phase 8: Pages, properties and agents on the canvas
- [x] Panel header: the open panel's title on the left, icon buttons for Layers, Assets and Pages on the right
- [x] Dropdowns and menus drawn by the plugin instead of the system's
- [x] One shortcut hides every panel and the toolbar, for a clear canvas
- [x] Properties panel: header with the layer and a create-component button; alignment; position with rotation, rotate 90° and flips; layout with direction, a nine-point alignment grid, gap or space between/around, padding per side, fill and hug; appearance with opacity, radius per corner, visibility and clipping; ellipse arcs; fill, stroke and effects; code (format, copy, save, capture); export (scale, format, export N layers); link
- [x] Pages: add, rename, reorder, duplicate and delete pages; each has its own canvas
- [x] Capture: choosing a size resizes the browser preview to that width
- [x] Captured images: a folder per site, named by what they are, identical files reused, with a setting for the folder
- [x] Agent companion: a pixel character on the canvas that moves to what an agent is working on and says what it is doing
- [x] Design systems: starting token sets (colours, type, radii, light and dark) and their rules, from an MIT-licensed collection
- [x] Bringing designs in from other apps: SVG import, and a guide for agents converting a design through the other app's own agent tools
- [x] Pages live in the layers panel's title: a switcher with rename, reorder, duplicate, delete and add (no separate tab)
- [x] Scale tool (K): handles scale a layer with everything in it, strokes, corners, text and spacing included
- [x] Nothing-selected panel: the page (name, background, snapping), its token sets, and shortcuts by group
- [x] Layers list: nesting guides, lighter weights, accent icon on the selection
- [x] Gradient fills: linear, radial and angular, with a stop bar, angle and per-stop opacity; in SVG, PNG and CSS
- [x] Gradients placed on the canvas: ends, centre, ellipse and stops as handles, in SVG and CSS too
- [x] Strokes on chosen sides of frames and rectangles, with a weight for each
- [x] Start and end points on lines and open paths: round, square, and arrow, triangle, reversed triangle, circle and diamond heads, in SVG and code too
- [x] Shader fills: built-in programs (mesh, aurora, grain, liquid, halftone) and .glsl files in the vault with declared settings, playing on the canvas; agents check programs with check_shader
- [x] Shader effects on whole layers and frames: glass and frosted glass (read the backdrop), metal, holographic, glow, outline glow, bloom, soft focus, shimmer, RGB split, pixelate, dither, duotone, CRT screen, heat haze, film grain, ripple, and .glsl effect programs that read the layer or its backdrop
- [x] Shader playback: loop, or play once and rest on the last frame (a single shine), with replay
- [x] Inner shadows, shadow spread and background blur; progressive layer and background blur, noise and texture effects
- [x] Boolean shapes: union, subtract, intersect and exclude as a group setting that keeps its shapes editable
- [x] Masks: a layer masks the layers above it in its group by its alpha (⌃⌘M)
- [x] Blend modes per layer
- [x] Grid layout: auto layout in rows of equal columns, with row and column gaps; CSS grid in code

### Phase 9: Show, discuss and compare
- [x] Prototypes: click actions (go to a frame, back, open a note or link) with transitions, arrows on the canvas, full-screen play, playable embeds in notes, agent support
- [x] Text and effect styles: shared, with changed-state, update, reset, detach; in Assets; agent ops
- [x] Select matching layers and batch rename
- [x] Inspect for developers: read-only facts with tokens, own CSS, hover distances
- [x] Image crop, paste to replace, page map
- [x] Copy and paste properties (⌥⌘C, ⌥⌘V), to any number of layers
- [x] Paste into another frame at the same place; a colour picked from the screen for the selection (⌃I)
- [x] Auto layout drags: neighbours glide, a stable place to land, dragged layers above the rest
- [x] SVG import: holes as path contours, lines from filled outlines, a report, and files in a folder for each design
- [x] Remove component, for people and agents; detach instance for agents
- [x] Going back after a jump (⌥⌘←): page, view and selection
- [x] Instances: swap, push changes to the main component, select all
- [x] Component properties: words, whether a layer shows, and which component an instance inside is
- [x] Component configuration: a description and a link to documentation, shown on instances
- [x] Variants: added from the canvas or the panel, with properties to name and set
- [x] Linked libraries: components, tokens and styles from another design, copied in, with updates to review and take, in a tab of their own
- [x] Comments as notes
- [x] Visual history and compare
- [x] Review: agents, people and all in one list, one comment tool, pins that say whose turn it is, hand a comment to an agent
- [x] Agents' answers: Markdown kept and shown, in full in the Review list, previewed at the pin or in a notice; replies choose which session they go to
- [x] New agents join the design's open Terminus group as a tab, or a group picked in the menu, with the model in the same menu
- [x] Typography: font list with custom fonts kept in the vault, type settings (basics, a font's own features, variable axes), text options in SVG and CSS; type previews in Assets
- [x] Modes: edit rules per mode, remembered panels, one Review list, Dev with tokens, code and export, prototype checks

### Phase 10: Flows and handoff notes
- [x] Flow mode with a Flow kit tab: flow shapes, wireframe parts, annotations, sheets, templates in three looks, My kit
- [x] Connectors that follow what they join, with labels; pluses that add the next step or connect
- [x] Sheets with sections and a status that can change in Dev; a readiness list
- [x] Annotations and sheets as vault notes, both ways; notes dragged in as cards
- [x] Connectors to prototype links and back; `.canvas` import and export
- [x] Agents: read a flow, build one, and a handoff with the sheet, annotations and open questions
- [x] Several linked notes on one layer
- [x] Flow kit in four short lists with previews; wireframe tray over the toolbar with blocks, keyboards and screen sizes
- [x] Block styles (Muted, Paper, Bright) and hand-drawn strokes with a wobble setting
- [x] Areas: regions behind everything that carry what is in them, drawn, put round a selection or made from a frame
- [x] Connectors that bend at every run, with snapping to the gaps between frames, or find their own way round them
- [x] Markers, gestures and status icons; sheets with icons, chips and rows; a Handoff view with actions

## How we work

- One `SPEC` note per phase; build, then verify in the Demo vault with the `obsidian-verify` skill.
- `npm test` runs the engine tests; `npm run build` type-checks and bundles.
