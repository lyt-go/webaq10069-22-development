import { test, expect } from '@playwright/test'
import {
  applyClose,
  applyIndependentReception,
  applyReception,
  applySuspend,
  buildReview,
  buildVisit,
  canResume,
  canStartIndependent,
  checksumOf,
  completeReview,
  type EntryRowLike,
} from './handoff-helpers'

// 通过最小桩件构造一条入口记录，避免依赖 localStorage。
function entry(): EntryRowLike {
  return {
    id: 6,
    status: '待确认',
    pending: true,
    abnormal: false,
    登记编号: 'ENTR-0006',
    入口路径: '/desk.html',
  }
}

function newVisit(now = 1000) {
  return buildVisit({
    entry: entry() as never,
    specifier: '/profile.js',
    expectedChunkId: 'CHUNK-PROFILE-001',
    expectedSegmentCount: 3,
    expectedChecksum: checksumOf('source'),
    now,
    idSeq: 1,
    tokenSeq: 1,
  })
}

const goodPayload = (arrivedAt: number, seq: number) => ({
  arrivedAt,
  receiver: '原受理' as const,
  reviewId: null,
  chunkId: 'CHUNK-PROFILE-001',
  segmentCount: 3,
  checksum: checksumOf('source'),
  receptionSeq: seq,
})

test.describe('挂起交班状态机', () => {
  test('挂起时令牌有效：迟到的原响应到达后，原受理继续办成并采用原接收', () => {
    const visit = newVisit()
    const handoff = applySuspend(visit, 1200, 1)
    expect(handoff.tokenAtSuspend).toBe('有效')
    expect(visit.tokenStatus).toBe('已交班')
    expect(canResume(handoff, visit)).toBe(true)

    const { reception, verification } = applyReception(visit, handoff, goodPayload(1472, 1))
    expect(verification.matchesExpected).toBe(true)
    expect(visit.status).toBe('已解析')
    expect(visit.latencyMs).toBe(472)
    expect(handoff.originalOutcome).toContain('交班后原受理继续办成')
    expect(handoff.usedReceptionId).toBe(reception.receptionId)
  })

  test('分片标识或段数对不上时判定为不一致，原受理终止', () => {
    const visit = newVisit()
    const handoff = applySuspend(visit, 1200, 1)
    const bad = { ...goodPayload(1500, 1), chunkId: 'CHUNK-PROFILE-999' }
    const { verification } = applyReception(visit, handoff, bad)
    expect(verification.matchesExpected).toBe(false)
    expect(verification.reasons[0]).toContain('分片标识不一致')
    expect(visit.status).toBe('已终止')
    expect(handoff.usedReceptionId).toBeNull()
  })

  test('挂起时资格已失效：不可恢复，只能另起独立复查', () => {
    const visit = newVisit()
    visit.tokenStatus = '已失效'
    const handoff = applySuspend(visit, 1200, 1)
    expect(handoff.tokenAtSuspend).toBe('已失效')
    expect(canResume(handoff, visit)).toBe(false)
    expect(canStartIndependent(handoff, visit)).toBe(true)

    const review = buildReview(visit, handoff, 1300, 1)
    expect(visit.status).toBe('独立复查中')

    const { reception } = applyIndependentReception(visit, review, handoff, {
      arrivedAt: 1600,
      chunkId: 'CHUNK-PROFILE-001',
      segmentCount: 3,
      checksum: checksumOf('source'),
      receptionSeq: 2,
    })
    expect(reception.receiver).toBe('独立复查')
    expect(reception.reviewId).toBe(review.reviewId)
    expect(review.status).toBe('已办结')
    expect(handoff.usedReceptionId).toBe(reception.receptionId)
  })

  test('原受理仍可恢复时，拒绝另起独立复查', () => {
    const visit = newVisit()
    const handoff = applySuspend(visit, 1200, 1)
    expect(() => buildReview(visit, handoff, 1300, 1)).toThrow('不允许另起独立复查')
  })

  test('独立复查不能拿原接收办结', () => {
    const visit = newVisit()
    visit.tokenStatus = '已失效'
    const handoff = applySuspend(visit, 1200, 1)
    const review = buildReview(visit, handoff, 1300, 1)
    const originalReception = {
      receptionId: 'RECV-0001',
      visitId: visit.visitId,
      arrivedAt: 1400,
      receiver: '原受理' as const,
      reviewId: null,
      chunkId: 'CHUNK-PROFILE-001',
      segmentCount: 3,
      checksum: checksumOf('source'),
      matchesExpected: true,
    }
    expect(() => completeReview(review, handoff, originalReception, 1500)).toThrow('本复查取得的新接收')
    expect(review.status).toBe('复查中')
  })

  test('页面关闭注销令牌，挂起后不可恢复，需重新取证', () => {
    const visit = newVisit()
    const handoff = applySuspend(visit, 1200, 1)
    applyClose(visit, handoff, '原标签页实际关闭')
    expect(visit.tokenStatus).toBe('随页关闭')
    expect(canResume(handoff, visit)).toBe(false)
    expect(canStartIndependent(handoff, visit)).toBe(true)
    expect(handoff.closed).toBe(true)
  })

  test('页面关闭且期望未锁定时，独立复查承担重新取证：锁定分片后据新接收办结', () => {
    const visit = newVisit()
    visit.expectedChecksum = '' // 原标签在首个响应到达前就关闭，期望画像没来得及锁定
    const handoff = applySuspend(visit, 1200, 1)
    applyClose(visit, handoff, '原标签页实际关闭')
    expect(canResume(handoff, visit)).toBe(false)

    const review = buildReview(visit, handoff, 1300, 1)
    const { reception, verification } = applyIndependentReception(visit, review, handoff, {
      arrivedAt: 1600,
      chunkId: 'CHUNK-PROFILE-001',
      segmentCount: 3,
      checksum: checksumOf('source'),
      receptionSeq: 2,
    })
    expect(verification.matchesExpected).toBe(true)
    expect(visit.expectedChecksum).toBe(checksumOf('source'))
    expect(review.status).toBe('已办结')
    expect(review.receptionId).toBe(reception.receptionId)
  })

  test('未挂起的在途受理收到正确响应直接解析', () => {
    const visit = newVisit()
    const { verification } = applyReception(visit, null, goodPayload(1472, 1))
    expect(verification.matchesExpected).toBe(true)
    expect(visit.status).toBe('已解析')
    expect(visit.latencyMs).toBe(472)
  })
})
