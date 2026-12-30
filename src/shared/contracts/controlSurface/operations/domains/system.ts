import * as z from 'zod'
import { defineOperation } from '../defineOperation'
import { noInput, normalizeNoInput } from '../noInput'
export const systemCapabilitiesOperation = defineOperation({
  input: noInput,
  normalize: normalizeNoInput,
  errors: [],
  id: 'system.capabilities',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'Get protocol features, build identity and runtime readiness',
})
export const systemHomeDirectoryOperation = defineOperation({
  input: noInput,
  normalize: normalizeNoInput,
  errors: [],
  id: 'system.homeDirectory',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'Get the Worker home directory, hostname and platform',
})
export const systemPingOperation = defineOperation({
  input: noInput,
  normalize: normalizeNoInput,
  errors: [],
  id: 'system.ping',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'Check Worker reachability and return its time and process id',
})
export const systemOperationsOperation = defineOperation({
  id: 'system.operations',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'List the operations registered in this Worker runtime',
  input: z.object({}),
  errors: [],
})
export const systemOperationDescribeOperation = defineOperation({
  id: 'system.operation.describe',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'Describe a registered operation and its JSON input schema',
  input: z.object({ id: z.string() }),
  errors: [],
})
export const systemWhoamiOperation = defineOperation({
  id: 'system.whoami',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'Describe the authenticated caller and its scope without revealing credentials',
  input: z.object({
    includeTree: z
      .boolean()
      .optional()
      .describe('Include admission census occupants for the caller’s whole quota tree'),
  }),
  errors: [],
})
export const systemOperations = [
  systemWhoamiOperation,
  systemOperationsOperation,
  systemOperationDescribeOperation,
  systemCapabilitiesOperation,
  systemHomeDirectoryOperation,
  systemPingOperation,
] as const
