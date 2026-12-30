import { expect, it } from 'vitest'
import * as dto from '../../../src/shared/contracts/dto'

// A value exported here makes every DTO a runtime dependency of each file that needs the value, and
// `vitest related` then selects about 1,200 specs for an edit to any DTO. The compiler refuses a
// value import only while each line of the barrel is `export type *`; this holds the lines.
it('exports types only', () => {
  expect(Object.keys(dto)).toEqual([])
})
