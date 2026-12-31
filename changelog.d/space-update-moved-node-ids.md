### Changed

- CLI: selecting a window or Space by name makes one request fewer.
- Diagnostics: a managed SSH host whose running service cannot prove which deployment it belongs to is logged as `runtime_identity_unproven` instead of `runtime_legacy` in `runtime-diagnostics.log`. What Settings shows is unchanged.

### Removed

- CLI: `opencove space update` no longer returns `movedNodeIds`, which was always empty. A script that asks for it with `--fields movedNodeIds` on this command gets a usage error (exit 2).
