### Fixed

- Terminals: glyph textures no longer pile up in GPU memory. Long coloured output is now limited, and zooming the canvas gives back the memory of the old size.
- Terminals: output with many colours or characters no longer shows wrong glyphs for a moment when the glyph cache reorganizes itself, and no longer makes every later frame redraw the whole terminal.
