### Fixed

- CLI: `opencove node list` and `opencove tree` say when they leave out a window of a kind this version does not know, because a newer OpenCove saved it. One line names the windows, and the JSON result adds `unlistedNodes` with their `id`, `kind`, `title` and `spaceId`; it has that key only when there is such a window. Before, they left it out without a word, and `tree` called a Space with only such a window empty.
