import type { FileSystemStat, StatInput } from '../../../../shared/contracts/dto'
import { createLocalFileSystemPort } from '../../infrastructure/localFileSystemPort'
import { statUseCase } from '../../application/usecases'
export type { ApprovedWorkspaceStore } from '../../../workspace/infrastructure/approval/ApprovedWorkspaceStore'

export async function statNativePath(input: StatInput): Promise<FileSystemStat> {
  return statUseCase(createLocalFileSystemPort(), input)
}
