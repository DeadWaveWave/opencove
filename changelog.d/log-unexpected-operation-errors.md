### Changed

- Worker output: when an operation fails unexpectedly, the Worker writes one line to its standard error with the operation, the error type and the system error code, without the error message or any payload. A managed SSH Worker keeps it in `managed-worker.log`; the desktop app shows it when it was started from a terminal.
