### Changed

- CLI: a file, Git or GitHub request that another Worker did not answer in time fails with `worker.request_timeout` and exit code 124, no longer with `worker.unavailable`. When a change was sent, the error says that it may have been made.

### Fixed

- Remote Workers: a slow connection no longer ends the reading of a file while data still arrives.
- Remote Workers: a file, Git or GitHub request that got no answer in time no longer says that the Worker is unavailable. A read says that the time ran out; a change asks to check whether it was made.
