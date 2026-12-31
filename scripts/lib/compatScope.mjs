// Which files `compat:check` scans. The naming check shares this list: it leaves `cove:m0:` to the
// compatibility check only in files that check actually reads.

export function isCompatScannedFile(path) {
  return (
    path.startsWith('src/') &&
    /\.tsx?$/.test(path) &&
    !/\.d\.ts$/.test(path) &&
    !/\.(?:spec|test)\.tsx?$/.test(path)
  )
}
