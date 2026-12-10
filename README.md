# PrintScale

**Draw, measure and print at true physical size.** PrintScale is a static, offline-friendly drawing board for real paper: every line, shape and text block is measured in centimetres, and the PDF export is exactly 1:1.

Open `index.html` and start drawing — there is no build step and no server required.

![PrintScale screenshot](docs/screenshot.png)

## Features

- **Paper sizes** — A0–A6, B4/B5, Letter, Legal, Tabloid, Executive and custom sizes, in portrait or landscape.
- **Real measurements** — lines show length and angle; rectangles and ellipses show width × height; polylines and freehand strokes show their total length. Text size is set in millimetres.
- **Drawing tools** — select/move, line, rectangle, ellipse, polyline, freehand pen, text and image.
- **Precise editing** — numeric fields for position, size, line length, angle and rotation. Hold <kbd>Shift</kbd> while drawing for 15° angle steps or a square/circle.
- **Styling** — pen colour, width in mm, solid/dashed/dotted/dash-dot, fill colour and fill opacity, object opacity, arrowheads, and optional measurement labels.
- **Text** — sans, serif or mono fonts; size, colour, alignment, wrapping width and rotation.
- **Images** — drop files onto the page, paste from the clipboard, or use the Image tool. Fit, cover or stretch, with optional aspect-ratio lock.
- **Layers** — reorder, hide, lock and select objects.
- **Guides** — metric grid, margin guides, snapping, rulers and a printable 10 cm check ruler.
- **Units** — work in centimetres, millimetres or inches; the document stays accurate when you switch.
- **Undo/redo** and **autosave** to local storage.
- **Export** — vector PDF (exact scale), SVG (sized in mm), PNG, a project JSON file, or print directly from the browser.
- **Responsive** — works on phones and tablets as well as desktop.

## Quick start

1. Download or clone the repository.
2. Open `index.html` in a modern browser.
3. Pick a paper size, choose a tool and draw. Values in the side panel and the status bar are real measurements.
4. Click **Download PDF (exact scale)** when you are ready to print.

The old `main.html` URL redirects to `index.html`.

### URL parameters

- `?demo=1` loads the example document.
- `?paper=a3&orientation=landscape` opens a specific paper size.

## Printing at true size

1. Click **Download PDF (exact scale)**.
2. In the print dialog choose **100%** or **Actual size** — never “Fit to page” or “Shrink oversized pages”.
3. Use plain paper of the same size as the document (A4 by default).
4. Check the printed **10 cm ruler** (enable *10 cm ruler* in the Paper panel) with a real ruler. If it is short or long, the printer is scaling the page.

The PDF is generated with the exact paper dimensions in millimetres, so it prints correctly in any PDF viewer that honours page size. Browser printing also sets the page size, but PDF gives the most predictable result. Most printers cannot print to the very edge of the paper; keep important content inside the margin guides.

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| <kbd>V</kbd> | Select tool |
| <kbd>L</kbd> / <kbd>R</kbd> / <kbd>E</kbd> | Line / rectangle / ellipse |
| <kbd>P</kbd> / <kbd>F</kbd> / <kbd>T</kbd> | Polyline / freehand / text |
| <kbd>I</kbd> | Insert image |
| <kbd>G</kbd> | Toggle snapping |
| <kbd>Del</kbd> / <kbd>Backspace</kbd> | Delete selection |
| <kbd>Ctrl</kbd>+<kbd>D</kbd> | Duplicate selection |
| Arrow keys | Nudge selection (<kbd>Shift</kbd> = 10×) |
| <kbd>[</kbd> / <kbd>]</kbd> | Send backward / bring forward |
| <kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> | Undo / redo |
| <kbd>Ctrl</kbd>+<kbd>0</kbd> | Fit page |
| <kbd>Ctrl</kbd>+<kbd>+</kbd> / <kbd>Ctrl</kbd>+<kbd>−</kbd> | Zoom in / out |
| <kbd>Ctrl</kbd>+<kbd>P</kbd> | Print at true size |
| <kbd>Ctrl</kbd>+<kbd>S</kbd> | Save project file |
| <kbd>Enter</kbd> | Finish a polyline |
| <kbd>Esc</kbd> | Cancel drawing / clear selection |

While drawing a line, hold <kbd>Shift</kbd> to snap to 15° steps. While dragging a shape, <kbd>Shift</kbd> makes it square. While rotating, <kbd>Shift</kbd> snaps to 15°.

## Project files

**Save project** writes a `.json` file containing the paper settings, styles and every object. **Open project** restores it. Dropping a `.json` file onto the page also opens it. Images are embedded in the project as data URLs, so a project file is self-contained (but can become large).

The current document is also autosaved in the browser’s local storage. Clearing site data removes it, so use project files for anything important.

## How measurements work

- Geometry is stored internally in centimetres.
- The screen is rendered at 96 px per inch (37.795 px per cm), so the on-screen ruler matches a physical ruler at 100% zoom.
- The PDF is drawn in millimetres with jsPDF; page dimensions come from the selected paper size, not from the screen.
- Dimension labels, arrowheads, dashes and image placement are all converted from the same centimetre values, so preview and export stay consistent.

### About the 10 cm ruler

Enable **10 cm ruler** to draw a check ruler near the bottom of the page. It prints in the PDF, SVG and browser print. Measure it with a real ruler after printing; if it is not 10 cm, your printer or PDF viewer is scaling the page.

## Development

```
index.html            app shell and panels
css/styles.css        layout, responsive rules and print styles
js/app.js             state, drawing, rendering and exports
vendor/jspdf.umd.min.js  vendored jsPDF 2.5.1 (MIT)
test/selftest.html    in-browser self-test
main.html             redirect for the old entry point
```

No package manager, bundler or network connection is needed. jsPDF is vendored so the app works offline.

### Running the self-test

Serve the folder (the test loads the app in an iframe, so `file://` restrictions apply):

```bash
python3 -m http.server 8000
# then open http://localhost:8000/test/selftest.html
```

The page reports pass/fail for paper sizes, geometry, text wrapping, serialization, undo/redo, pointer drawing, resizing (including rotated shapes), units and exports. To run it headlessly:

```bash
chrome --headless --no-sandbox --disable-gpu \
  --virtual-time-budget=8000 --dump-dom \
  http://localhost:8000/test/selftest.html
```

### Notes

- Preview text uses the system’s Helvetica/Times/Courier fallbacks; PDF text uses the built-in PDF fonts. Line breaks are measured with the canvas API and are shared by both paths.
- The PDF uses jsPDF’s built-in Latin fonts. Accented Latin text works, but non-Latin scripts (CJK, Cyrillic, Greek, Arabic, etc.) may not export correctly. Convert such text to an image if you need an exact PDF.
- Rotated shapes are exported as filled/stroked polygons in the PDF; rotated images are rasterised and rotated on a canvas before being placed.
- Browser print hides the grid, margin guides and selection handles unless **Print grid** is enabled, so the printed page contains only the drawing (and the optional grid and ruler).

## License

MIT — see [LICENSE](LICENSE). Original concept and version by [trikos529](https://github.com/trikos529); rebuilt and expanded in 2026.
