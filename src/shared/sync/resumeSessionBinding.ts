export interface ResumeBindingTuple {
  resumeSessionId: string | null
  resumeSessionIdVerified?: boolean
}

export function hasResumeSessionId(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

/** Only a conversation whose identity was confirmed may be resumed. */
export function isResumeSessionBindingVerified(binding: ResumeBindingTuple): boolean {
  return hasResumeSessionId(binding.resumeSessionId) && binding.resumeSessionIdVerified === true
}

export function clearResumeSessionBinding(): {
  resumeSessionId: null
  resumeSessionIdVerified: false
} {
  return {
    resumeSessionId: null,
    resumeSessionIdVerified: false,
  }
}
