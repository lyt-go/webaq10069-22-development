import {
  currentProfileExpectation,
  currentVisit,
  installCloseGuard,
  markPageClosed,
  openProfile,
  resumeActiveVisit,
  suspendActiveVisit,
} from '/src/runtime/visit-runtime.ts'
import {
  closeVisit,
  recordReviewReception,
  resumeOriginal,
  revokeToken,
  saveEvidence,
  startIndependentReview,
} from '/src/api/handoff-service.ts'

const profileSection = document.querySelector('#profile')
const statusLine = document.querySelector('#status')
const openButton = document.querySelector('#open')
const suspendButton = document.querySelector('#suspend')
const revokeButton = document.querySelector('#revoke')
const closeButton = document.querySelector('#close-tab')
const resumeButton = document.querySelector('#resume')
const reviewButton = document.querySelector('#independent-review')
const evidenceButton = document.querySelector('#evidence')

function say(text) {
  if (statusLine) statusLine.textContent = text
}

installCloseGuard()

openButton.addEventListener('click', async () => {
  try {
    const visit = await openProfile(profileSection)
    say(`受理 ${visit.visitId}（令牌 ${visit.token}）已取得剖面响应`)
  } catch (error) {
    say(`打开失败：${error instanceof Error ? error.message : String(error)}`)
  }
})

suspendButton.addEventListener('click', () => {
  const result = suspendActiveVisit()
  if (!result) {
    say('当前没有在途受理可挂起')
    return
  }
  say(`受理 ${result.visitId} 已挂起，交班记录 ${result.handoffId}`)
})

revokeButton.addEventListener('click', () => {
  const active = currentVisit()
  if (!active) {
    say('当前没有受理可注销资格')
    return
  }
  revokeToken(active.visitId)
  say(`受理 ${active.visitId} 的原执行资格已结束`)
})

closeButton.addEventListener('click', () => {
  const active = currentVisit()
  if (active) markPageClosed('人工关闭原标签页')
  say('原标签页已关闭，原执行资格随页注销')
})

resumeButton.addEventListener('click', () => {
  const active = currentVisit()
  if (!active) {
    say('当前没有挂起受理')
    return
  }
  const result = resumeOriginal(active.visitId)
  say(result.resumable ? `可恢复：${result.reason}` : `不可恢复：${result.reason}`)
  resumeActiveVisit()
})

reviewButton.addEventListener('click', async () => {
  const active = currentVisit()
  if (!active) {
    say('当前没有受理可发起复查')
    return
  }
  try {
    const expectation = await currentProfileExpectation()
    const { review } = startIndependentReview(active.visitId)
    const outcome = recordReviewReception(active.visitId, {
      chunkId: expectation.chunkId,
      segmentCount: expectation.segmentCount,
      checksum: expectation.checksum,
    })
    saveEvidence({
      visitId: active.visitId,
      handoffId: review.handoffId,
      reviewId: review.reviewId,
      kind: '独立复查取证',
      filename: `${review.reviewId}-profile.txt`,
      content: `复查 ${review.reviewId} 取回接收 ${outcome.reception.receptionId}，校验和 ${outcome.reception.checksum}`,
    })
    say(`独立复查 ${review.reviewId} 已据新接收 ${outcome.reception.receptionId} 办结`)
  } catch (error) {
    say(`独立复查被拒绝：${error instanceof Error ? error.message : String(error)}`)
  }
})

evidenceButton.addEventListener('click', () => {
  const active = currentVisit()
  if (!active) {
    say('当前没有受理可取证')
    return
  }
  const record = saveEvidence({
    visitId: active.visitId,
    handoffId: null,
    reviewId: null,
    kind: '原始下载回查',
    filename: `${active.visitId}-download.txt`,
    content: `受理 ${active.visitId} 的剖面下载取证，时间 ${new Date().toISOString()}`,
  })
  say(`取证下载 ${record.downloadId} 已登记，校验和 ${record.checksum}`)
})

// 供浏览器自动化驱动：直接调用服务层办理动作与读取台账。
window.__desk = {
  currentVisit,
  suspendActiveVisit,
  resumeActiveVisit,
  markPageClosed,
  closeVisit,
  resumeOriginal,
  startIndependentReview,
  recordReviewReception,
  saveEvidence,
  revokeToken,
  currentProfileExpectation,
  PROFILE_EXPECTATION: { chunkId: 'CHUNK-PROFILE-001', segmentCount: 3, checksum: '' },
}
