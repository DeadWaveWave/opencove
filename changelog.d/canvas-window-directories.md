### Fixed

- Canvas: moving a window inside its Space, or about the root canvas, no longer asks about a directory mismatch and is no longer refused. Only a move to another Space, or out of one, is checked.
- Canvas: in a project without a local folder, terminals and agents on the root canvas are no longer treated as running in the wrong directory. They can be put into a Space of the same location and moved out again without a warning, a refusal or a mismatch badge, and wrong badges left by earlier versions are corrected.
- Canvas: a trailing slash, or a different letter case on Windows, no longer counts as a different directory when windows are moved or a Space is created.
