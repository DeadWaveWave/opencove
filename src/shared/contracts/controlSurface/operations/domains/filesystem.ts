import { normalizeFilesystemReadFileBytes } from '../filesystemEntryHandlersNormalize'
import { normalizeFilesystemCreateDirectory } from '../filesystemEntryHandlersNormalize'
import { normalizeFilesystemCopyEntry } from '../filesystemEntryHandlersNormalize'
import { normalizeFilesystemMoveEntry } from '../filesystemEntryHandlersNormalize'
import { normalizeFilesystemRenameEntry } from '../filesystemEntryHandlersNormalize'
import { normalizeFilesystemDeleteEntry } from '../filesystemEntryHandlersNormalize'
import { normalizeFilesystemReadFileBytesInMount } from '../filesystemMountByteReadHandlersNormalize'
import { normalizeFilesystemCreateDirectoryInMount } from '../filesystemMountEntryHandlersNormalize'
import { normalizeFilesystemDeleteEntryInMount } from '../filesystemMountEntryHandlersNormalize'
import { normalizeFilesystemCopyEntryInMount } from '../filesystemMountEntryHandlersNormalize'
import { normalizeFilesystemMoveEntryInMount } from '../filesystemMountEntryHandlersNormalize'
import { normalizeFilesystemRenameEntryInMount } from '../filesystemMountEntryHandlersNormalize'
import {
  normalizeFilesystemReadDirectory,
  normalizeFilesystemReadFileText,
  normalizeFilesystemStat,
} from '../filesystemHandlersNormalize'
import {
  normalizeFilesystemReadDirectoryInMount,
  normalizeFilesystemReadFileTextInMount,
  normalizeFilesystemStatInMount,
} from '../filesystemMountReadHandlersNormalize'
import { normalizeFilesystemWriteFileTextInMount } from '../filesystemMountWriteHandlersNormalize'
import { codeFrom, defineOperation } from '../defineOperation'
import { noInput } from '../noInput'
import * as z from 'zod'
import { normalizeWriteFileTextPayload } from '../filesystemNormalize'
export const filesystemCanonicalPathOperation = defineOperation({
  input: z.object({
    path: z.string().trim().min(1).describe('Absolute path of an approved directory'),
  }),
  normalize: (input): { path: string } => input,
  errors: ['common.approved_path_required'],
  id: 'filesystem.canonicalPath',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'Get the real path of an approved directory, with symlinks resolved',
})
export const filesystemCopyEntryOperation = defineOperation({
  input: z.object({
    sourceUri: z.string().describe('Source file URI within approved roots'),
    targetUri: z.string().describe('Destination file URI within approved roots'),
  }),
  normalize: normalizeFilesystemCopyEntry,
  errors: ['filesystem.copy_entry_failed'],
  id: 'filesystem.copyEntry',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Copy a file or directory between URIs within approved roots',
})
export const filesystemCopyEntryInMountOperation = defineOperation({
  input: z.object({
    mountId: z
      .string()
      .describe('Mount identifier to resolve before accessing the repository or file'),
    sourceUri: z.string().describe('Source file URI within approved roots'),
    targetUri: z.string().describe('Destination file URI within approved roots'),
  }),
  normalize: normalizeFilesystemCopyEntryInMount,
  errors: ['filesystem.copy_entry_failed', 'worker.unavailable', 'worker.request_timeout'],
  id: 'filesystem.copyEntryInMount',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Copy a file or directory between URIs within one mount root',
})
export const filesystemCreateDirectoryOperation = defineOperation({
  input: z.object({ uri: z.string().describe('File URI within approved roots') }),
  normalize: normalizeFilesystemCreateDirectory,
  errors: ['filesystem.create_directory_failed'],
  id: 'filesystem.createDirectory',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Create a directory at a file URI within approved roots',
})
export const filesystemCreateDirectoryInMountOperation = defineOperation({
  input: z.object({
    mountId: z
      .string()
      .describe('Mount identifier to resolve before accessing the repository or file'),
    uri: z.string().describe('File URI within approved roots'),
  }),
  normalize: normalizeFilesystemCreateDirectoryInMount,
  errors: ['filesystem.create_directory_failed', 'worker.unavailable', 'worker.request_timeout'],
  id: 'filesystem.createDirectoryInMount',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Create a directory within a local or remote mount root',
})
export const filesystemDeleteEntryOperation = defineOperation({
  input: z.object({
    uri: z.string().describe('File URI within approved roots'),
    recursive: z
      .boolean()
      .optional()
      .describe(
        'False deletes only an empty directory, true its contents too; omit to use the trash where there is one',
      ),
  }),
  normalize: normalizeFilesystemDeleteEntry,
  errors: ['filesystem.delete_entry_failed'],
  id: 'filesystem.deleteEntry',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Delete a file or directory within approved roots',
})
export const filesystemDeleteEntryInMountOperation = defineOperation({
  input: z.object({
    mountId: z
      .string()
      .describe('Mount identifier to resolve before accessing the repository or file'),
    uri: z.string().describe('File URI within approved roots'),
    recursive: z
      .boolean()
      .optional()
      .describe(
        'False deletes only an empty directory, true its contents too; omit to use the trash where there is one',
      ),
  }),
  normalize: normalizeFilesystemDeleteEntryInMount,
  errors: ['filesystem.delete_entry_failed', 'worker.unavailable', 'worker.request_timeout'],
  id: 'filesystem.deleteEntryInMount',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Delete a file or directory within a local or remote mount root',
})
export const filesystemMoveEntryOperation = defineOperation({
  input: z.object({
    sourceUri: z.string().describe('Source file URI within approved roots'),
    targetUri: z.string().describe('Destination file URI within approved roots'),
  }),
  normalize: normalizeFilesystemMoveEntry,
  errors: ['filesystem.move_entry_failed'],
  id: 'filesystem.moveEntry',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Move a file or directory between URIs within approved roots',
})
export const filesystemMoveEntryInMountOperation = defineOperation({
  input: z.object({
    mountId: z
      .string()
      .describe('Mount identifier to resolve before accessing the repository or file'),
    sourceUri: z.string().describe('Source file URI within approved roots'),
    targetUri: z.string().describe('Destination file URI within approved roots'),
  }),
  normalize: normalizeFilesystemMoveEntryInMount,
  errors: ['filesystem.move_entry_failed', 'worker.unavailable', 'worker.request_timeout'],
  id: 'filesystem.moveEntryInMount',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Move a file or directory between URIs within one mount root',
})
export const filesystemMutationCapabilitiesOperation = defineOperation({
  input: noInput,
  normalize: () => undefined,
  errors: [],
  id: 'filesystem.mutationCapabilities',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'List supported file mutation options and protocol capabilities',
})
export const filesystemReadDirectoryOperation = defineOperation({
  input: z.object({
    uri: z.string(),
    maxEntries: z.number().optional(),
  }),
  normalize: normalizeFilesystemReadDirectory,
  invalidInputCode: codeFrom(normalizeFilesystemReadDirectory, 'common.unexpected'),
  errors: ['filesystem.read_directory_failed'],
  id: 'filesystem.readDirectory',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'List directory entries at a file URI within approved roots',
})
export const filesystemReadDirectoryInMountOperation = defineOperation({
  input: z.object({
    uri: z.string(),
    mountId: z.string(),
    maxEntries: z.number().optional(),
  }),
  normalize: normalizeFilesystemReadDirectoryInMount,
  invalidInputCode: codeFrom(normalizeFilesystemReadDirectoryInMount, 'common.unexpected'),
  errors: ['worker.unavailable', 'worker.request_timeout', 'filesystem.read_directory_failed'],
  id: 'filesystem.readDirectoryInMount',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'List directory entries within a local or remote mount root',
})
export const filesystemReadFileBytesOperation = defineOperation({
  input: z.object({ uri: z.string().describe('File URI within approved roots') }),
  normalize: normalizeFilesystemReadFileBytes,
  errors: ['filesystem.read_file_bytes_failed'],
  id: 'filesystem.readFileBytes',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'Read binary file contents within approved roots',
})
export const filesystemReadFileBytesInMountOperation = defineOperation({
  input: z.object({
    mountId: z
      .string()
      .describe('Mount identifier to resolve before accessing the repository or file'),
    uri: z.string().describe('File URI within approved roots'),
  }),
  normalize: normalizeFilesystemReadFileBytesInMount,
  errors: ['filesystem.read_file_bytes_failed', 'worker.unavailable', 'worker.request_timeout'],
  id: 'filesystem.readFileBytesInMount',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'Read binary file contents within a local or remote mount root',
})
export const filesystemReadFileTextOperation = defineOperation({
  input: z.object({
    uri: z.string(),
    maxBytes: z.number().optional(),
  }),
  normalize: normalizeFilesystemReadFileText,
  invalidInputCode: codeFrom(normalizeFilesystemReadFileText, 'common.unexpected'),
  errors: ['filesystem.read_file_text_failed'],
  id: 'filesystem.readFileText',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'Read text from a file URI within approved roots',
})
export const filesystemReadFileTextInMountOperation = defineOperation({
  input: z.object({
    uri: z.string(),
    mountId: z.string(),
    maxBytes: z.number().optional(),
  }),
  normalize: normalizeFilesystemReadFileTextInMount,
  invalidInputCode: codeFrom(normalizeFilesystemReadFileTextInMount, 'common.unexpected'),
  errors: ['worker.unavailable', 'worker.request_timeout', 'filesystem.read_file_text_failed'],
  id: 'filesystem.readFileTextInMount',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'Read file text within a local or remote mount root',
})
export const filesystemRenameEntryOperation = defineOperation({
  input: z.object({
    sourceUri: z.string().describe('Source file URI within approved roots'),
    targetUri: z.string().describe('Destination file URI within approved roots'),
  }),
  normalize: normalizeFilesystemRenameEntry,
  errors: ['filesystem.rename_entry_failed'],
  id: 'filesystem.renameEntry',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Rename a file or directory within approved roots',
})
export const filesystemRenameEntryInMountOperation = defineOperation({
  input: z.object({
    mountId: z
      .string()
      .describe('Mount identifier to resolve before accessing the repository or file'),
    sourceUri: z.string().describe('Source file URI within approved roots'),
    targetUri: z.string().describe('Destination file URI within approved roots'),
  }),
  normalize: normalizeFilesystemRenameEntryInMount,
  errors: ['filesystem.rename_entry_failed', 'worker.unavailable', 'worker.request_timeout'],
  id: 'filesystem.renameEntryInMount',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Rename a file or directory within a local or remote mount root',
})
export const filesystemStatOperation = defineOperation({
  input: z.object({
    uri: z.string(),
  }),
  normalize: normalizeFilesystemStat,
  errors: ['filesystem.stat_failed'],
  id: 'filesystem.stat',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'Get file or directory metadata within approved roots',
})
export const filesystemStatInMountOperation = defineOperation({
  input: z.object({
    uri: z.string(),
    mountId: z.string(),
  }),
  normalize: normalizeFilesystemStatInMount,
  errors: ['worker.unavailable', 'worker.request_timeout', 'filesystem.stat_failed'],
  id: 'filesystem.statInMount',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'Get file or directory metadata within a local or remote mount root',
})
export const filesystemWriteFileTextOperation = defineOperation({
  id: 'filesystem.writeFileText',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Write text to a file URI',
  input: z.object({
    uri: z.string().describe('File URI within approved roots'),
    content: z.string().describe('Complete new file contents'),
    overwrite: z.boolean().optional().describe('Whether an existing file may be replaced'),
  }),
  normalize: normalizeWriteFileTextPayload,
  errors: ['filesystem.write_file_text_failed'],
})
export const filesystemWriteFileTextInMountOperation = defineOperation({
  input: z.object({
    uri: z.string(),
    mountId: z.string(),
    content: z.string(),
    overwrite: z.boolean().optional(),
  }),
  normalize: normalizeFilesystemWriteFileTextInMount,
  errors: ['worker.unavailable', 'worker.request_timeout', 'filesystem.write_file_text_failed'],
  id: 'filesystem.writeFileTextInMount',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Write file text within a local or remote mount root',
})
export const filesystemOperations = [
  filesystemCanonicalPathOperation,
  filesystemCopyEntryOperation,
  filesystemCopyEntryInMountOperation,
  filesystemCreateDirectoryOperation,
  filesystemCreateDirectoryInMountOperation,
  filesystemDeleteEntryOperation,
  filesystemDeleteEntryInMountOperation,
  filesystemMoveEntryOperation,
  filesystemMoveEntryInMountOperation,
  filesystemMutationCapabilitiesOperation,
  filesystemReadDirectoryOperation,
  filesystemReadDirectoryInMountOperation,
  filesystemReadFileBytesOperation,
  filesystemReadFileBytesInMountOperation,
  filesystemReadFileTextOperation,
  filesystemReadFileTextInMountOperation,
  filesystemRenameEntryOperation,
  filesystemRenameEntryInMountOperation,
  filesystemStatOperation,
  filesystemStatInMountOperation,
  filesystemWriteFileTextOperation,
  filesystemWriteFileTextInMountOperation,
] as const
