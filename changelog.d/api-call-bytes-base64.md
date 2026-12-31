### Added

- CLI: `opencove api call filesystem.readFileBytes … --bytes base64` prints the bytes of a file as `{"bytes":{"base64":"…"}}`. The output is about a third longer than the file, not 13 times as long, and files above 36 MB work. Without the option such a file is refused at once, with exit code 2 and the command that prints it.

### Deprecated

- CLI: without `--bytes base64`, `opencove api call filesystem.readFileBytes` and `filesystem.readFileBytesInMount` still print one JSON key per byte. This form will change to base64 in a later version, so a run that uses it prints one line on stderr.
