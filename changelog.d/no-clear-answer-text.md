### Fixed

- Desktop: when a change gets no clear answer, the message is translated and says that the change may have been made and should be checked before you repeat it.
- Remote Workers: the same message appears when another Worker did not answer whether it started a terminal or an agent. Before, it only said that the Worker is unavailable.
- Desktop: a read whose connection broke or whose answer could not be read says that the Worker is unavailable. Before, it asked you to check the status of an operation. The Web client says the same of an answer that it could not read.
- Web client: a change whose connection breaks says that it may have been made, and a read says that the Worker is unavailable. Before, both showed the browser's own text, such as "Failed to fetch".
