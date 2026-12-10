/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE?: string
  readonly VITE_APP_NAME?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

interface Window {
  __desk: {
    currentVisit: () => { visitId: string; token: string; entryId: number; issuedAt: number; closed: boolean } | null
    suspendActiveVisit: () => { visitId: string; handoffId: string } | null
    resumeActiveVisit: () => unknown
    markPageClosed: (reason?: string) => void
    closeVisit: (visitId: string, reason?: string) => unknown
    resumeOriginal: (visitId: string) => {
      resumable: boolean
      reason: string
      handoff: { handoffId: string; tokenAtSuspend: string; usedReceptionId: string | null; originalOutcome: string | null } | null
      visit: unknown
    }
    startIndependentReview: (visitId: string) => {
      review: { reviewId: string; handoffId: string; visitId: string; status: string }
    }
    recordReviewReception: (
      visitId: string,
      payload: unknown,
    ) => { reception: { receptionId: string; receiver: string; matchesExpected: boolean } }
    saveEvidence: (input: unknown) => { downloadId: string; checksum: string; filename: string; size: number }
    revokeToken: (visitId: string) => unknown
    currentProfileExpectation: () => Promise<{ chunkId: string; segmentCount: number; checksum: string }>
    PROFILE_EXPECTATION: { chunkId: string; segmentCount: number; checksum: string }
  }
}
