/**
 * 巡检更正回执 —— 本地工作流服务（唯一业务编排入口）。
 *
 * 持久化沿用本地数据层：
 * - `correction_receipt`：更正回执集合（与其它模块同存于 localStorage 的
 *   `field-patrol:entries`，刷新/重开不丢）；
 * - `report_source`：总结报告对原巡检的「领用」来源链接（含旧评分/旧照片快照）；
 * - `field-patrol:correction-outbox`：手机端离线发送队列（与 public/desk 手机页共用）。
 *
 * 关键不变量：
 * 1. 发起补记必须核对原巡检的登记编号 + 该次现场日期；
 * 2. 同一原巡检登记编号无论手机发送多少遍，只有一张回执（幂等合并）；
 * 3. 原巡检行不被改写，旧评分/旧照片以快照形式留在领用链接与回执上，全程可追原始观察；
 * 4. 报告确认前必须查看关联回执；确认结果绑定「一套完整来源」（报告-领用巡检-唯一回执）；
 * 5. 接手人可随时取得待归档补记待办；归档后状态流转送达报告人并与报告关联。
 */
import { listRows, resetRows, saveRows } from '@/data/local-store'
import type { ActionResult, EntryRow } from '@/data/types'
import {
  MODULE as CORRECTION_MODULE,
  STATUS_ARCHIVED,
  STATUS_PENDING,
  STATUS_REJECTED,
  fingerprint,
  validate,
  verifyInspectionReference,
} from '@/domain/correction_receipt'

export { CORRECTION_MODULE }

/** 报告领用巡检来源链接所在集合。 */
export const REPORT_SOURCE_MODULE = 'report_source'
/** 手机补报发送队列在 localStorage 中的键（与 public/desk/correction-phone.js 共用）。 */
export const OUTBOX_STORAGE_KEY = 'field-patrol:correction-outbox'

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------

export type CorrectionStatus = typeof STATUS_PENDING | typeof STATUS_ARCHIVED | typeof STATUS_REJECTED

export type CorrectionEventKind =
  | '申请'
  | '重发'
  | '重新申请'
  | '查看'
  | '归档'
  | '驳回'
  | '送达'
  | '关联'
  | '报告确认'

export interface CorrectionEvent {
  at: string
  kind: CorrectionEventKind
  actor: string
  detail?: string
}

export interface CorrectionReceipt {
  id: number
  /** 回执编号，如 CORR-0001 */
  receiptNo: string
  /** 幂等键：原巡检登记编号（INSP-xxxx） */
  originalRegNo: string
  /** 核对通过的原巡检现场日期（巡检日期） */
  originalDate: string
  originalInspectionId: number | null
  /** 申请时冻结的旧评分快照 —— 补图期间仍可追到原始观察 */
  originalScore: string
  originalPhoto: string
  originalOwner: string
  /** 更正后的评分/照片 */
  correctedScore: string
  correctedPhoto: string
  correctedRow: string
  reason: string
  /** 现场发起人员（手机端） */
  applicant: string
  /** 接手人（确认归档者） */
  handler: string
  applyAt: string
  archiveAt: string | null
  status: CorrectionStatus
  /** 同一编号累计手机发送次数（重复发送只累加，不新增回执） */
  sendCount: number
  lastSentAt: string | null
  reportViewedAt: string | null
  reportViewer: string
  /** 归档后状态流转送达报告人的时间 */
  deliveredAt: string | null
  /** 已关联的报告登记编号列表（由「报告领用该巡检」派生/盖章） */
  linkedReportNos: string[]
  linkedAt: string | null
  /** 回执来源指纹（只与原编号+回执号有关，不随重发变化） */
  sourceFingerprint: string
  remark: string
  events: CorrectionEvent[]
}

export interface ReportSourceLink {
  id: number
  reportRegNo: string
  inspectionRegNo: string
  inspectionDate: string
  /** 领用时冻结的原评分/原照片快照 */
  scoreSnapshot: string
  photoSnapshot: string
  inspectionOwner: string
  sourceVersion: string
  claimedBy: string
  claimedAt: string
}

export interface CorrectionApplicationInput {
  originalRegNo: string
  originalDate: string
  correctedScore: string
  correctedPhoto: string
  reason: string
  applicant: string
  correctedRow?: string
  remark?: string
}

export interface SubmitCorrectionResult extends ActionResult {
  receipt?: CorrectionReceipt
  /** 本次是否为重复发送被幂等合并 */
  duplicated?: boolean
}

export interface ReportConfirmation {
  reportRegNo: string
  reportId: number
  confirmedBy: string
  confirmedAt: string
  /** 一套完整来源的集合标识 */
  sourceSetId: string
  inspectionRegNos: string[]
  receiptNos: string[]
  receiptIds: number[]
  reviewedReceiptIds: number[]
  complete: boolean
  message: string
}

export interface SourceSet {
  sourceSetId: string
  reportRegNo: string
  inspectionRegNos: string[]
  receiptNos: string[]
  claimIds: number[]
  builtAt: string
  complete: boolean
  reasons: string[]
}

export interface ReportSourceBundle {
  report: EntryRow | undefined
  links: ReportSourceLink[]
  inspections: Array<{
    regNo: string
    date: string
    currentScore: string
    currentPhoto: string
    scoreSnapshot: string
    photoSnapshot: string
    claimedBy: string
  }>
  receipts: CorrectionReceipt[]
  confirmation: ReportConfirmation | null
  sourceSet: SourceSet | null
}

export interface ConfirmReportOptions {
  actor?: string
  now?: string
  /** 已在界面上查看过的回执 id；'all' 表示系统在确认动作中统一查看 */
  reviewedReceiptIds?: number[] | 'all'
  /** 存在未查看回执时是否仍允许确认（默认 false：必须查看） */
  requireReview?: boolean
  /** 确认时自动把关联回执标记为已查看（通用动作入口使用） */
  autoView?: boolean
}

export interface ConfirmReportResult extends ActionResult {
  confirmation?: ReportConfirmation
  bundle?: ReportSourceBundle
  missing?: Array<{ id: number; receiptNo: string }>
  code?: 'CORRECTION_RECEIPT_NOT_REVIEWED'
}

export interface PhoneOutboxMessage extends CorrectionApplicationInput {
  id: string
  queuedAt: string
  attempts: number
  deliveredReceiptNo: string | null
  deliveredAt: string | null
}

export interface PhoneSendResult {
  ok: boolean
  /** true 表示消息只进入本机 outbox（断网或投递失败待重试） */
  queued: boolean
  message: PhoneOutboxMessage
  error?: string
}

export interface PhoneChannel {
  readonly online: boolean
  setOnline(online: boolean): void
  sendCorrection(input: CorrectionApplicationInput): PhoneSendResult
  messages(): PhoneOutboxMessage[]
  pendingMessages(): PhoneOutboxMessage[]
  flush(options?: { now?: string }): FlushResult
  clearDelivered(): void
}

export interface FlushResult {
  processed: number
  delivered: number
  merged: number
  failures: Array<{ id: string; message: string }>
}

// ---------------------------------------------------------------------------
// 时间与存储小工具
// ---------------------------------------------------------------------------

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatDateTime(date: Date = new Date()): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`
}

function resolveNow(now?: string): string {
  return now ?? formatDateTime()
}

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined' || !window.localStorage) return fallback
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  window.localStorage.setItem(key, JSON.stringify(value))
}

// ---------------------------------------------------------------------------
// 行 <-> 富模型映射（回执与领用链接都落在共享 entries 存储里）
// ---------------------------------------------------------------------------

function parseEvents(raw: unknown): CorrectionEvent[] {
  if (Array.isArray(raw)) return raw as CorrectionEvent[]
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? (parsed as CorrectionEvent[]) : []
    } catch {
      return []
    }
  }
  return []
}

function splitReportNos(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((item) => String(item)).filter(Boolean)
  if (typeof raw === 'string' && raw.trim()) {
    return raw
      .split(/[，,、；;]/)
      .map((item) => item.trim())
      .filter(Boolean)
  }
  return []
}

export function receiptToRow(receipt: CorrectionReceipt): EntryRow {
  return {
    id: receipt.id,
    status: receipt.status,
    pending: receipt.status === STATUS_PENDING,
    abnormal: false,
    回执编号: receipt.receiptNo,
    原巡检登记编号: receipt.originalRegNo,
    原现场日期: receipt.originalDate,
    原评分快照: receipt.originalScore,
    原照片快照: receipt.originalPhoto,
    原巡检负责人: receipt.originalOwner,
    更正评分: receipt.correctedScore,
    更正照片: receipt.correctedPhoto,
    更正行: receipt.correctedRow,
    更正原因: receipt.reason,
    发起人员: receipt.applicant,
    接手人: receipt.handler,
    申请时间: receipt.applyAt,
    归档时间: receipt.archiveAt ?? '',
    关联报告编号: receipt.linkedReportNos.join('，'),
    关联时间: receipt.linkedAt ?? '',
    报告查看时间: receipt.reportViewedAt ?? '',
    报告查看人: receipt.reportViewer,
    送达时间: receipt.deliveredAt ?? '',
    最后发送时间: receipt.lastSentAt ?? '',
    发送次数: receipt.sendCount,
    来源指纹: receipt.sourceFingerprint,
    流转日志: JSON.stringify(receipt.events),
    备注说明: receipt.remark,
  }
}

export function rowToReceipt(row: EntryRow): CorrectionReceipt {
  const id = Number(row.id) || 0
  return {
    id,
    receiptNo: String(row['回执编号'] ?? `CORR-${String(id).padStart(4, '0')}`),
    originalRegNo: String(row['原巡检登记编号'] ?? ''),
    originalDate: String(row['原现场日期'] ?? ''),
    originalInspectionId: null,
    originalScore: String(row['原评分快照'] ?? ''),
    originalPhoto: String(row['原照片快照'] ?? ''),
    originalOwner: String(row['原巡检负责人'] ?? ''),
    correctedScore: String(row['更正评分'] ?? ''),
    correctedPhoto: String(row['更正照片'] ?? ''),
    correctedRow: String(row['更正行'] ?? ''),
    reason: String(row['更正原因'] ?? ''),
    applicant: String(row['发起人员'] ?? ''),
    handler: String(row['接手人'] ?? ''),
    applyAt: String(row['申请时间'] ?? ''),
    archiveAt: row['归档时间'] ? String(row['归档时间']) : null,
    status: (String(row.status) as CorrectionStatus) || STATUS_PENDING,
    sendCount: Number(row['发送次数']) || 1,
    lastSentAt: row['最后发送时间'] ? String(row['最后发送时间']) : null,
    reportViewedAt: row['报告查看时间'] ? String(row['报告查看时间']) : null,
    reportViewer: String(row['报告查看人'] ?? ''),
    deliveredAt: row['送达时间'] ? String(row['送达时间']) : null,
    linkedReportNos: splitReportNos(row['关联报告编号']),
    linkedAt: row['关联时间'] ? String(row['关联时间']) : null,
    sourceFingerprint: String(row['来源指纹'] ?? fingerprint([String(row['回执编号'] ?? id), String(row['原巡检登记编号'] ?? '')])),
    remark: String(row['备注说明'] ?? ''),
    events: parseEvents(row['流转日志']),
  }
}

function linkToRow(link: ReportSourceLink): EntryRow {
  return {
    id: link.id,
    status: '已领用',
    pending: false,
    abnormal: false,
    报告登记编号: link.reportRegNo,
    巡检登记编号: link.inspectionRegNo,
    巡检现场日期: link.inspectionDate,
    领用评分快照: link.scoreSnapshot,
    领用照片快照: link.photoSnapshot,
    巡检负责人: link.inspectionOwner,
    来源版本: link.sourceVersion,
    领用人: link.claimedBy,
    领用时间: link.claimedAt,
  }
}

function rowToLink(row: EntryRow): ReportSourceLink {
  return {
    id: Number(row.id) || 0,
    reportRegNo: String(row['报告登记编号'] ?? ''),
    inspectionRegNo: String(row['巡检登记编号'] ?? ''),
    inspectionDate: String(row['巡检现场日期'] ?? ''),
    scoreSnapshot: String(row['领用评分快照'] ?? ''),
    photoSnapshot: String(row['领用照片快照'] ?? ''),
    inspectionOwner: String(row['巡检负责人'] ?? ''),
    sourceVersion: String(row['来源版本'] ?? 'v1.0'),
    claimedBy: String(row['领用人'] ?? ''),
    claimedAt: String(row['领用时间'] ?? ''),
  }
}

// ---------------------------------------------------------------------------
// 查询
// ---------------------------------------------------------------------------

export interface ReceiptFilter {
  status?: string
  originalRegNo?: string
  reportRegNo?: string
  keyword?: string
}

export function listCorrectionReceipts(filter: ReceiptFilter = {}): CorrectionReceipt[] {
  let rows = listRows(CORRECTION_MODULE)
  if (filter.status) rows = rows.filter((row) => String(row.status) === filter.status)
  const originalRegNo = filter.originalRegNo?.trim()
  if (originalRegNo) {
    rows = rows.filter((row) => String(row['原巡检登记编号'] ?? '') === originalRegNo)
  }
  const reportRegNo = filter.reportRegNo?.trim()
  if (reportRegNo) {
    rows = rows.filter((row) => splitReportNos(row['关联报告编号']).includes(reportRegNo))
  }
  if (filter.keyword?.trim()) {
    const kw = filter.keyword.trim()
    rows = rows.filter((row) =>
      ['回执编号', '原巡检登记编号', '更正原因', '发起人员', '接手人']
        .some((field) => String(row[field] ?? '').includes(kw)),
    )
  }
  return rows.map(rowToReceipt).sort((a, b) => (a.applyAt < b.applyAt ? 1 : a.applyAt > b.applyAt ? -1 : b.id - a.id))
}

export function getCorrectionReceipt(idOrReceiptNo: number | string): CorrectionReceipt | undefined {
  const rows = listRows(CORRECTION_MODULE)
  const row =
    typeof idOrReceiptNo === 'number'
      ? rows.find((item) => Number(item.id) === idOrReceiptNo)
      : rows.find((item) => String(item['回执编号'] ?? '') === idOrReceiptNo || String(item.id) === String(idOrReceiptNo))
  return row ? rowToReceipt(row) : undefined
}

/** 同一原巡检登记编号至多一张回执（幂等约束的读取侧）。 */
export function findReceiptByOriginalRegNo(originalRegNo: string): CorrectionReceipt | undefined {
  const regNo = originalRegNo.trim()
  const row = listRows(CORRECTION_MODULE).find((item) => String(item['原巡检登记编号'] ?? '') === regNo)
  return row ? rowToReceipt(row) : undefined
}

export function listReportSources(reportRegNo?: string): ReportSourceLink[] {
  let rows = listRows(REPORT_SOURCE_MODULE)
  if (reportRegNo) rows = rows.filter((row) => String(row['报告登记编号'] ?? '') === reportRegNo.trim())
  return rows.map(rowToLink).sort((a, b) => a.id - b.id)
}

/** 接手人待办：所有「待归档」回执。 */
export function listCorrectionTodos(): CorrectionReceipt[] {
  return listCorrectionReceipts({ status: STATUS_PENDING })
}

export function pendingCorrectionCount(): number {
  return listCorrectionTodos().length
}

export function hasPendingCorrections(): boolean {
  return pendingCorrectionCount() > 0
}

/** 核对原巡检引用（供 UI 的「核对」按钮与表单复用）。 */
export function inspectCorrectionReference(
  originalRegNo: string,
  originalDate: string,
): { ok: boolean; errors: string[]; inspection?: EntryRow } {
  const regNo = originalRegNo.trim()
  const inspection = listRows('inspection').find((row) => String(row['登记编号'] ?? '') === regNo)
  const errors = verifyInspectionReference(inspection, regNo, originalDate)
  return { ok: errors.length === 0, errors, inspection }
}

/** 通用 createEntry 的中文键值 → 申请入参适配。 */
export function applicationInputFromRowValues(values: Record<string, string>): CorrectionApplicationInput {
  return {
    originalRegNo: String(values['原巡检登记编号'] ?? ''),
    originalDate: String(values['原现场日期'] ?? ''),
    correctedScore: String(values['更正评分'] ?? ''),
    correctedPhoto: String(values['更正照片'] ?? ''),
    correctedRow: String(values['更正行'] ?? ''),
    reason: String(values['更正原因'] ?? ''),
    applicant: String(values['发起人员'] ?? ''),
    remark: String(values['备注说明'] ?? ''),
  }
}

// ---------------------------------------------------------------------------
// 发起申请（幂等核心）
// ---------------------------------------------------------------------------

function appendEvent(receipt: CorrectionReceipt, event: CorrectionEvent): void {
  receipt.events.push(event)
}

export function submitCorrectionApplication(
  input: CorrectionApplicationInput,
  options: { now?: string } = {},
): SubmitCorrectionResult {
  const now = resolveNow(options.now)
  const values: Record<string, string> = {
    原巡检登记编号: input.originalRegNo ?? '',
    原现场日期: input.originalDate ?? '',
    更正评分: input.correctedScore ?? '',
    更正照片: input.correctedPhoto ?? '',
    更正原因: input.reason ?? '',
    发起人员: input.applicant ?? '',
  }
  const missing = validate(values)
  if (missing.length) {
    return { ok: false, message: `更正申请信息不完整：${missing.join('、')}` }
  }

  const regNo = input.originalRegNo.trim()
  const date = input.originalDate.trim()
  const inspection = listRows('inspection').find((row) => String(row['登记编号'] ?? '') === regNo)
  const referenceErrors = verifyInspectionReference(inspection, regNo, date)
  if (referenceErrors.length) {
    return { ok: false, message: referenceErrors[0] }
  }
  const original = inspection as EntryRow

  const rows = listRows(CORRECTION_MODULE)
  const existingRow = rows.find((row) => String(row['原巡检登记编号'] ?? '') === regNo)

  // 同一编号已有回执：无论手机发送几遍，都合并到这一张回执。
  if (existingRow) {
    const receipt = rowToReceipt(existingRow)
    receipt.sendCount += 1
    receipt.lastSentAt = now
    receipt.correctedScore = input.correctedScore.trim()
    receipt.correctedPhoto = input.correctedPhoto.trim()
    receipt.correctedRow = (input.correctedRow ?? '').trim()
    receipt.reason = input.reason.trim()
    if (input.applicant?.trim()) receipt.applicant = input.applicant.trim()
    if (input.remark?.trim()) receipt.remark = input.remark.trim()

    if (receipt.status === STATUS_REJECTED) {
      // 驳回后的重新申请仍复用同一张回执，不产生第二张。
      receipt.status = STATUS_PENDING
      receipt.archiveAt = null
      receipt.handler = ''
      appendEvent(receipt, {
        at: now,
        kind: '重新申请',
        actor: receipt.applicant,
        detail: `按补报内容重新提交（第 ${receipt.sendCount} 次发送），等待接手人归档`,
      })
    } else {
      appendEvent(receipt, {
        at: now,
        kind: '重发',
        actor: receipt.applicant,
        detail: `手机重复发送/补报评分与照片更正，已幂等合并（累计第 ${receipt.sendCount} 次）`,
      })
    }

    const index = rows.findIndex((row) => Number(row.id) === receipt.id)
    rows[index] = receiptToRow(receipt)
    saveRows(CORRECTION_MODULE, rows)
    return {
      ok: true,
      duplicated: true,
      receipt,
      message: `登记编号 ${regNo} 的补记已幂等合并到同一张回执 ${receipt.receiptNo}（累计发送 ${receipt.sendCount} 次），无论手机发送几遍都只有这一张回执`,
    }
  }

  // 首次申请：冻结原观察快照，原巡检行保持不动。
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const receiptNo = `CORR-${String(id).padStart(4, '0')}`
  const receipt: CorrectionReceipt = {
    id,
    receiptNo,
    originalRegNo: regNo,
    originalDate: date,
    originalInspectionId: Number(original.id) || null,
    originalScore: String(original['长势评分'] ?? ''),
    originalPhoto: String(original['现场照片'] ?? ''),
    originalOwner: String(original['负责人'] ?? ''),
    correctedScore: input.correctedScore.trim(),
    correctedPhoto: input.correctedPhoto.trim(),
    correctedRow: (input.correctedRow ?? '').trim(),
    reason: input.reason.trim(),
    applicant: input.applicant.trim(),
    handler: '',
    applyAt: now,
    archiveAt: null,
    status: STATUS_PENDING,
    sendCount: 1,
    lastSentAt: now,
    reportViewedAt: null,
    reportViewer: '',
    deliveredAt: null,
    linkedReportNos: [],
    linkedAt: null,
    sourceFingerprint: fingerprint([receiptNo, regNo]),
    remark: (input.remark ?? '').trim(),
    events: [
      {
        at: now,
        kind: '申请',
        actor: input.applicant.trim(),
        detail: `针对原巡检 ${regNo}（现场日期 ${date}）发起照片/评分更正申请`,
      },
    ],
  }
  rows.push(receiptToRow(receipt))
  saveRows(CORRECTION_MODULE, rows)
  return {
    ok: true,
    receipt,
    duplicated: false,
    message: `更正回执 ${receiptNo} 已发起，已核对原巡检 ${regNo}（${date}），等待接手人确认归档`,
  }
}

// ---------------------------------------------------------------------------
// 查看 / 归档 / 驳回（接手人）
// ---------------------------------------------------------------------------

export function viewCorrectionReceipt(
  idOrReceiptNo: number | string,
  options: { reportRegNo?: string; actor?: string; now?: string } = {},
): ActionResult & { receipt?: CorrectionReceipt } {
  const receipt = getCorrectionReceipt(idOrReceiptNo)
  if (!receipt) return { ok: false, message: `没有找到回执 ${String(idOrReceiptNo)}` }
  const now = resolveNow(options.now)
  const actor = options.actor?.trim() || receipt.reportViewer || '报告领用者'
  if (!receipt.reportViewedAt) {
    receipt.reportViewedAt = now
    receipt.reportViewer = actor
  }
  appendEvent(receipt, {
    at: now,
    kind: '查看',
    actor,
    detail: options.reportRegNo
      ? `总结报告 ${options.reportRegNo} 确认前查看本回执（旧评分 ${receipt.originalScore} → 更正评分 ${receipt.correctedScore}）`
      : '查看更正回执',
  })
  persistReceipt(receipt)
  return { ok: true, receipt, message: `已查看回执 ${receipt.receiptNo}` }
}

function persistReceipt(receipt: CorrectionReceipt): void {
  const rows = listRows(CORRECTION_MODULE)
  const index = rows.findIndex((row) => Number(row.id) === receipt.id)
  const row = receiptToRow(receipt)
  if (index >= 0) rows[index] = row
  else rows.push(row)
  saveRows(CORRECTION_MODULE, rows)
}

/** 归档后把状态流转送给领用了该巡检的报告人，并完成关联盖章。 */
function deliverAndLink(receipt: CorrectionReceipt, now: string): string[] {
  const links = listReportSources().filter((link) => link.inspectionRegNo === receipt.originalRegNo)
  const reportNos = Array.from(new Set(links.map((link) => link.reportRegNo)))
  if (reportNos.length === 0) return []
  const newlyLinked = reportNos.filter((no) => !receipt.linkedReportNos.includes(no))
  receipt.linkedReportNos = Array.from(new Set([...receipt.linkedReportNos, ...reportNos]))
  if (!receipt.deliveredAt) receipt.deliveredAt = now
  if (!receipt.linkedAt) receipt.linkedAt = now
  appendEvent(receipt, {
    at: now,
    kind: '送达',
    actor: receipt.handler || '接手人',
    detail: `回执已归档，状态流转送给正在编写总结报告的人：${reportNos.join('、')}`,
  })
  for (const reportNo of newlyLinked) {
    appendEvent(receipt, {
      at: now,
      kind: '关联',
      actor: receipt.handler || '接手人',
      detail: `更正回执 ${receipt.receiptNo} 已关联到总结报告 ${reportNo}（来源：报告领用原巡检 ${receipt.originalRegNo}）`,
    })
  }
  return reportNos
}

export function archiveCorrectionReceipt(
  idOrReceiptNo: number | string,
  options: { handler?: string; now?: string } = {},
): SubmitCorrectionResult {
  const receipt = getCorrectionReceipt(idOrReceiptNo)
  if (!receipt) return { ok: false, message: `没有找到回执 ${String(idOrReceiptNo)}` }
  const now = resolveNow(options.now)
  const handler = options.handler?.trim() || receipt.handler || '接手人'

  if (receipt.status === STATUS_ARCHIVED) {
    return { ok: true, receipt, duplicated: true, message: `回执 ${receipt.receiptNo} 已归档，无需重复归档` }
  }
  if (receipt.status === STATUS_REJECTED) {
    return { ok: false, message: `回执 ${receipt.receiptNo} 已驳回，不能直接归档；请由现场人员重新提交` }
  }

  receipt.status = STATUS_ARCHIVED
  receipt.handler = handler
  receipt.archiveAt = now
  appendEvent(receipt, {
    at: now,
    kind: '归档',
    actor: handler,
    detail: '接手人核对更正照片与评分后确认归档',
  })
  const linkedReports = deliverAndLink(receipt, now)
  persistReceipt(receipt)
  return {
    ok: true,
    receipt,
    message: linkedReports.length
      ? `回执 ${receipt.receiptNo} 已确认归档，状态流转已送达报告 ${linkedReports.join('、')}`
      : `回执 ${receipt.receiptNo} 已确认归档（暂未发现领用原巡检 ${receipt.originalRegNo} 的报告）`,
  }
}

export function rejectCorrectionReceipt(
  idOrReceiptNo: number | string,
  options: { handler?: string; reason?: string; now?: string } = {},
): SubmitCorrectionResult {
  const receipt = getCorrectionReceipt(idOrReceiptNo)
  if (!receipt) return { ok: false, message: `没有找到回执 ${String(idOrReceiptNo)}` }
  if (receipt.status !== STATUS_PENDING) {
    return { ok: false, message: `回执 ${receipt.receiptNo} 当前为「${receipt.status}」，不能驳回` }
  }
  const now = resolveNow(options.now)
  const handler = options.handler?.trim() || '接手人'
  receipt.status = STATUS_REJECTED
  receipt.handler = handler
  receipt.archiveAt = now
  appendEvent(receipt, {
    at: now,
    kind: '驳回',
    actor: handler,
    detail: options.reason?.trim() ? `驳回原因：${options.reason.trim()}` : '接手人驳回该更正申请',
  })
  persistReceipt(receipt)
  return { ok: true, receipt, message: `回执 ${receipt.receiptNo} 已驳回，现场人员可在同一张回执上重新提交` }
}

// ---------------------------------------------------------------------------
// 报告领用原巡检（来源链接 + 旧观察快照）
// ---------------------------------------------------------------------------

export function claimInspectionForReport(
  reportRegNo: string,
  inspectionRegNo: string,
  options: { claimedBy?: string; now?: string } = {},
): ActionResult & { link?: ReportSourceLink; receipt?: CorrectionReceipt } {
  const reportNo = reportRegNo.trim()
  const inspNo = inspectionRegNo.trim()
  const report = listRows('report').find((row) => String(row['登记编号'] ?? '') === reportNo)
  if (!report) return { ok: false, message: `没有找到登记编号为 ${reportNo} 的总结报告` }
  const inspection = listRows('inspection').find((row) => String(row['登记编号'] ?? '') === inspNo)
  if (!inspection) return { ok: false, message: `没有找到登记编号为 ${inspNo} 的田间巡检` }

  const links = listRows(REPORT_SOURCE_MODULE)
  const existing = links.find(
    (row) => String(row['报告登记编号'] ?? '') === reportNo && String(row['巡检登记编号'] ?? '') === inspNo,
  )
  if (existing) {
    return { ok: true, link: rowToLink(existing), message: `报告 ${reportNo} 已领用巡检 ${inspNo}，无需重复领用` }
  }

  const now = resolveNow(options.now)
  const id = Math.max(0, ...links.map((row) => Number(row.id) || 0)) + 1
  const link: ReportSourceLink = {
    id,
    reportRegNo: reportNo,
    inspectionRegNo: inspNo,
    inspectionDate: String(inspection['巡检日期'] ?? ''),
    scoreSnapshot: String(inspection['长势评分'] ?? ''),
    photoSnapshot: String(inspection['现场照片'] ?? ''),
    inspectionOwner: String(inspection['负责人'] ?? ''),
    sourceVersion: String(inspection['生效版本'] ?? 'v1.0'),
    claimedBy: options.claimedBy?.trim() || String(report['负责人'] ?? '报告领用者'),
    claimedAt: now,
  }
  links.push(linkToRow(link))
  saveRows(REPORT_SOURCE_MODULE, links)

  // 若更正回执已先归档，领用发生后立即补做送达与关联。
  const receipt = findReceiptByOriginalRegNo(inspNo)
  if (receipt && receipt.status === STATUS_ARCHIVED) {
    deliverAndLink(receipt, now)
    persistReceipt(receipt)
    return {
      ok: true,
      link,
      receipt,
      message: `报告 ${reportNo} 已领用巡检 ${inspNo}；已归档回执 ${receipt.receiptNo} 已自动关联到本报告`,
    }
  }
  return { ok: true, link, message: `报告 ${reportNo} 已领用巡检 ${inspNo}，旧评分「${link.scoreSnapshot}」已冻结为来源快照` }
}

/** 领用者重新打开报告时，核对某张回执是否关联到本报告。 */
export function getCorrectionsForReport(reportRegNo: string): Array<{
  receipt: CorrectionReceipt
  associated: boolean
  viaInspectionRegNo: string
  claimed: boolean
}> {
  const bundle = getReportSourceBundle(reportRegNo)
  const claimedRegNos = new Set(bundle.links.map((link) => link.inspectionRegNo))
  return bundle.receipts.map((receipt) => ({
    receipt,
    associated: claimedRegNos.has(receipt.originalRegNo),
    viaInspectionRegNo: receipt.originalRegNo,
    claimed: receipt.linkedReportNos.includes(reportRegNo.trim()),
  }))
}

export function isCorrectionAssociatedWithReport(
  receiptIdOrNo: number | string,
  reportRegNo: string,
): boolean {
  const receipt = getCorrectionReceipt(receiptIdOrNo)
  if (!receipt) return false
  const claimed = listReportSources(reportRegNo).some(
    (link) => link.inspectionRegNo === receipt.originalRegNo,
  )
  return claimed
}

// ---------------------------------------------------------------------------
// 来源集合与报告确认（R4：确认结果只对应一套完整来源）
// ---------------------------------------------------------------------------

function buildSourceSet(
  reportRegNo: string,
  links: ReportSourceLink[],
  receipts: CorrectionReceipt[],
  now: string,
): SourceSet {
  const inspectionRegNos = Array.from(new Set(links.map((link) => link.inspectionRegNo))).sort()
  const setRegNos = new Set(inspectionRegNos)
  const relatedReceipts = receipts
    .filter((receipt) => setRegNos.has(receipt.originalRegNo))
    .sort((a, b) => a.receiptNo.localeCompare(b.receiptNo))
  const receiptNos = relatedReceipts.map((receipt) => receipt.receiptNo)
  const sourceSetId = `SET-${fingerprint([reportRegNo, ...inspectionRegNos, ...receiptNos])}`
  const reasons: string[] = []
  const uniqueLinks = links.length === inspectionRegNos.length
  if (!uniqueLinks) reasons.push('存在重复领用链接')
  for (const link of links) {
    if (!link.scoreSnapshot) reasons.push(`巡检 ${link.inspectionRegNo} 缺少旧评分快照`)
    if (!link.inspectionDate) reasons.push(`巡检 ${link.inspectionRegNo} 缺少现场日期`)
  }
  for (const receipt of relatedReceipts) {
    if (!receipt.originalScore || !receipt.correctedScore) {
      reasons.push(`回执 ${receipt.receiptNo} 缺少新旧评分`)
    }
    if (!receipt.originalDate) reasons.push(`回执 ${receipt.receiptNo} 缺少核对现场日期`)
  }
  return {
    sourceSetId,
    reportRegNo,
    inspectionRegNos,
    receiptNos,
    claimIds: links.map((link) => link.id),
    builtAt: now,
    complete: reasons.length === 0 && links.length > 0,
    reasons,
  }
}

export function getReportSourceBundle(reportRef: number | string): ReportSourceBundle {
  const report = findReportRow(reportRef)
  const reportRegNo = report ? String(report['登记编号'] ?? '') : String(reportRef)
  const links = listReportSources(reportRegNo)
  const allReceipts = listCorrectionReceipts()
  const now = formatDateTime()
  const sourceSet = links.length || allReceipts.some((r) => links.some((l) => l.inspectionRegNo === r.originalRegNo))
    ? buildSourceSet(reportRegNo, links, allReceipts, now)
    : null
  const setRegNos = new Set(links.map((link) => link.inspectionRegNo))
  const receipts = allReceipts
    .filter((receipt) => setRegNos.has(receipt.originalRegNo))
    .sort((a, b) => a.receiptNo.localeCompare(b.receiptNo))
  const inspections = links.map((link) => {
    const insp = listRows('inspection').find((row) => String(row['登记编号'] ?? '') === link.inspectionRegNo)
    return {
      regNo: link.inspectionRegNo,
      date: link.inspectionDate,
      currentScore: insp ? String(insp['长势评分'] ?? '') : '',
      currentPhoto: insp ? String(insp['现场照片'] ?? '') : '',
      scoreSnapshot: link.scoreSnapshot,
      photoSnapshot: link.photoSnapshot,
      claimedBy: link.claimedBy,
    }
  })
  const confirmation = parseConfirmation(report)
  return { report, links, inspections, receipts, confirmation, sourceSet }
}

function findReportRow(reportRef: number | string): EntryRow | undefined {
  const rows = listRows('report')
  if (typeof reportRef === 'number') return rows.find((row) => Number(row.id) === reportRef)
  return rows.find((row) => String(row['登记编号'] ?? '') === reportRef || String(row.id) === reportRef)
}

function parseConfirmation(report?: EntryRow): ReportConfirmation | null {
  const raw = report?.['确认结果']
  if (typeof raw !== 'string' || !raw.trim()) return null
  try {
    return JSON.parse(raw) as ReportConfirmation
  } catch {
    return null
  }
}

export function getReportConfirmation(reportRef: number | string): ReportConfirmation | null {
  return parseConfirmation(findReportRow(reportRef))
}

/**
 * 报告确认（R4 主入口）：
 * - 先汇总该报告领用巡检对应的全部更正回执；
 * - 存在未查看回执且未显式豁免时拒绝确认（报告确认需查看巡检更正回执）；
 * - 确认后把报告置为「已确认」，并落盘一份只含一套来源集合的确认结果；
 * - 给关联回执追加「报告确认」流转事件。
 */
export function confirmReport(
  reportRef: number | string,
  options: ConfirmReportOptions = {},
): ConfirmReportResult {
  const report = findReportRow(reportRef)
  if (!report) return { ok: false, message: `没有找到报告 ${String(reportRef)}` }
  const reportRegNo = String(report['登记编号'] ?? '')
  const now = resolveNow(options.now)
  const actor = options.actor?.trim() || String(report['负责人'] ?? '报告领用者')

  const bundle = getReportSourceBundle(reportRegNo)
  const related = bundle.receipts

  if (options.autoView) {
    for (const receipt of related) {
      if (!receipt.reportViewedAt) viewCorrectionReceipt(receipt.id, { reportRegNo, actor, now })
    }
  }

  const reviewed = new Set<number>()
  if (options.reviewedReceiptIds === 'all' || options.autoView) {
    related.forEach((receipt) => reviewed.add(receipt.id))
  } else if (Array.isArray(options.reviewedReceiptIds)) {
    options.reviewedReceiptIds.forEach((id) => reviewed.add(Number(id)))
  }
  const missing = related
    .filter((receipt) => !receipt.reportViewedAt && !reviewed.has(receipt.id))
    .map((receipt) => ({ id: receipt.id, receiptNo: receipt.receiptNo }))

  if (missing.length > 0 && options.requireReview !== false) {
    return {
      ok: false,
      code: 'CORRECTION_RECEIPT_NOT_REVIEWED',
      message: `报告确认前需查看巡检更正回执：${missing.map((item) => item.receiptNo).join('、')}`,
      missing,
      bundle,
    }
  }

  // 调用方显式声明已查看但尚未落痕的，补盖查看时间与流转记录（已查看的不重复记事件）。
  for (const receipt of related) {
    if (!reviewed.has(receipt.id)) continue
    const fresh = getCorrectionReceipt(receipt.id)
    if (fresh && !fresh.reportViewedAt) {
      viewCorrectionReceipt(receipt.id, { reportRegNo, actor, now })
    }
  }

  const finalBundle = getReportSourceBundle(reportRegNo)
  const sourceSet = finalBundle.sourceSet ?? buildSourceSet(reportRegNo, finalBundle.links, related, now)
  const confirmation: ReportConfirmation = {
    reportRegNo,
    reportId: Number(report.id) || 0,
    confirmedBy: actor,
    confirmedAt: now,
    sourceSetId: sourceSet.sourceSetId,
    inspectionRegNos: sourceSet.inspectionRegNos,
    receiptNos: sourceSet.receiptNos,
    receiptIds: related.map((receipt) => receipt.id),
    reviewedReceiptIds: related.map((receipt) => receipt.id),
    complete: sourceSet.complete,
    message:
      sourceSet.inspectionRegNos.length === 0
        ? '报告未领用巡检来源，确认结果不含巡检来源集合'
        : `确认结果对应 1 套完整来源：领用巡检 ${sourceSet.inspectionRegNos.length} 条、唯一更正回执 ${sourceSet.receiptNos.length} 张（${sourceSet.sourceSetId}）`,
  }

  const reportRows = listRows('report')
  const index = reportRows.findIndex((row) => Number(row.id) === Number(report.id))
  const updatedReport: EntryRow = {
    ...reportRows[index],
    status: '已确认',
    pending: false,
    确认人: actor,
    确认时间: now,
    来源集合指纹: sourceSet.sourceSetId,
    确认结果: JSON.stringify(confirmation),
  }
  reportRows[index] = updatedReport
  saveRows('report', reportRows)

  for (const receipt of related) {
    const current = getCorrectionReceipt(receipt.id)
    if (!current) continue
    appendEvent(current, {
      at: now,
      kind: '报告确认',
      actor,
      detail: `报告 ${reportRegNo} 已确认，确认结果只绑定一套来源 ${sourceSet.sourceSetId}（回执 ${current.receiptNo} 唯一）`,
    })
    persistReceipt(current)
  }

  return {
    ok: true,
    message: `总结报告 ${reportRegNo} 已确认：${confirmation.message}`,
    confirmation,
    bundle: getReportSourceBundle(reportRegNo),
  }
}

/** 供通用 runAction 调用的报告确认入口（系统动作默认已查看关联回执）。 */
export function confirmReportEntry(
  reportId: number,
  options: ConfirmReportOptions = {},
): ConfirmReportResult {
  return confirmReport(reportId, { ...options, autoView: true })
}

// ---------------------------------------------------------------------------
// 手机离线发送通道（与 public/desk/correction-phone.js 共用 outbox 契约）
// ---------------------------------------------------------------------------

function outboxStorage(): Storage | undefined {
  if (typeof window !== 'undefined' && window.localStorage) return window.localStorage
  return undefined
}

function createMessageId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    try {
      return crypto.randomUUID()
    } catch {
      /* fall through */
    }
  }
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export function createPhoneCorrectionChannel(options: { now?: () => string } = {}): PhoneChannel {
  let online = typeof navigator !== 'undefined' ? navigator.onLine : true
  const nowText = () => options.now?.() ?? formatDateTime()

  function load(): PhoneOutboxMessage[] {
    return readJson<PhoneOutboxMessage[]>(OUTBOX_STORAGE_KEY, [])
  }
  function save(messages: PhoneOutboxMessage[]): void {
    writeJson(OUTBOX_STORAGE_KEY, messages)
  }

  return {
    get online() {
      return online
    },
    setOnline(next: boolean) {
      online = next
    },
    sendCorrection(input) {
      const message: PhoneOutboxMessage = {
        ...input,
        id: createMessageId(),
        queuedAt: nowText(),
        attempts: 0,
        deliveredReceiptNo: null,
        deliveredAt: null,
      }
      const messages = load()
      messages.push(message)
      if (!online) {
        save(messages)
        return { ok: true, queued: true, message }
      }
      // 在线时立即经幂等服务投递；失败则留在队列里，稍后 flush 重试。
      const result = submitCorrectionApplication(input, { now: nowText() })
      if (result.ok && result.receipt) {
        message.attempts += 1
        message.deliveredReceiptNo = result.receipt.receiptNo
        message.deliveredAt = nowText()
        save(messages.map((item) => (item.id === message.id ? message : item)))
        return { ok: true, queued: false, message }
      }
      save(messages)
      return { ok: false, queued: true, message, error: result.message }
    },
    messages: load,
    pendingMessages: () => load().filter((message) => !message.deliveredReceiptNo),
    flush(flushOptions = {}) {
      const stamp = flushOptions.now ?? nowText()
      const messages = load()
      const result: FlushResult = { processed: 0, delivered: 0, merged: 0, failures: [] }
      for (const message of messages) {
        if (message.deliveredReceiptNo) continue
        result.processed += 1
        message.attempts += 1
        const submitResult = submitCorrectionApplication(
          {
            originalRegNo: message.originalRegNo,
            originalDate: message.originalDate,
            correctedScore: message.correctedScore,
            correctedPhoto: message.correctedPhoto,
            reason: message.reason,
            applicant: message.applicant,
            correctedRow: message.correctedRow,
            remark: message.remark,
          },
          { now: stamp },
        )
        if (submitResult.ok && submitResult.receipt) {
          message.deliveredReceiptNo = submitResult.receipt.receiptNo
          message.deliveredAt = stamp
          result.delivered += 1
          if (submitResult.duplicated) result.merged += 1
        } else {
          result.failures.push({ id: message.id, message: submitResult.message })
        }
      }
      save(messages)
      return result
    },
    clearDelivered() {
      save(load().filter((message) => !message.deliveredReceiptNo))
    },
  }
}

/** 清空本特性全部运行期数据（测试/演示重置用）。 */
export function clearCorrectionData(): void {
  saveRows(CORRECTION_MODULE, [])
  saveRows(REPORT_SOURCE_MODULE, [])
  if (outboxStorage()) outboxStorage()!.removeItem(OUTBOX_STORAGE_KEY)
}

/** 恢复到种子数据（新集合无内置种子时为空）。 */
export function resetCorrectionData(): void {
  resetRows(CORRECTION_MODULE)
  resetRows(REPORT_SOURCE_MODULE)
  if (outboxStorage()) outboxStorage()!.removeItem(OUTBOX_STORAGE_KEY)
}
