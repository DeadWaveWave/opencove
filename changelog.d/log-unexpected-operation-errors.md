### Changed

- Worker output: when an operation fails unexpectedly, the Worker writes one line to its standard error with the operation, the error type and the system error code, without the error message or any payload. A managed SSH Worker keeps it in `managed-worker.log`.
- Issue reports: a report now holds these lines, and the one about a terminal that could not be started, for the Worker on your computer, from its `runtime-diagnostics.log`. The same failure is written there at most once a minute, with a count of the ones left out.
