### Fixed

- Desktop start: when OpenCove cannot start, for example because its local Worker does not start, a dialog says why and where the log is, with "Try again", "Open log folder" and "Quit". Before, the start screen stayed open and spoke of an unavailable storage, or the app kept running with no window at all.
- Desktop start: OpenCove starts right after it was ended by force or replaced by another version. The start waits up to 10 seconds for the Worker of the earlier run to end or to answer. Before, it gave up at once.
