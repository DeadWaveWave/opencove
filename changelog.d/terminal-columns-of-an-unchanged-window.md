### Fixed

- Terminal: a window whose size has not changed keeps its columns and rows when it is measured again. Before, when text was drawn without the graphics card, rounding could leave one column unused and add it at a later measurement, for example at the next reconnect, so the program in the terminal was resized without a reason.
