import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const CANVAS_DIR = 'src/contexts/workspace/presentation/renderer/components/workspaceCanvas/'

// Panning and zooming render no card. React Flow's own hooks (`useStore`, `useViewport`,
// `useNodesData`, ...) notify on every frame of either, so the cards take nothing from it but a
// type, the portal they are drawn in and the instance, which notifies nobody.
const HARMLESS = new Set(['Node', 'ViewportPortal', 'useReactFlow'])

describe('the subscriptions of the cards', () => {
  it('take nothing from React Flow that notifies on every frame', () => {
    const files = execFileSync(
      'git',
      [
        'ls-files',
        '--cached',
        '--others',
        '--exclude-standard',
        `${CANVAS_DIR}glance/`,
        `${CANVAS_DIR}view/farTiles.ts`,
        `${CANVAS_DIR}view/WorkspaceFarView.tsx`,
      ],
      { encoding: 'utf8' },
    )
      .split('\n')
      .filter(file => /\.tsx?$/.test(file) && !/\.spec\./.test(file))
    expect(files.length).toBeGreaterThan(20)

    const taken = files.flatMap(file =>
      [...readFileSync(file, 'utf8').matchAll(/import ([^']*?) from '@xyflow\/react'/gu)].flatMap(
        ([, names = '']) =>
          names
            .replaceAll(/[{}]|\btype\b/gu, '')
            .split(',')
            .map(name => name.trim())
            .filter(name => name.length > 0 && !HARMLESS.has(name))
            .map(name => `${file}: ${name}`),
      ),
    )
    expect(taken).toEqual([])
  })
})
