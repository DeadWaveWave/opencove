### Fixed

- CLI: of several `opencove terminal restart` calls for one terminal at the same moment, one that came too late to stop the old terminal now answers `terminal.restart_superseded` and names the new terminal. Before, it answered `session.not_found`.
