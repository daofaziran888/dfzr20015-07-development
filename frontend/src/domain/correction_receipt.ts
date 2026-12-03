import type { EntryRow } from '@/data/types'

/**
 * 巡检更正回执 —— 领域常量与纯校验逻辑。
 *
 * 业务窗口：已确认的田间巡检被总结报告领用后，现场人员在手机端发现照片绑错行，
 * 发起更正申请（必须核对原巡检的「登记编号」和「现场日期」）；
 * 同一原巡检编号无论手机重发多少次，只允许一张回执；
 * 接手人确认归档后，状态流转给正在编写总结报告的人，并与报告来源集合关联。
 */
export const MODULE = 'correction_receipt'
export const ENTITY = '更正回执'
export const NAME = '巡检更正回执'
export const OPERATION_TERM = '发起更正申请'

// 回执生命周期：现场发起 → 接手人确认归档（或驳回）。
export const STATUS_PENDING = '待归档'
export const STATUS_ARCHIVED = '已归档'
export const STATUS_REJECTED = '已驳回'
export const STATUS_ORDER = [STATUS_PENDING, STATUS_ARCHIVED, STATUS_REJECTED]

export const FIELDS = [
  '回执编号',
  '原巡检登记编号',
  '原现场日期',
  '原评分快照',
  '原照片快照',
  '更正评分',
  '更正照片',
  '更正行',
  '更正原因',
  '发起人员',
  '接手人',
  '申请时间',
  '归档时间',
  '关联报告编号',
  '发送次数',
  '流转日志',
  '备注说明',
]

export const REQUIRED_FIELDS = [
  '原巡检登记编号',
  '原现场日期',
  '更正评分',
  '更正照片',
  '更正原因',
  '发起人员',
]

// 与巡检模块「长势评分」种子词表保持一致。
export const VALID_SCORES = ['优', '良', '一般', '差'] as const
export type CorrectionScore = (typeof VALID_SCORES)[number]

export const ACTION_RULES: Record<string, string> = {
  确认归档: STATUS_ARCHIVED,
  驳回申请: STATUS_REJECTED,
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 更正申请表单校验（通用 createEntry 入口与专用表单共用）。 */
export function validate(values: Record<string, string>): string[] {
  const missing = REQUIRED_FIELDS.filter((field) => !String(values[field] ?? '').trim())
  const score = String(values['更正评分'] ?? '').trim()
  if (score && !VALID_SCORES.includes(score as CorrectionScore)) {
    missing.push(`更正评分（需为：${VALID_SCORES.join('、')}）`)
  }
  const date = String(values['原现场日期'] ?? '').trim()
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    missing.push('原现场日期（需为 YYYY-MM-DD 格式，与巡检日期一致）')
  }
  return missing
}

/**
 * 核对补记所指向的原巡检：登记编号必须存在，现场日期必须与该次巡检日期完全一致，
 * 且原巡检必须处于「已确认」状态（补记只针对已确认巡检）。
 * 返回错误信息数组；空数组表示核对通过。
 */
export function verifyInspectionReference(
  inspection: EntryRow | undefined,
  registrationNo: string,
  fieldDate: string,
): string[] {
  const regNo = registrationNo.trim()
  const date = fieldDate.trim()
  const errors: string[] = []
  if (!regNo) {
    errors.push('请填写原巡检的登记编号')
    return errors
  }
  if (!inspection) {
    errors.push(`核对失败：登记编号 ${regNo} 对应的原巡检记录不存在，不能发起更正回执`)
    return errors
  }
  const actualDate = String(inspection['巡检日期'] ?? '').trim()
  if (!date) {
    errors.push('请填写该次现场日期以核对原巡检')
  } else if (actualDate !== date) {
    errors.push(
      `核对失败：登记编号 ${regNo} 的现场日期为「${actualDate || '未登记'}」，与补记填写的「${date}」不一致`,
    )
  }
  if (String(inspection.status) !== '已确认') {
    errors.push(
      `核对失败：原巡检 ${regNo} 当前状态为「${String(inspection.status)}」，仅已确认的田间巡检可以补记更正`,
    )
  }
  return errors
}

/** 同一张回执的幂等键：原巡检登记编号。同一编号永远只有一张回执。 */
export function idempotencyKey(originalRegNo: string): string {
  return String(originalRegNo ?? '').trim()
}

/** 稳定的短指纹（FNV-1a），用于来源集合标识；不受重发次数影响。 */
export function fingerprint(parts: Array<string | number | null | undefined>): string {
  const text = parts.map((part) => String(part ?? '')).join('|')
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0').toUpperCase()
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    pending: rows.filter((row) => row.status === STATUS_PENDING).length,
    archived: rows.filter((row) => row.status === STATUS_ARCHIVED).length,
    byStatus: Object.fromEntries(STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length])),
  }
}
