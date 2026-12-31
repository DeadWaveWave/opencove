import {
  getControlSurfaceOperation,
  type OperationAvailability,
} from '../../../shared/contracts/controlSurface/operations'

/** The Workers that offer an operation which is not for every Worker. */
const OFFERED_BY: Record<Exclude<OperationAvailability, 'always'>, string> = {
  'desktop-managed-worker': 'the Worker that the desktop app starts',
  'managed-runtime': 'a Worker that OpenCove manages over SSH',
  'worker-process': 'a Worker that is a process of its own',
  debug: 'a Worker with its debug operations on',
}

/** Why a Worker of a supported version does not know an operation. */
export function missingOperationMessage(id: string): string {
  const availability = getControlSurfaceOperation(id)?.availability ?? 'always'
  return availability === 'always'
    ? `The connected OpenCove Worker is older than this CLI and does not support ${id}. Restart or update OpenCove.`
    : `The connected OpenCove Worker does not offer ${id}. Only ${OFFERED_BY[availability]} does.`
}
