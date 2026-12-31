### Changed

- CLI: a request that another Worker did not answer in time fails with `worker.request_timeout` and exit code 124, no longer with `worker.unavailable`. When the request was a change, the error says that it may have been made.

### Fixed

- Remote Workers: a slow connection no longer ends the reading of a file while data still arrives.
- Remote Workers: a request that got no answer in time says so, no longer that the Worker is unavailable.
