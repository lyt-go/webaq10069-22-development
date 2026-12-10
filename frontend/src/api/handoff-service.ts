import { listRows } from '@/data/local-store'
import {
  loadLedger,
  resetAllHandoffLedgers,
  saveLedger,
  subscribeLedger,
} from '@/data/handoff-store'
import {
  applyClose,
  applyIndependentReception,
  applyReception,
  applySuspend,
  buildReview,
  buildVisit,
  canResume,
  canStartIndependent,
  canSuspend,
  checksumOf,
  lockExpectation,
  type DownloadRecord,
  type HandoffRecord,
  type ReceptionRecord,
  type ReviewRecord,
  type VisitRecord,
} from '@/domain/handoff'
import type { EntryRow } from '@/data/types'

type Counters = { id: number; token: number; handoff: number; review: number; reception: number; download: number }

const DEFAULT_COUNTERS: Counters = { id: 0, token: 0, handoff: 0, review: 0, reception: 0, download: 0 }

function counters(): Counters {
  return loadLedger<Counters>('counters', { ...DEFAULT_COUNTERS })
}

function nextCounter(key: keyof Counters): number {
  const current = counters()
  current[key] += 1
  saveLedger('counters', current)
  return current[key]
}

export function listVisits(): VisitRecord[] {
  return loadLedger<VisitRecord[]>('visits', [])
}

export function listHandoffs(): HandoffRecord[] {
  return loadLedger<HandoffRecord[]>('handoffs', [])
}

export function listReviews(): ReviewRecord[] {
  return loadLedger<ReviewRecord[]>('reviews', [])
}

export function listDownloads(): DownloadRecord[] {
  return loadLedger<DownloadRecord[]>('downloads', [])
}

function saveVisits(rows: VisitRecord[]): void {
  saveLedger('visits', rows)
}

function findVisitIndex(rows: VisitRecord[], visitId: string): number {
  const index = rows.findIndex((row) => row.visitId === visitId)
  if (index < 0) throw new Error(`台账中没有受理 ${visitId}`)
  return index
}

export function findEntry(entryId: number): EntryRow {
  const row = listRows('entry').find((item) => Number(item.id) === Number(entryId))
  if (!row) throw new Error(`入口清单中没有编号 ${entryId} 的入口`)
  return row
}

export type ChunkExpectation = {
  specifier: string
  chunkId: string
  segmentCount: number
  checksum: string
}

export type StartVisitResult = { visit: VisitRecord }

export function startVisit(entryId: number, expectation: ChunkExpectation): StartVisitResult {
  const entry = findEntry(entryId)
  const rows = listVisits()
  const visit = buildVisit({
    entry,
    specifier: expectation.specifier,
    expectedChunkId: expectation.chunkId,
    expectedSegmentCount: expectation.segmentCount,
    expectedChecksum: expectation.checksum,
    now: Date.now(),
    idSeq: nextCounter('id'),
    tokenSeq: nextCounter('token'),
  })
  saveVisits([...rows, visit])
  return { visit }
}

export type SuspendResult = { visit: VisitRecord; handoff: HandoffRecord }

export function suspendVisit(visitId: string): SuspendResult {
  const visits = listVisits()
  const index = findVisitIndex(visits, visitId)
  const visit = visits[index]
  if (!canSuspend(visit)) {
    throw new Error(`受理 ${visitId} 当前状态「${visit.status}」，无法挂起`)
  }
  const handoff = applySuspend(visit, Date.now(), nextCounter('handoff'))
  visits[index] = { ...visit }
  saveVisits(visits)
  saveLedger('handoffs', [...listHandoffs(), handoff])
  return { visit: visits[index], handoff }
}

export type ResumeResult = {
  resumable: boolean
  reason: string
  handoff: HandoffRecord | null
  visit: VisitRecord
}

export function resumeOriginal(visitId: string): ResumeResult {
  const visit = listVisits().find((row) => row.visitId === visitId)
  if (!visit) throw new Error(`台账中没有受理 ${visitId}`)
  const handoff = listHandoffs().find((item) => item.visitId === visitId) ?? null
  if (!handoff) {
    return { resumable: false, reason: '该受理没有挂起记录，无需恢复', handoff: null, visit }
  }
  if (canResume(handoff, visit)) {
    return {
      resumable: true,
      reason: '挂起时执行资格仍有效，原受理可继续等待并核验迟到的真实响应',
      handoff,
      visit,
    }
  }
  const reason =
    handoff.tokenAtSuspend === '已失效'
      ? '挂起时原执行资格已经结束，不能恢复，需另起独立复查'
      : '原标签页已关闭，执行资格随页失效，需重新取证'
  return { resumable: false, reason, handoff, visit }
}

export function revokeToken(visitId: string): VisitRecord {
  const visits = listVisits()
  const index = findVisitIndex(visits, visitId)
  visits[index] = { ...visits[index], tokenStatus: '已失效' }
  saveVisits(visits)
  return visits[index]
}

export function closeVisit(visitId: string, reason = '原标签页已关闭'): VisitRecord {
  const visits = listVisits()
  const index = findVisitIndex(visits, visitId)
  const handoff = listHandoffs().find((item) => item.visitId === visitId) ?? null
  applyClose(visits[index], handoff, reason)
  saveVisits(visits.map((row) => (row.visitId === visitId ? { ...row } : row)))
  if (handoff) {
    saveLedger(
      'handoffs',
      listHandoffs().map((item) => (item.handoffId === handoff.handoffId ? { ...handoff } : item)),
    )
  }
  return visits[index]
}

export type ChunkPayload = { chunkId: string; segmentCount: number; checksum: string }

export type ReceptionOutcome = {
  visit: VisitRecord
  reception: ReceptionRecord
  matchesExpected: boolean
  reasons: string[]
}

/** 原受理收到真实响应（可能迟到）。首次响应锁定该受理的期望分片画像。 */
export function recordOriginalReception(visitId: string, payload: ChunkPayload): ReceptionOutcome {
  const visits = listVisits()
  const index = findVisitIndex(visits, visitId)
  const visit = visits[index]
  lockExpectation(visit, payload)
  const handoff = listHandoffs().find((item) => item.visitId === visitId) ?? null
  const { reception, verification } = applyReception(visit, handoff, {
    arrivedAt: Date.now(),
    receiver: '原受理',
    reviewId: null,
    chunkId: payload.chunkId,
    segmentCount: payload.segmentCount,
    checksum: payload.checksum,
    receptionSeq: nextCounter('reception'),
  })
  saveVisits(visits.map((row) => (row.visitId === visitId ? { ...visit } : row)))
  if (handoff) {
    saveLedger(
      'handoffs',
      listHandoffs().map((item) => (item.handoffId === handoff.handoffId ? { ...handoff } : item)),
    )
  }
  return { visit: { ...visit }, reception, matchesExpected: verification.matchesExpected, reasons: verification.reasons }
}

export function startIndependentReview(visitId: string): { review: ReviewRecord; visit: VisitRecord } {
  const visits = listVisits()
  const vIndex = findVisitIndex(visits, visitId)
  const visit = visits[vIndex]
  const handoff = listHandoffs().find((item) => item.visitId === visitId)
  if (!handoff) throw new Error(`受理 ${visitId} 没有挂起记录，不能发起独立复查`)
  if (!canStartIndependent(handoff, visit)) {
    throw new Error('原受理仍可恢复，不允许另起独立复查')
  }
  const review = buildReview(visit, handoff, Date.now(), nextCounter('review'))
  saveVisits(visits.map((row) => (row.visitId === visitId ? { ...visit } : row)))
  saveLedger('reviews', [...listReviews(), review])
  saveLedger(
    'handoffs',
    listHandoffs().map((item) => (item.handoffId === handoff.handoffId ? { ...handoff } : item)),
  )
  return { review, visit: { ...visit } }
}

/** 独立复查自己重新取到分片后登记接收，校验通过即办结；失败只留痕不办结。 */
export function recordReviewReception(visitId: string, payload: ChunkPayload): ReceptionOutcome {
  const visits = listVisits()
  const vIndex = findVisitIndex(visits, visitId)
  const visit = visits[vIndex]
  const review = listReviews()
    .filter((item) => item.visitId === visitId && item.status === '复查中')
    .slice(-1)[0]
  if (!review) throw new Error(`受理 ${visitId} 没有进行中的独立复查`)
  const handoff = listHandoffs().find((item) => item.handoffId === review.handoffId)
  if (!handoff) throw new Error('独立复查缺少交班记录')
  const { reception, verification } = applyIndependentReception(visit, review, handoff, {
    arrivedAt: Date.now(),
    chunkId: payload.chunkId,
    segmentCount: payload.segmentCount,
    checksum: payload.checksum,
    receptionSeq: nextCounter('reception'),
  })
  saveVisits(visits.map((row) => (row.visitId === visitId ? { ...visit } : row)))
  saveLedger(
    'reviews',
    listReviews().map((item) => (item.reviewId === review.reviewId ? { ...review } : item)),
  )
  saveLedger(
    'handoffs',
    listHandoffs().map((item) => (item.handoffId === handoff.handoffId ? { ...handoff } : item)),
  )
  return { visit: { ...visit }, reception, matchesExpected: verification.matchesExpected, reasons: verification.reasons }
}

export type EvidenceInput = {
  visitId: string | null
  handoffId: string | null
  reviewId: string | null
  kind: string
  filename: string
  content: string
}

export function saveEvidence(input: EvidenceInput): DownloadRecord {
  const record: DownloadRecord = {
    downloadId: `DL-${String(nextCounter('download')).padStart(4, '0')}`,
    visitId: input.visitId,
    handoffId: input.handoffId,
    reviewId: input.reviewId,
    kind: input.kind,
    filename: input.filename,
    checksum: checksumOf(input.content),
    size: new TextEncoder().encode(input.content).length,
    downloadedAt: Date.now(),
    content: input.content,
  }
  saveLedger('downloads', [...listDownloads(), record])
  return record
}

export function resetHandoffLedgers(): void {
  resetAllHandoffLedgers()
}

export function subscribeVisits(fn: () => void): () => void {
  return subscribeLedger('visits', fn)
}

export function subscribeHandoffs(fn: () => void): () => void {
  return subscribeLedger('handoffs', fn)
}

export function subscribeReviews(fn: () => void): () => void {
  return subscribeLedger('reviews', fn)
}

export function subscribeDownloads(fn: () => void): () => void {
  return subscribeLedger('downloads', fn)
}
