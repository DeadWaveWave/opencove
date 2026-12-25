import { describe, expect, it } from 'vitest'
import { readActionResult } from './actionResult'

describe('what came out of an action', () => {
  it.each([
    [['✓ 19 passed (141ms)'], '19 passed'],
    [['✗ 2 failed (63ms)', 'svg.spec.ts'], '2 failed'],
    [['Test Files  1 passed (1)', '     Tests  19 passed (19)'], '19 passed'],
    [['Error: Exit code 1', 'src/a.ts:3:1 - error TS2345'], 'exit 1'],
    [['Error: Exit code 1', 'Tests  2 failed | 17 passed (19)'], '2 failed'],
    [['Found 3 errors in 2 files.'], '3 errors'],
    [['Found 2 warnings and 1 error.', 'Finished in 24ms on 17 files'], '1 error'],
    [['Running 126 tests using 4 workers', '126 passed (12.3s)'], '126 passed'],
    [['2 failed', '[chromium] › zoom.spec.ts:3:1 › zoom', '124 passed (12.3s)'], '2 failed'],
    // Without named browsers a title can look like a prompt.
    [['2 failed', 'src/zoom.spec.ts:3:1 › zoom › keeps 3 > 2', '124 passed (12.3s)'], '2 failed'],
    [['Running 126 tests using 4 workers', '… +40 lines', '126 passed (12.3s)'], '126 passed'],
    // Its line reporter moves the cursor first, which an agent's program may print as it came.
    [['\u001b[1A\u001b[2K  1 failed', 'zoom.spec.ts:3:1 › zoom', '2 passed (969ms)'], '1 failed'],
    [['svg   1.38s', 'heap  64 MB'], '1.38s'],
    [['p95 frame 6.1ms  (-38%)'], 'p95 6.1ms'],
    [['✓ built in 1.24s'], '1.24s'],
    [['Read 96 lines'], '96 lines'],
    [['Found 3 files'], '3 files'],
    [['Received 24.3KB (200 OK)'], '24.3KB'],
    [['Did 1 search in 3s'], '1 search'],
    [['Done (12 tool uses · 34.5k tokens · 1m 2s)'], '12 tool uses'],
    [['8 files changed, 412 insertions(+), 37 deletions(-)'], '8 files'],
    // One short row is the whole answer.
    [['v22.3.0'], 'v22.3.0'],
    [['Already up to date.'], 'Already up to date'],
  ])('%j is %s', (rows, result) => {
    expect(readActionResult(rows)).toBe(result)
  })

  it.each([
    [[]],
    [['(No output)']],
    [['Running…']],
    [['import { a } from "b"', 'export const c = a']],
    [['Retrying in 5s', 'Retrying in 10s']],
    [['a   1.2s   3.4s', 'b   1.1s   3.0s']],
    // The first row of an output that goes on says nothing about its end.
    [['RUN  v3.2.4 /repo', '… +8 lines']],
    [['> lumen@0.8.0 test']],
    [['{ "ok": true }']],
    // Something failed, whatever the last row says.
    [['1 failed, but not in the words of a test runner', '2 passed (969ms)']],
    // And here it may have failed where nothing shows it.
    [['Running 126 tests using 4 workers', '… +40 lines', '124 passed (12.3s)']],
    [['… +40 lines', 'zoom.spec.ts:3:1 › zoom', '124 passed (12.3s)']],
    [['124 passed (12.3s)']],
    [['error: a sentence that is far too long to stand beside the action on a card']],
  ])('%j has no result', rows => {
    expect(readActionResult(rows)).toBeNull()
  })
})
