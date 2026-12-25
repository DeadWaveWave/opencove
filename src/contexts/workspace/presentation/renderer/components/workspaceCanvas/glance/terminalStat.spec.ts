import { describe, expect, it } from 'vitest'
import { readTerminalStat } from './terminalStat'

function stat(screen: string, options?: { isAtPrompt?: boolean }): string | null {
  const found = readTerminalStat(screen.split('\n').slice(1, -1), options)
  return found && `${found.kind} | ${found.text} | ${found.tone}`
}

describe('what a test run comes down to', () => {
  it('Vitest: its tests, not its files', () => {
    expect(
      stat(`
 ✓ tests/canvas/camera.spec.ts (14 tests) 88ms
 ✓ …/handoff.spec.ts (19 tests) 141ms

 Test Files  12 passed (12)
      Tests  128 passed (128)
   Start at  02:56:54
   Duration  3.64s (transform 37%, environment 36%)

 PASS  Waiting for file changes...
`),
    ).toBe('tests | 128 passed | good')
    expect(
      stat(`
 Test Files  1 failed | 11 passed (12)
      Tests  2 failed | 125 passed | 1 skipped (128)
 ELIFECYCLE  Command failed with exit code 1.
`),
    ).toBe('tests | 2 failed | bad')
  })

  it('Vitest: green tests are no good news when a file or the run itself failed', () => {
    expect(
      stat(`
 Test Files  1 failed | 11 passed (12)
      Tests  126 passed (126)
`),
    ).toBe('tests | 1 file failed | bad')
    expect(
      stat(`
 Test Files  12 passed (12)
      Tests  126 passed (126)
     Errors  1 error
`),
    ).toBe('error | 1 error | bad')
    expect(
      stat(`
 Test Files  12 passed (12)
      Tests  126 passed (126)
 ELIFECYCLE  Command failed with exit code 1.
`),
    ).toBe('exit | exit 1 | bad')
  })

  it('says nothing good about a run that is still going, but a failure stays one', () => {
    expect(
      stat(`
 ❯ …/export.spec.ts 3/22
 Test Files 1 passed (12)
      Tests 17 passed (36)
`),
    ).toBeNull()
    expect(
      stat(`
 Test Files 1 failed | 1 passed (12)
      Tests 1 failed | 17 passed (36)
`),
    ).toBe('tests | 1 failed | bad')
    expect(
      stat(`
Test Suites: 1 passed, 1 of 12 total
Tests:       17 passed, 17 total
`),
    ).toBeNull()
    // Watch mode starts over: what is above belongs to the run before.
    expect(
      stat(`
      Tests  128 passed (128)
 RERUN  src/a.ts x1
`),
    ).toBeNull()
  })

  it('Jest', () => {
    expect(
      stat(`
Test Suites: 12 passed, 12 total
Tests:       1 skipped, 127 passed, 128 total
Snapshots:   0 total
Time:        3.21 s
Ran all test suites.
`),
    ).toBe('tests | 127 passed | good')
    expect(
      stat(`
Test Suites: 1 failed, 11 passed, 12 total
Tests:       1 failed, 127 passed, 128 total
`),
    ).toBe('tests | 1 failed | bad')
    expect(
      stat(`
Test Suites: 1 failed, 11 passed, 12 total
Tests:       127 passed, 127 total
`),
    ).toBe('tests | 1 file failed | bad')
  })

  it('Playwright', () => {
    expect(
      stat(`
Running 128 tests using 4 workers
  1 flaky
    [chromium] › tests/a.spec.ts:3:5 › opens
  3 skipped
  124 passed (12.3s)
`),
    ).toBe('tests | 124 passed | good')
    expect(
      stat(`
  2 failed
    [chromium] › tests/a.spec.ts:3:5 › opens ────────
    [chromium] › tests/b.spec.ts:9:5 › closes ───────
  126 passed (12.3s)
`),
    ).toBe('tests | 2 failed | bad')
  })

  it('Playwright: passes are no result while failures may stand above the screen', () => {
    const end = `
    [chromium] › tests/a.spec.ts:3:5 › opens ────────
    [chromium] › tests/b.spec.ts:9:5 › closes ───────
  3 skipped
  124 passed (12.3s)
`
    expect(stat(end)).toBeNull()
    expect(stat('\n  124 passed (12.3s)\n')).toBeNull()
    expect(stat(`\nRunning 129 tests using 4 workers${end}`)).toBeNull()
    expect(stat(`\nRunning 127 tests using 4 workers${end}`)).toBe('tests | 124 passed | good')
    expect(
      stat(`
  ✓  123 [chromium] › tests/a.spec.ts:3:5 › opens (1.2s)
  ✓  124 [chromium] › tests/b.spec.ts:9:5 › closes (0.8s)
  3 skipped
  124 passed (12.3s)
`),
    ).toBe('tests | 124 passed | good')
  })

  it('Playwright: a run that broke off, or that failed outside of its tests', () => {
    expect(
      stat(`
Running 126 tests using 4 workers
  126 passed (12.3s)
  1 error was not a part of any test, see above for details
`),
    ).toBeNull()
    expect(
      stat(`
Running 128 tests using 4 workers
  1 interrupted
    [chromium] › tests/a.spec.ts:3:5 › opens ────────
  102 did not run
  25 passed (12.3s)
`),
    ).toBeNull()
  })

  it('"0 failed" is no failure', () => {
    expect(stat('\n✓ 12 passed\n✗ 0 failed\n')).toBe('tests | 12 passed | good')
    expect(stat('\n✗ 0 failed\n')).toBeNull()
  })

  it('of several runs under one command the one that failed counts', () => {
    expect(
      stat(`
 Test Files  1 failed | 1 passed (2)
      Tests  2 failed | 10 passed (12)
 Test Files  12 passed (12)
      Tests  128 passed (128)
`),
    ).toBe('tests | 2 failed | bad')
    expect(
      stat(`
 Test Files  12 passed (12)
      Tests  128 passed (128)
=================== 1 failed, 11 passed in 3.21s ===================
`),
    ).toBe('tests | 1 failed | bad')
    expect(
      stat(`
test result: FAILED. 9 passed; 3 failed; 0 ignored; 0 measured; 0 filtered out
test result: FAILED. 4 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out
`),
    ).toBe('tests | 4 failed | bad')
  })

  it('Vitest: tests without their files are only half of it', () => {
    expect(stat('\n      Tests  126 passed (126)\n')).toBeNull()
  })

  it('pytest', () => {
    expect(
      stat(`
tests/test_a.py ....                                   [100%]
======================== 128 passed, 2 warnings in 3.21s ========================
`),
    ).toBe('tests | 128 passed | good')
    expect(
      stat(`
FAILED tests/test_a.py::test_b - assert 1 == 2
1 failed, 127 passed in 3.21s
`),
    ).toBe('tests | 1 failed | bad')
    expect(
      stat(`
=========================== 2 errors in 0.12s ===========================
`),
    ).toBe('tests | 2 errors | bad')
    expect(
      stat(`
!!!!!!!!!!!!!!!!!!!!!!!! KeyboardInterrupt !!!!!!!!!!!!!!!!!!!!!!!!
======================= 12 passed in 3.21s =======================
`),
    ).toBeNull()
  })

  it('cargo: every binary of a run whose start is on the screen', () => {
    const run = `
    Finished \`test\` profile [unoptimized + debuginfo] target(s) in 0.05s
     Running unittests src/lib.rs (target/debug/deps/lumen-1a2b)
test result: ok. 12 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.00s
     Running tests/export.rs (target/debug/deps/export-3c4d)
test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.02s
   Doc-tests lumen
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
`
    expect(stat(run, { isAtPrompt: true })).toBe('tests | 15 passed | good')
    // The next binary may still fail, and one above the screen would be missing from the sum.
    expect(stat(run)).toBeNull()
    expect(
      stat(
        `
test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.02s
`,
        { isAtPrompt: true },
      ),
    ).toBeNull()
    expect(
      stat(`
test result: FAILED. 11 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out
error: test failed, to rerun pass \`--lib\`
`),
    ).toBe('tests | 1 failed | bad')
  })

  it('go test: its own words, since it counts nothing', () => {
    const passed = `
ok      example.com/calc        0.003s
ok      example.com/util        (cached)
?       example.com/cmd [no test files]
`
    expect(stat(passed, { isAtPrompt: true })).toBe('tests | ok | good')
    expect(stat(passed)).toBeNull()
    expect(
      stat(
        `
--- FAIL: TestAdd (0.00s)
    add_test.go:9: got 3
FAIL
FAIL    example.com/calc        0.003s
ok      example.com/util        0.002s
FAIL
`,
        { isAtPrompt: true },
      ),
    ).toBe('tests | FAIL | bad')
    // The package that failed has scrolled away.
    expect(stat('\nok      example.com/util        0.002s\nFAIL\n', { isAtPrompt: true })).toBe(
      'tests | FAIL | bad',
    )
  })
})

describe('what a server or a build comes down to', () => {
  it('a server is its port while it runs', () => {
    const vite = `
  VITE v7.1.2  ready in 312 ms

  ➜  Local:   http://localhost:5173/
  ➜  Network: use --host to expose
[vite] hmr update …/useCamera.ts
`
    expect(stat(vite)).toBe('port | :5173 | null')
    // The prompt is back: nobody serves this any more.
    expect(stat(vite, { isAtPrompt: true })).toBe('time | 312ms | null')
    expect(
      stat(`
  ➜  Local:   http://localhost:5173/
^C
`),
    ).toBeNull()
    expect(
      stat(`
   ▲ Next.js 16.0.1 (Turbopack)
   - Local:        http://localhost:3001
   - Network:      http://192.168.1.4:3001
 ✓ Ready in 1.2s
`),
    ).toBe('port | :3001 | null')
  })

  it.each([
    ['INFO:     Uvicorn running on http://127.0.0.1:8000 (Press CTRL+C to quit)', ':8000'],
    ['Serving HTTP on 0.0.0.0 port 8000 (http://0.0.0.0:8000/) ...', ':8000'],
    ['Server listening on port 3000', ':3000'],
    ['* Listening on http://[::1]:3000', ':3000'],
    ['http://localhost:4321/', ':4321'],
  ])('%s', (line, text) => {
    expect(stat(`\n${line}\n`)).toBe(`port | ${text} | null`)
  })

  it.each([
    'Error: connect ECONNREFUSED 127.0.0.1:5432',
    'Port 3000 is in use, trying another one...',
    'GET http://localhost:3000/api/scenes 200 12ms',
    'Debugger listening on ws://127.0.0.1:9229/1a2b',
    'Error: listen EADDRINUSE: address already in use 127.0.0.1:3000',
    'connected to postgres at localhost:5432',
    'Running 30s test @ http://127.0.0.1:8080/index.html',
    'Waiting for http://localhost:3000 to be ready...',
    'Local time 12:30, build 5173',
  ])('no port: %s', line => {
    expect(stat(`\n${line}\n`)).toBeNull()
  })

  it.each([
    ['[process exited with code 0]', 'exit | exit 0 | good'],
    ['[process exited with code 143]', null],
    ['[nodemon] app crashed - waiting for file changes before starting...', null],
    ['[nodemon] clean exit - waiting for changes before restart', null],
    ["Failed running 'server.js'. Waiting for file changes before restarting...", null],
  ])('nobody serves the port any more after "%s"', (line, expected) => {
    const served = `\nServer listening on port 3000\n${line}\n`
    expect(stat(served)).toBe(expected)
    expect(stat(`${served}Server listening on port 3000\n`)).toBe('port | :3000 | null')
  })

  it('tsc: how many errors, or which one', () => {
    expect(
      stat(`
src/export/pdf.ts:18:7 - error TS2345: Argument of type 'VectorPath' is not assignable
Found 3 errors in 2 files.
`),
    ).toBe('error | 3 errors | bad')
    expect(stat('\nFound 0 errors. Watching for file changes.\n')).toBe('error | 0 errors | good')
    expect(stat('\nsrc/a.ts(3,1): error TS2345: Argument of type\n')).toBe('error | TS2345 | bad')
    expect(stat("\nsrc/a.ts(3,1): error TS1005: ';' expected.\n")).toBe('error | TS1005 | bad')
    expect(stat('\na1b2c3d fix the error TS2345: a path of the wrong type\n')).toBeNull()
    expect(
      stat(`
Found 3 errors. Watching for file changes.
File change detected. Starting incremental compilation...
`),
    ).toBeNull()
  })

  it('oxlint: its errors, also behind its warnings', () => {
    const lint = (found: string) => `
$ oxlint --max-warnings=0 .
${found}
Finished in 465ms on 6064 files with 113 rules using 4 threads.
`
    expect(stat(lint('Found 2 warnings and 1 error.'))).toBe('error | 1 error | bad')
    expect(stat(lint('Found 0 warnings and 12 errors.'))).toBe('error | 12 errors | bad')
    expect(stat(lint('Found 0 warnings and 0 errors.'))).toBe('error | 0 errors | good')
    // Many a project fails on a warning, so this is no good news.
    expect(stat(lint('Found 1 warning and 0 errors.'))).toBe('error | 1 warning | null')
  })

  it('a failed build is its exit code', () => {
    expect(
      stat(`
src/export/pdf.ts:18:7
error TS2345: Argument of type
'VectorPath' is not assignable

Found 1 error.
failed with exit code 2.
`),
    ).toBe('exit | exit 2 | bad')
  })

  it('a build that went through is the time it took', () => {
    expect(
      stat(`
vite v8.4.1 building client environment for production...
✓ 346 modules transformed.
✓ built in 1.24s
`),
    ).toBe('time | 1.24s | good')
    expect(stat('\nDone in 4.2s using pnpm v10.2.0\n')).toBe('time | 4.2s | null')
    expect(
      stat('\n    Finished `dev` profile [unoptimized + debuginfo] target(s) in 2.31s\n'),
    ).toBe('time | 2.31s | good')
  })

  it('Next forgets an error once it compiles again', () => {
    expect(stat('\nFailed to compile.\n')).toBe('error | failed to compile | bad')
    expect(
      stat(`
   - Local:        http://localhost:3000
Failed to compile.
 ✓ Compiled in 210ms
`),
    ).toBe('port | :3000 | null')
  })

  it.each([
    ['[process exited with code 1]', 'exit | exit 1 | bad'],
    ['[process exited with code 0]', 'exit | exit 0 | good'],
    ['exit status 1', 'exit | exit 1 | bad'],
    // Stopped by hand, which is no failure.
    ['ELIFECYCLE  Command failed with exit code 130.', null],
    ['✓ returns exit code 2 for an unknown command 3ms', null],
    ['Expected exit code 1, but got 0', null],
    ['a1b2c3d fix(cli): return exit code 1 on a bad flag', null],
    ['Exit with exit code 2 in case of fatal error', null],
    ['exit code 3221225786', null],
  ])('%s', (line, expected) => {
    expect(stat(`\n${line}\n`)).toBe(expected)
  })
})

describe('what a terminal does not say', () => {
  it.each([
    'dev@box:~/lumen$ git status',
    '[dev@box lumen]$ git status',
    '~/dev/lumen main ❯ git status',
    '❯ git status',
    '➜  lumen git:(main) ✗ git status',
    'PS C:\\dev\\lumen> git status',
    'C:\\dev\\lumen>git status',
    'dev@mac lumen % git status',
    '> lumen@0.8.0 lint /home/dev/lumen',
    'lumen ❯ git status',
    'lumen git:(main) $ git status',
    '[12:30] dev@box:~/lumen$ git status',
    'bash-5.2$ git status',
    'sh-5.1# git status',
    '╰─❯ git status',
    '└─$ git status',
    '(venv) dev@box:~/lumen$ git status',
    '(base) dev@mac lumen % git status',
    '(venv) PS C:\\dev\\lumen> git status',
  ])('a result above the command "%s" is an old one', command => {
    expect(
      stat(`
 Test Files  12 passed (12)
      Tests  128 passed (128)
${command}
On branch main
`),
    ).toBeNull()
  })

  it('an indented path with a ">" behind it is no command', () => {
    expect(
      stat(`
 Test Files  1 failed | 11 passed (12)
      Tests  2 failed | 125 passed (127)
   src/zoom.spec.ts > keeps the center
`),
    ).toBe('tests | 2 failed | bad')
  })

  it('a sentence about tests is not a result', () => {
    expect(
      stat(`
Tests 3 ways to draw a line
It failed 2 times before
5 passed the review
warn  POST …/ops 429 2ms
info  took 12ms
`),
    ).toBeNull()
    expect(stat('\n\n')).toBeNull()
  })
})
