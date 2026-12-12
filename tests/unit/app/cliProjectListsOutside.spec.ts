// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, project } from './cliIdentity.helpers'

/**
 * space list and worktree list read one project. Outside OpenCove they never let the Worker pick
 * an "active" project: the only project, or a refusal that offers the caller's command per project.
 */

const other = { ...project, id: 'project-other', name: 'Docs', path: '/docs' }
const operation = { 'space list': 'space.list', 'worktree list': 'worktree.list' } as const

it.each(Object.entries(operation))(
  '%s outside OpenCove reads the only project',
  async (path, id) => {
    const f = identityFixture(false)
    expect(await run(path.split(' '), f.io)).toBe(0)
    expect(f.requests.filter(r => r.id === id).map(r => r.payload)).toEqual([
      { projectId: project.id },
    ])
  },
)

it.each(Object.entries(operation))(
  '%s outside OpenCove with several projects asks for --project',
  async (path, id) => {
    const f = identityFixture(false)
    f.values['project.list'] = { projects: [project, other] }
    const field = path === 'space list' ? 'id' : 'path'
    expect(await run([...path.split(' '), '--fields', field], f.io)).toBe(6)
    const error = f.error()
    expect(error.message).toMatch(new RegExp(`^${path} needs --project`))
    expect(error.next).toEqual([
      `opencove ${path} --fields ${field} --project ${project.id}`,
      `opencove ${path} --fields ${field} --project ${other.id}`,
      'opencove project list',
    ])
    expect(f.requests.some(r => r.id === id)).toBe(false)
  },
)

it.each(Object.entries(operation))(
  '%s inside OpenCove reads the caller project',
  async (path, id) => {
    const f = identityFixture(true)
    f.values['project.list'] = { projects: [project, other] }
    expect(await run(path.split(' '), f.io)).toBe(0)
    expect(f.requests.filter(r => r.id === id).map(r => r.payload)).toEqual([
      { projectId: project.id },
    ])
  },
)
