// Chance that can be repeated: the same seed always gives the same place.
import { hash2 } from '../view/pixelWall/wallNoise'

export function hashText(text: string): number {
  let hash = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b)
  return (hash ^ (hash >>> 16)) >>> 0
}

/** Numbers from 0 to 1, one after the other. */
export function randomStream(seed: number): () => number {
  let turn = 0
  return () => {
    turn += 1
    return hash2(seed, turn)
  }
}

/** A soft line without repeats, from 0 to 1. */
export function softLine(seed: number, x: number): number {
  const cell = Math.floor(x)
  const t = x - cell
  const from = hash2(seed, cell)
  return from + (hash2(seed, cell + 1) - from) * t * t * (3 - 2 * t)
}
