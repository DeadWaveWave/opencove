import { createContext, useContext } from 'react'
import type {
  PrepareWorkerEndpointInput,
  RepairWorkerEndpointInput,
  WorkerEndpointOverviewDto,
} from '@shared/contracts/dto'

export interface EndpointOverviewObservation {
  overviews: WorkerEndpointOverviewDto[]
  isLoading: boolean
  observationRevision: number
  error: string | null
  busyByEndpointId: Readonly<Record<string, 'prepare' | 'repair'>>
}

/** What a consumer needs from the endpoint-overview owner; the shell provides the real owner. */
export interface EndpointOverviewOwnerPort {
  getSnapshot: () => EndpointOverviewObservation
  subscribe: (listener: () => void) => () => void
  acquire: () => () => void
  reload: () => Promise<WorkerEndpointOverviewDto[] | null>
  prepareEndpoint: (input: PrepareWorkerEndpointInput) => Promise<WorkerEndpointOverviewDto>
  repairEndpoint: (input: RepairWorkerEndpointInput) => Promise<WorkerEndpointOverviewDto>
}

export const EndpointOverviewContext = createContext<EndpointOverviewOwnerPort | null>(null)

export function useEndpointOverviewOwner(): EndpointOverviewOwnerPort {
  const owner = useContext(EndpointOverviewContext)
  if (!owner) {
    throw new Error('EndpointOverviewProvider is required.')
  }
  return owner
}
