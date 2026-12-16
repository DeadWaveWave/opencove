// Artificial agy: reports its run state with OSC 7501 in its own output, as agy 1.5.32 does with
// AGY_CLI_OSC7501=on. Each input line names the next report; `noise` is another program's report.
import assert from 'node:assert/strict'
import { createInterface } from 'node:readline'

const [provider] = process.argv.slice(2)
assert.equal(process.env.NODE_ENV, 'test')
assert.equal(provider, 'antigravity')

const report = fields => process.stdout.write(`\u001b]7501;${fields}\u0007`)
const REPORTS = {
  work: 'app=antigravity:state=working',
  ask: 'app=antigravity:state=blocked:kind=permission',
  done: 'app=antigravity:state=idle',
  noise: 'app=other:state=working',
}

report(REPORTS.done)
process.stdout.write('AGY_STUB_READY\n')
for await (const line of createInterface({ input: process.stdin })) {
  const fields = REPORTS[line.trim()]
  if (fields) {
    report(fields)
    process.stdout.write(`REPORTED ${line.trim()}\n`)
  }
}
