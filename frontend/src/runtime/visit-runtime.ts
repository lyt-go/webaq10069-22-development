import {
  closeVisit,
  recordOriginalReception,
  resumeOriginal,
  startVisit,
  suspendVisit,
  type ChunkExpectation,
} from '@/api/handoff-service'
import { checksumOf } from '@/domain/handoff'

/**
 * 图册页的访问运行时：把「查看沿线剖面」的动态导入纳入受理台账。
 * 点击即发出剖面脚本（建立受理、签发执行令牌），真实响应可能延迟到达；
 * 响应到达时按分片标识 / 段数 / 校验和核验是不是原来那笔，并登记接收。
 */

export const PROFILE_SPECIFIER = '/profile.js'

// 分片画像的固定部分；校验和在发出访问时先待定，首个响应到达时按真实响应锁定，
// 因为 dev / 构建下同一脚本的模块形态不同，不能用构建期静态文本做基线。
export const PROFILE_EXPECTATION = {
  specifier: PROFILE_SPECIFIER,
  chunkId: 'CHUNK-PROFILE-001',
  segmentCount: 3,
  checksum: '',
} satisfies ChunkExpectation

/** 独立复查重新取证时，按当前真实响应计算与原受理同口径的期望画像。 */
export async function currentProfileExpectation(): Promise<ChunkExpectation> {
  const source = await fetchProfileSource(PROFILE_SPECIFIER)
  return {
    specifier: PROFILE_SPECIFIER,
    chunkId: PROFILE_EXPECTATION.chunkId,
    segmentCount: PROFILE_EXPECTATION.segmentCount,
    checksum: checksumOf(source),
  }
}

export type ActiveVisit = {
  visitId: string
  token: string
  entryId: number
  issuedAt: number
  closed: boolean
}

async function fetchProfileSource(specifier: string): Promise<string> {
  // 独立复查需要重新取证：绕过缓存重新拉一次源文本。
  const response = await fetch(specifier, { cache: 'no-store' })
  if (!response.ok) throw new Error(`剖面脚本拉取失败：HTTP ${response.status}`)
  return response.text()
}

function resolveEntryId(): number {
  const params = new URLSearchParams(window.location.search)
  const raw = params.get('entryId')
  const parsed = raw ? Number(raw) : NaN
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 6
}

let active: ActiveVisit | null = null
let unloading = false

export function currentVisit(): ActiveVisit | null {
  return active
}

export async function openProfile(container: HTMLElement): Promise<ActiveVisit> {
  if (active) return active
  const entryId = resolveEntryId()

  // 点击同一刻建立受理、签发执行令牌（期望校验和先待定，首个响应到达时锁定）。
  const { visit } = startVisit(entryId, { ...PROFILE_EXPECTATION, checksum: '' })
  active = { visitId: visit.visitId, token: visit.token, entryId, issuedAt: visit.issuedAt, closed: false }

  // 随即把剖面脚本请求发出去：动态导入与原文取证并行，结果允许延迟到稍后才到。
  // 路径是固定的根绝对路径，@vite-ignore 表明此处有意按运行时 URL 加载、跳过静态分析。
  const importPromise = import(/* @vite-ignore */ PROFILE_SPECIFIER)
  let source = ''
  try {
    source = await fetchProfileSource(PROFILE_SPECIFIER)
  } catch (error) {
    if (active) closeVisit(active.visitId, `剖面脚本获取失败：${(error as Error).message}`)
    active = null
    throw new Error(`剖面脚本获取失败：${(error as Error).message}`)
  }

  const { renderProfile } = (await importPromise) as { renderProfile: (el: HTMLElement) => void }
  if (!active || unloading) {
    // 响应完整到达前原标签已关闭：不渲染、不登记采用，交台账按「随页关闭」处理。
    if (active) closeVisit(active.visitId, '响应到达前页面已关闭')
    const closed: ActiveVisit = { visitId: visit.visitId, token: visit.token, entryId, issuedAt: visit.issuedAt, closed: true }
    active = null
    return closed
  }

  const outcome = recordOriginalReception(visit.visitId, {
    chunkId: PROFILE_EXPECTATION.chunkId,
    segmentCount: PROFILE_EXPECTATION.segmentCount,
    checksum: checksumOf(source),
  })
  renderProfile(container)
  if (!outcome.matchesExpected) {
    throw new Error(`接收分片与原受理不一致：${outcome.reasons.join('；')}`)
  }
  return { ...active }
}

export function suspendActiveVisit(): { visitId: string; handoffId: string } | null {
  if (!active) return null
  const { handoff } = suspendVisit(active.visitId)
  return { visitId: active.visitId, handoffId: handoff.handoffId }
}

export function resumeActiveVisit(): ReturnType<typeof resumeOriginal> | null {
  if (!active) return null
  return resumeOriginal(active.visitId)
}

export function markPageClosed(reason = '原标签页已关闭'): void {
  unloading = true
  if (!active) return
  active.closed = true
  closeVisit(active.visitId, reason)
}

export function installCloseGuard(): void {
  // 浏览器的 pagehide / beforeunload 在「站内导航」和「真正关窗」时都会触发，
  // 无法可靠区分，因此这里不做自动注销。原标签的关闭一律走显式关闭流程
  // （关闭按钮或 markPageClosed），由业务侧明确表达「这一笔不再继续等」。
}
