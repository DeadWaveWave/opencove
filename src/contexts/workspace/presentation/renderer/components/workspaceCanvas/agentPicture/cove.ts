// The picture an agent keeps for life: a small cove, printed in dots. The id of the agent is the
// place, its state is the light.
import { drawFarLand, drawLandmark, drawShore } from './coveLand'
import { coveMood, type CoveState, type CoveTheme } from './coveMoods'
import { planCove } from './covePlan'
import { createPress, type CoveSheet, type Press } from './covePress'
import { drawBirds, drawSky } from './coveSky'
import { drawWater, mirrorLandmark } from './coveWater'

export interface CoveSubject {
  seed: string
  state: CoveState
}

export function composeCove(
  { seed, state }: CoveSubject,
  theme: CoveTheme,
  sheet: CoveSheet,
): Press {
  const press = createPress(planCove(seed, sheet.plain), coveMood(state, theme), sheet)
  drawSky(press)
  drawFarLand(press)
  if (!sheet.plain) {
    drawBirds(press)
  }
  drawWater(press)
  const foot = drawLandmark(press)
  if (!sheet.plain) {
    mirrorLandmark(press, foot)
    drawShore(press)
  }
  return press
}
