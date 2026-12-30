export interface TerminalFileLinkOpenRequest {
  uri: string
  mountId: string | null
  /**
   * The file as it was printed, when its mount spells it another way (#995) and this computer can
   * read it without the mount. It is the file's URI in a Space that is not on the mount.
   */
  unmountedUri?: string
  kind?: 'file' | 'directory'
  line?: number
  column?: number
  lineEnd?: number
  columnEnd?: number
}
