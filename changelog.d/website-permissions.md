### Changed

- Website windows: the question of a page that asks for a permission waits 5 minutes for your answer instead of 30 seconds. Without an answer the page still gets nothing.
- Website windows: the question says in plain words what the page wants, for example "Camera", "Microphone" or "Location". Camera and microphone have separate answers now, so a site with a remembered answer for them asks once more.
- Website windows: a private window no longer offers "Remember", because it never kept the answer. An answer there counts only for the page that asked.

### Fixed

- Website windows: a site that looks at its permission sees what you allowed. Before, it always read "denied", so an allowed site could not show notifications or the names of your cameras and microphones.

### Security

- Website windows: a remembered permission counts only for the site itself. Before, a sandboxed page with an address of that site, or an empty frame that another site put into its page, got the permission without a question.
