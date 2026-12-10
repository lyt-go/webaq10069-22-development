import { test as base, expect, type Page, type Route } from '@playwright/test'

export { expect }

const DESK_URL = '/desk.html?entryId=6'
const PROFILE_PATTERN = /\/profile\.js(\?.*)?$/

type DeskApi = {
  currentVisit: () => { visitId: string; token: string; entryId: number; issuedAt: number; closed: boolean } | null
  suspendActiveVisit: () => { visitId: string; handoffId: string } | null
  resumeOriginal: (visitId: string) => {
    resumable: boolean
    reason: string
    handoff: { handoffId: string; tokenAtSuspend: string; usedReceptionId: string | null; originalOutcome: string | null } | null
  }
  startIndependentReview: (visitId: string) => { review: { reviewId: string; handoffId: string } }
  recordReviewReception: (visitId: string, payload: unknown) => { reception: { receptionId: string } }
  saveEvidence: (input: unknown) => { downloadId: string; checksum: string }
  revokeToken: (visitId: string) => unknown
  markPageClosed: (reason?: string) => void
  closeVisit: (visitId: string, reason?: string) => unknown
  listVisits?: () => unknown[]
  currentProfileExpectation: () => Promise<{ chunkId: string; segmentCount: number; checksum: string }>
  PROFILE_EXPECTATION: { chunkId: string; segmentCount: number; checksum: string }
}

export async function resetLedger(page: Page): Promise<void> {
  await page.goto('/handoff')
  await page.getByTestId('reset-ledger').click()
}

export async function gotoDesk(page: Page): Promise<void> {
  await page.goto(DESK_URL)
  await expect(page.getByTestId('open-profile')).toBeVisible()
}

export function deskApi(page: Page): Promise<DeskApi> {
  return page.evaluate(() => (window as unknown as { __desk: DeskApi }).__desk)
}

/** 让剖面脚本（含 ?raw 取源）延迟指定毫秒再放行，模拟真实网络抖动。 */
export function delayProfile(page: Page, delayMs: number): void {
  page.route(PROFILE_PATTERN, async (route: Route) => {
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    await route.continue()
  })
}

export const test = base.extend<{ desk: Page }>({
  desk: async ({ page }, use) => {
    await resetLedger(page)
    await gotoDesk(page)
    await use(page)
  },
})
