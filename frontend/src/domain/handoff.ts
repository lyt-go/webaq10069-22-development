import type { EntryRow } from '@/data/types'

/**
 * 挂起 / 交班复查领域模型与纯状态机。
 * 这一层不碰 localStorage 与 DOM，只对台账记录做判定，便于单元测试。
 */

export type TokenStatus = '有效' | '已交班' | '已失效' | '随页关闭'
export type VisitStatus = '在途' | '已挂起' | '已解析' | '独立复查中' | '已终止'
export type Receiver = '原受理' | '独立复查'
export type HandoffResolution = '等待原受理结果' | '独立复查'

export type ReceptionRecord = {
  receptionId: string
  visitId: string
  arrivedAt: number
  receiver: Receiver
  reviewId: string | null
  chunkId: string
  segmentCount: number
  checksum: string
  matchesExpected: boolean
}

export type VisitRecord = {
  visitId: string
  entryId: number
  entryCode: string
  entryPath: string
  specifier: string
  expectedChunkId: string
  expectedSegmentCount: number
  expectedChecksum: string
  token: string
  tokenStatus: TokenStatus
  status: VisitStatus
  issuedAt: number
  completedAt: number | null
  latencyMs: number | null
  closed: boolean
  closeReason: string | null
  receptions: ReceptionRecord[]
  handoffId: string | null
}

export type HandoffRecord = {
  handoffId: string
  visitId: string
  entryId: number
  entryCode: string
  suspendedAt: number
  tokenAtSuspend: '有效' | '已失效'
  resolution: HandoffResolution | null
  resumedAt: number | null
  originalOutcome: string | null
  usedReceptionId: string | null
  closed: boolean
}

export type ReviewRecord = {
  reviewId: string
  handoffId: string
  visitId: string
  token: string
  status: '复查中' | '已办结'
  startedAt: number
  completedAt: number | null
  receptionId: string | null
}

export type DownloadRecord = {
  downloadId: string
  visitId: string | null
  handoffId: string | null
  reviewId: string | null
  kind: string
  filename: string
  checksum: string
  size: number
  downloadedAt: number
  content: string
}

export type StartVisitInput = {
  entry: EntryRow
  specifier: string
  expectedChunkId: string
  expectedSegmentCount: number
  expectedChecksum: string
  now: number
  idSeq: number
  tokenSeq: number
}

const TOKEN_ALIVE: TokenStatus[] = ['有效']

/** FNV-1a 32 位校验和，用于分片与取证文件的同一性核对。 */
export function checksumOf(text: string): string {
  // 剥除 sourcemap 指针等随响应形态变化的附注，只对脚本确定性逻辑内容取指纹，
  // 这样同一份 profile.js 在 dev（带 base64 sourcemap）与复查响应下校验和仍一致。
  const normalized = text
    .replace(/\/\/[#@]\s*sourceMappingURL=[^\n]*/g, '')
    .replace(/\s+$/, '')
  let hash = 0x811c9dc5
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

export function buildVisit(input: StartVisitInput): VisitRecord {
  const entryCode = String(input.entry['登记编号'] ?? `ENTR-${String(input.entry.id).padStart(4, '0')}`)
  return {
    visitId: `VISIT-${String(input.idSeq).padStart(4, '0')}`,
    entryId: Number(input.entry.id),
    entryCode,
    entryPath: String(input.entry['入口路径'] ?? ''),
    specifier: input.specifier,
    expectedChunkId: input.expectedChunkId,
    expectedSegmentCount: input.expectedSegmentCount,
    expectedChecksum: input.expectedChecksum,
    token: `TOKEN-${String(input.tokenSeq).padStart(4, '0')}`,
    tokenStatus: '有效',
    status: '在途',
    issuedAt: input.now,
    completedAt: null,
    latencyMs: null,
    closed: false,
    closeReason: null,
    receptions: [],
    handoffId: null,
  }
}

export function canSuspend(visit: VisitRecord): boolean {
  return visit.status === '在途' || visit.status === '已挂起'
}

/** 发出访问时还拿不到真实响应文本，期望校验和先留空；首个响应到达时锁定为该分片画像。 */
export function lockExpectation(
  visit: VisitRecord,
  payload: { chunkId: string; segmentCount: number; checksum: string },
): void {
  if (!visit.expectedChecksum) {
    visit.expectedChunkId = payload.chunkId
    visit.expectedSegmentCount = payload.segmentCount
    visit.expectedChecksum = payload.checksum
  }
}

export function applySuspend(visit: VisitRecord, now: number, handoffSeq: number): HandoffRecord {
  if (!canSuspend(visit)) {
    throw new Error(`受理 ${visit.visitId} 当前状态「${visit.status}」，无法挂起`)
  }
  const handoffId = `HAND-${String(handoffSeq).padStart(4, '0')}`
  const tokenAtSuspend: HandoffRecord['tokenAtSuspend'] =
    TOKEN_ALIVE.includes(visit.tokenStatus) ? '有效' : '已失效'
  visit.handoffId = handoffId
  visit.status = '已挂起'
  if (visit.tokenStatus === '有效') {
    visit.tokenStatus = '已交班'
  }
  return {
    handoffId,
    visitId: visit.visitId,
    entryId: visit.entryId,
    entryCode: visit.entryCode,
    suspendedAt: now,
    tokenAtSuspend,
    resolution: null,
    resumedAt: null,
    originalOutcome: null,
    usedReceptionId: null,
    closed: visit.closed,
  }
}

/** 恢复时判定原受理还能不能接手：令牌在挂起时有效、页面未关闭才算可恢复。 */
export function canResume(handoff: HandoffRecord, visit: VisitRecord): boolean {
  if (handoff.tokenAtSuspend !== '有效') return false
  if (visit.closed || visit.tokenStatus === '随页关闭' || visit.tokenStatus === '已失效') {
    return false
  }
  return true
}

export function verifyReception(
  visit: VisitRecord,
  payload: { chunkId: string; segmentCount: number; checksum: string },
): { matchesExpected: boolean; reasons: string[] } {
  const reasons: string[] = []
  if (payload.chunkId !== visit.expectedChunkId) {
    reasons.push(`分片标识不一致：收到 ${payload.chunkId}，应为 ${visit.expectedChunkId}`)
  }
  if (payload.segmentCount !== visit.expectedSegmentCount) {
    reasons.push(`分片段数不一致：收到 ${payload.segmentCount}，应为 ${visit.expectedSegmentCount}`)
  }
  if (payload.checksum !== visit.expectedChecksum) {
    reasons.push(`分片校验和不一致：收到 ${payload.checksum}，应为 ${visit.expectedChecksum}`)
  }
  return { matchesExpected: reasons.length === 0, reasons }
}

export type ReceptionInput = {
  arrivedAt: number
  receiver: Receiver
  reviewId: string | null
  chunkId: string
  segmentCount: number
  checksum: string
  receptionSeq: number
}

/**
 * 记下一次接收。若受理已挂起：
 * - 挂起时令牌仍有效且页面未关 → 迟到的原响应仍算原受理办成，采用这次原接收；
 * - 否则原受理终止，接收只留痕，不能被采用，必须走独立复查。
 */
export function applyReception(
  visit: VisitRecord,
  handoff: HandoffRecord | null,
  input: ReceptionInput,
): { reception: ReceptionRecord; verification: ReturnType<typeof verifyReception> } {
  const verification = verifyReception(visit, input)
  const reception: ReceptionRecord = {
    receptionId: `RECV-${String(input.receptionSeq).padStart(4, '0')}`,
    visitId: visit.visitId,
    arrivedAt: input.arrivedAt,
    receiver: input.receiver,
    reviewId: input.reviewId,
    chunkId: input.chunkId,
    segmentCount: input.segmentCount,
    checksum: input.checksum,
    matchesExpected: verification.matchesExpected,
  }
  visit.receptions.push(reception)
  visit.latencyMs = input.arrivedAt - visit.issuedAt
  visit.completedAt = input.arrivedAt

  const tokenAlive = TOKEN_ALIVE.includes(visit.tokenStatus) || visit.tokenStatus === '已交班'
  if (visit.status === '已挂起' && handoff) {
    if (handoff.tokenAtSuspend === '有效' && !visit.closed && tokenAlive && verification.matchesExpected) {
      visit.status = '已解析'
      handoff.originalOutcome = '交班后原受理继续办成（真实响应迟到，已核验为原分片）'
      handoff.resolution = '等待原受理结果'
      handoff.usedReceptionId = reception.receptionId
      handoff.resumedAt = input.arrivedAt
    } else {
      visit.status = '已终止'
      handoff.originalOutcome = '交班后原受理未能继续办成（执行资格已结束或页面关闭），接收仅留痕'
    }
    return { reception, verification }
  }

  if (tokenAlive && !visit.closed && verification.matchesExpected) {
    visit.status = '已解析'
  } else {
    visit.status = '已终止'
  }
  return { reception, verification }
}

/** 独立复查只允许在原受理不可恢复时开启，且不得复用任何既有接收。 */
export function canStartIndependent(handoff: HandoffRecord, visit: VisitRecord): boolean {
  if (handoff.resolution === '独立复查') return false
  return !canResume(handoff, visit)
}

export function buildReview(visit: VisitRecord, handoff: HandoffRecord, now: number, seq: number): ReviewRecord {
  if (!canStartIndependent(handoff, visit)) {
    throw new Error('原受理仍可恢复，不允许另起独立复查')
  }
  const review: ReviewRecord = {
    reviewId: `REV-${String(seq).padStart(4, '0')}`,
    handoffId: handoff.handoffId,
    visitId: visit.visitId,
    token: `RTOKEN-${String(seq).padStart(4, '0')}`,
    status: '复查中',
    startedAt: now,
    completedAt: null,
    receptionId: null,
  }
  visit.status = '独立复查中'
  handoff.resolution = '独立复查'
  handoff.originalOutcome = handoff.originalOutcome ?? '原受理未办成，接班人从原受理另起独立复查'
  return review
}

/** 原标签页实际关闭：注销原执行资格；已拿到结果的受理保留结论，只补关闭痕迹。 */
export function applyClose(visit: VisitRecord, handoff: HandoffRecord | null, reason: string): void {
  visit.closed = true
  visit.closeReason = reason
  if (visit.status === '在途' || visit.status === '已挂起') {
    visit.tokenStatus = '随页关闭'
  }
  if (handoff && !handoff.closed) handoff.closed = true
}

/** 独立复查自己取得的新接收：另编号、另留痕，校验通过后据此办结，不碰原接收。 */
export function applyIndependentReception(
  visit: VisitRecord,
  review: ReviewRecord,
  handoff: HandoffRecord,
  input: Omit<ReceptionInput, 'receiver' | 'reviewId'>,
): { reception: ReceptionRecord; verification: ReturnType<typeof verifyReception> } {
  // 原标签在响应到达前就关闭、期望画像没来得及锁定时，独立复查承担「重新取证」，
  // 以本次取回的分片锁定期望，再做同一性核验。
  lockExpectation(visit, input)
  const fullInput: ReceptionInput = {
    ...input,
    receiver: '独立复查',
    reviewId: review.reviewId,
  }
  const verification = verifyReception(visit, fullInput)
  const reception: ReceptionRecord = {
    receptionId: `RECV-${String(input.receptionSeq).padStart(4, '0')}`,
    visitId: visit.visitId,
    arrivedAt: input.arrivedAt,
    receiver: '独立复查',
    reviewId: review.reviewId,
    chunkId: fullInput.chunkId,
    segmentCount: fullInput.segmentCount,
    checksum: fullInput.checksum,
    matchesExpected: verification.matchesExpected,
  }
  visit.receptions.push(reception)
  visit.completedAt = input.arrivedAt
  if (verification.matchesExpected) {
    visit.status = '已解析'
    completeReview(review, handoff, reception, input.arrivedAt)
  }
  return { reception, verification }
}

/** 独立复查办结：采用的必须是复查自己的新接收，不能拿别的标签 / 原受理的接收填账。 */
export function completeReview(
  review: ReviewRecord,
  handoff: HandoffRecord,
  reception: ReceptionRecord,
  now: number,
): void {
  if (review.status !== '复查中') throw new Error(`复查 ${review.reviewId} 已办结`)
  if (reception.receiver !== '独立复查' || reception.reviewId !== review.reviewId) {
    throw new Error('独立复查只能采用本复查取得的新接收')
  }
  if (!reception.matchesExpected) throw new Error('独立复查取回的分片未通过同一性校验')
  review.status = '已办结'
  review.completedAt = now
  review.receptionId = reception.receptionId
  handoff.usedReceptionId = reception.receptionId
  handoff.resumedAt = now
}
