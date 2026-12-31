# Changelog fragments

A change that users can see gets one file here, in the same commit as the code. Do not edit `CHANGELOG.md` for it.

`changelog.d/canvas-pan-speed.md`:

```md
### Fixed

- Canvas: a trackpad swipe moves the canvas by the same distance at every zoom level.
```

- **Name:** lower-case words joined with `-`. It only has to be unique.
- **Category:** `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed` or `Security`. One file may hold several.
- **Text:** what changes for the user, not how it was built. Start with the area.
- **Pull request number:** leave it out. The release script takes it from the squash commit that added the file. Only an entry for a change that an earlier pull request made ends with that number, as `(#12)`.

`pnpm release:*` moves every fragment into the new version's section of `CHANGELOG.md` and deletes the files.
