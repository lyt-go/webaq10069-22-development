// 单元测试的统一入口：直接转发领域纯函数与类型。
export {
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
  completeReview,
} from '@/domain/handoff'
export type { EntryRow } from '@/data/types'
export type EntryRowLike = import('@/data/types').EntryRow
