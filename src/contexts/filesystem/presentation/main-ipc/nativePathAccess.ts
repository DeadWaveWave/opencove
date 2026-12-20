import type { FileSystemStat, StatInput } from '../../../../shared/contracts/dto'
import type { FileSystemPort } from '../../application/ports'
import { statUseCase } from '../../application/usecases'
export type { ApprovedWorkspaceStore } from '../../../workspace/infrastructure/approval/ApprovedWorkspaceStore'

export async function statNativePath(
  fileSystem: FileSystemPort,
  input: StatInput,
): Promise<FileSystemStat> {
  return statUseCase(fileSystem, input)
}
