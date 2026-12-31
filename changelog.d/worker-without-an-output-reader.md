### Fixed

- Worker: a log line that nobody reads any more no longer ends the Worker with its terminals. A Worker whose desktop app crashed now closes its files and terminals in order.
- Desktop: the app no longer shows "A JavaScript error occurred in the main process" (`write EPIPE`) after the program that started it stopped reading its output.
