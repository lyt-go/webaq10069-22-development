<template>
  <section class="page" data-module="handoff">
    <header class="page-head">
      <div>
        <h2>挂起交班 · 复查办理台</h2>
        <p class="page-desc">
          接管已发出但还没有结果的剖面访问：挂起原复查、验证迟到响应、原资格失效时另起独立复查，
          所有接收与取证下载均可回查。
        </p>
      </div>
      <div class="page-actions">
        <button class="btn ghost" data-testid="reset-ledger" type="button" @click="resetLedger">清空交班台账</button>
      </div>
    </header>

    <h3>访问受理（含在途 / 挂起 / 已解析）</h3>
    <div class="table-scroll">
      <table class="data-table" data-testid="visit-table">
        <thead>
          <tr>
            <th>受理号</th><th>入口</th><th>期望分片</th><th>状态</th><th>执行令牌</th>
            <th>发出时间</th><th>到达耗时</th><th>接收次数</th><th>办理</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="visit in visits" :key="visit.visitId" :data-testid="`visit-${visit.visitId}`" :data-status="visit.status">
            <td>{{ visit.visitId }}</td>
            <td>{{ visit.entryCode }}<br /><small>{{ visit.entryPath }}</small></td>
            <td>
              {{ visit.expectedChunkId }}<br />
              <small>{{ visit.expectedSegmentCount }} 段 / {{ visit.expectedChecksum }}</small>
            </td>
            <td>{{ visit.status }}{{ visit.closed ? '（页已关）' : '' }}</td>
            <td>{{ visit.token }}<br /><small>{{ visit.tokenStatus }}</small></td>
            <td>{{ formatTime(visit.issuedAt) }}</td>
            <td>{{ visit.latencyMs === null ? '—' : `${visit.latencyMs} ms` }}</td>
            <td>{{ visit.receptions.length }}</td>
            <td class="row-actions">
              <button
                v-if="canSuspendStatus(visit.status)"
                class="link" type="button"
                :data-testid="`suspend-${visit.visitId}`"
                @click="onSuspend(visit.visitId)"
              >挂起交班</button>
              <button
                class="link" type="button"
                :data-testid="`resume-${visit.visitId}`"
                @click="onResume(visit.visitId)"
              >恢复判定</button>
            </td>
          </tr>
          <tr v-if="!visits.length"><td colspan="9" class="empty-state">暂无访问受理，先到图册页点击「查看沿线剖面」</td></tr>
        </tbody>
      </table>
    </div>

    <h3>交班记录</h3>
    <div class="table-scroll">
      <table class="data-table" data-testid="handoff-table">
        <thead>
          <tr>
            <th>交班号</th><th>关联受理</th><th>挂起时资格</th><th>办理路径</th>
            <th>原受理结论</th><th>采用的接收</th><th>办理</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="handoff in handoffs" :key="handoff.handoffId" :data-testid="`handoff-${handoff.handoffId}`">
            <td>{{ handoff.handoffId }}</td>
            <td>{{ handoff.visitId }}</td>
            <td>{{ handoff.tokenAtSuspend }}{{ handoff.closed ? '（页已关）' : '' }}</td>
            <td>{{ handoff.resolution ?? '待判定' }}</td>
            <td>{{ handoff.originalOutcome ?? '等待响应' }}</td>
            <td>{{ handoff.usedReceptionId ?? '—' }}</td>
            <td class="row-actions">
              <button
                class="link" type="button"
                :data-testid="`review-${handoff.handoffId}`"
                @click="onIndependentReview(handoff.visitId)"
              >另起独立复查</button>
            </td>
          </tr>
          <tr v-if="!handoffs.length"><td colspan="7" class="empty-state">暂无交班记录</td></tr>
        </tbody>
      </table>
    </div>

    <h3>独立复查</h3>
    <div class="table-scroll">
      <table class="data-table" data-testid="review-table">
        <thead><tr><th>复查号</th><th>交班号</th><th>受理</th><th>状态</th><th>采用接收</th></tr></thead>
        <tbody>
          <tr v-for="review in reviews" :key="review.reviewId" :data-testid="`review-row-${review.reviewId}`">
            <td>{{ review.reviewId }}</td>
            <td>{{ review.handoffId }}</td>
            <td>{{ review.visitId }}</td>
            <td>{{ review.status }}</td>
            <td>{{ review.receptionId ?? '—' }}</td>
          </tr>
          <tr v-if="!reviews.length"><td colspan="5" class="empty-state">暂无独立复查</td></tr>
        </tbody>
      </table>
    </div>

    <h3>接收留痕（每次真实到达都在）</h3>
    <div class="table-scroll">
      <table class="data-table" data-testid="reception-table">
        <thead>
          <tr><th>接收号</th><th>受理</th><th>接收方</th><th>分片</th><th>校验和</th><th>同一性</th><th>到达时间</th></tr>
        </thead>
        <tbody>
          <tr v-for="reception in allReceptions" :key="reception.receptionId" :data-testid="`reception-${reception.receptionId}`">
            <td>{{ reception.receptionId }}</td>
            <td>{{ reception.visitId }}</td>
            <td>{{ reception.receiver }}{{ reception.reviewId ? `（${reception.reviewId}）` : '' }}</td>
            <td>{{ reception.chunkId }} / {{ reception.segmentCount }} 段</td>
            <td>{{ reception.checksum }}</td>
            <td>{{ reception.matchesExpected ? '通过' : '不一致' }}</td>
            <td>{{ formatTime(reception.arrivedAt) }}</td>
          </tr>
          <tr v-if="!allReceptions.length"><td colspan="7" class="empty-state">暂无接收留痕</td></tr>
        </tbody>
      </table>
    </div>

    <h3>取证下载（两次下载都可回查）</h3>
    <div class="table-scroll">
      <table class="data-table" data-testid="download-table">
        <thead>
          <tr><th>下载号</th><th>类型</th><th>文件名</th><th>关联受理 / 复查</th><th>校验和</th><th>大小</th><th>时间</th></tr>
        </thead>
        <tbody>
          <tr v-for="download in downloads" :key="download.downloadId" :data-testid="`download-${download.downloadId}`">
            <td>{{ download.downloadId }}</td>
            <td>{{ download.kind }}</td>
            <td>{{ download.filename }}</td>
            <td>{{ download.visitId ?? '—' }} / {{ download.reviewId ?? '—' }}</td>
            <td>{{ download.checksum }}</td>
            <td>{{ download.size }} B</td>
            <td>{{ formatTime(download.downloadedAt) }}</td>
          </tr>
          <tr v-if="!downloads.length"><td colspan="7" class="empty-state">暂无取证下载</td></tr>
        </tbody>
      </table>
    </div>

    <footer class="page-foot">
      <span v-if="message" class="error-text" data-testid="handoff-message">{{ message }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import {
  listDownloads,
  listHandoffs,
  listReviews,
  listVisits,
  recordReviewReception,
  resetHandoffLedgers,
  resumeOriginal,
  saveEvidence,
  startIndependentReview,
  subscribeDownloads,
  subscribeHandoffs,
  subscribeReviews,
  subscribeVisits,
  suspendVisit,
} from '@/api/handoff-service'
import { canSuspend, type ReceptionRecord, type VisitRecord } from '@/domain/handoff'
import { currentProfileExpectation } from '@/runtime/visit-runtime'

const visits = ref<VisitRecord[]>([])
const handoffs = ref(listHandoffs())
const reviews = ref(listReviews())
const downloads = ref(listDownloads())
const message = ref('')

const allReceptions = computed<ReceptionRecord[]>(() =>
  visits.value.flatMap((visit) => visit.receptions),
)

function refresh(): void {
  visits.value = listVisits()
  handoffs.value = listHandoffs()
  reviews.value = listReviews()
  downloads.value = listDownloads()
}

const unsubs: Array<() => void> = []
onMounted(() => {
  refresh()
  unsubs.push(subscribeVisits(refresh), subscribeHandoffs(refresh), subscribeReviews(refresh), subscribeDownloads(refresh))
})
onUnmounted(() => unsubs.forEach((fn) => fn()))

function canSuspendStatus(status: VisitRecord['status']): boolean {
  return canSuspend({ status } as VisitRecord)
}

function formatTime(value: number): string {
  return new Date(value).toLocaleTimeString('zh-CN', { hour12: false }) +
    `.${String(value % 1000).padStart(3, '0')}`
}

function onSuspend(visitId: string): void {
  try {
    const result = suspendVisit(visitId)
    message.value = `${result.visit.visitId} 已挂起，交班记录 ${result.handoff.handoffId}`
  } catch (error) {
    message.value = (error as Error).message
  }
  refresh()
}

function onResume(visitId: string): void {
  const result = resumeOriginal(visitId)
  message.value = result.resumable
    ? `${visitId} 可恢复：${result.reason}`
    : `${visitId} 不可恢复：${result.reason}`
}

async function onIndependentReview(visitId: string): Promise<void> {
  try {
    const expectation = await currentProfileExpectation()
    const { review } = startIndependentReview(visitId)
    const outcome = recordReviewReception(visitId, {
      chunkId: expectation.chunkId,
      segmentCount: expectation.segmentCount,
      checksum: expectation.checksum,
    })
    saveEvidence({
      visitId,
      handoffId: review.handoffId,
      reviewId: review.reviewId,
      kind: '独立复查取证',
      filename: `${review.reviewId}-profile.txt`,
      content: `复查 ${review.reviewId} 取回接收 ${outcome.reception.receptionId}，校验和 ${outcome.reception.checksum}`,
    })
    message.value = `独立复查 ${review.reviewId} 已据新接收 ${outcome.reception.receptionId} 办结`
  } catch (error) {
    message.value = (error as Error).message
  }
  refresh()
}

function resetLedger(): void {
  resetHandoffLedgers()
  message.value = '交班台账已清空'
  refresh()
}
</script>
