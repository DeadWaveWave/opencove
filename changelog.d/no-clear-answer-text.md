### Fixed

- Desktop: when a change gets no clear answer, the message is translated and says that the change may have been made and should be checked before you repeat it.
- Remote Workers: the same message appears when another Worker did not answer whether it started a terminal or an agent. Before, it only said that the Worker is unavailable.
- Desktop: a read whose connection broke or whose answer could not be read says that the Worker is unavailable. Before, it asked you to check the status of an operation. The Web client says the same of an answer that it could not read.
- Web client: a change whose connection breaks says that it may have been made, and a read says that the Worker is unavailable. Before, both showed the browser's own text, such as "Failed to fetch".
- Desktop: a change without a clear answer is no longer called failed. Before, the message started with a sentence such as "Terminal launch failed:" and then said that the terminal may have started.
- Desktop, Web client: the errors of creating a Space, of copying the last message, of switching a session, of the updater, of the issue report, of plugins and of the diagnostics page are shown in the language of the app. "Worker is unavailable" is translated too.
