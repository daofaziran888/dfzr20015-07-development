/**
 * 巡检更正回执 —— 业务规则与 R4 重叠窗口场景测试。
 *
 * R4 场景：旧巡检已被总结报告领用；手机在报告确认窗口断网并重复补报评分更正；
 * 校验 R4（REPO-0004）的确认结果只对应一套完整来源、同编号只有一张回执、
 * 旧评分全程可追溯；稍后接手人能确定是否还有补记待办，归档后与报告关联可核对。
 */
import { beforeEach, describe, expect, it } from 'vitest'

import { listRows, resetRows } from '@/data/local-store'
import { domainFor } from '@/domain'
import { createEntry, moduleMeta, runAction } from '@/api/local-service'
import {
  OUTBOX_STORAGE_KEY,
  archiveCorrectionReceipt,
  claimInspectionForReport,
  clearCorrectionData,
  confirmReport,
  createPhoneCorrectionChannel,
  getCorrectionReceipt,
  getCorrectionsForReport,
  getReportConfirmation,
  getReportSourceBundle,
  hasPendingCorrections,
  inspectCorrectionReference,
  isCorrectionAssociatedWithReport,
  listCorrectionReceipts,
  listCorrectionTodos,
  listReportSources,
  pendingCorrectionCount,
  rejectCorrectionReceipt,
  submitCorrectionApplication,
  viewCorrectionReceipt,
  type CorrectionApplicationInput,
} from '@/api/correction-service'

const r4Correction: CorrectionApplicationInput = {
  originalRegNo: 'INSP-0003',
  originalDate: '2026-08-20',
  correctedScore: '良',
  correctedPhoto: 'inspect-plota02-correct-row-20260820.jpg',
  correctedRow: 'A02地块第3行',
  reason: '巡完发现照片绑在错误行，已按实际行重新绑定照片并复核评分',
  applicant: '李四',
}

beforeEach(() => {
  // 每个用例从干净的新集合开始；巡检/报告恢复种子，避免确认动作污染其它用例。
  clearCorrectionData()
  resetRows('inspection')
  resetRows('report')
  window.localStorage.removeItem(OUTBOX_STORAGE_KEY)
})

describe('correction_receipt 模块登记', () => {
  it('在模块元数据与领域层登记了回执动作', () => {
    const meta = moduleMeta('correction_receipt')
    expect(meta.name).toBe('巡检更正回执')
    expect(meta.statuses).toEqual(['待归档', '已归档', '已驳回'])
    expect(meta.actions).toContain('确认归档')
    expect(meta.actions).toContain('驳回申请')
    expect(domainFor('correction_receipt').actionTarget('确认归档')).toBe('已归档')
    expect(domainFor('correction_receipt').actionTarget('驳回申请')).toBe('已驳回')
  })

  it('简写键 correction / inspection_correction 归一到同一集合', () => {
    expect(moduleMeta('correction').key).toBe('correction_receipt')
    expect(domainFor('inspection_correction').MODULE).toBe('correction_receipt')
  })

  it('存储层别名键与 correction_receipt 读到同一批回执', () => {
    submitCorrectionApplication(r4Correction)
    expect(listRows('correction')).toHaveLength(1)
    expect(listRows('inspection_correction')).toHaveLength(1)
    expect(listRows('correction_receipt')).toHaveLength(1)
    expect(listRows('correction')[0]['回执编号']).toBe('CORR-0001')
  })
})

describe('补记核对：登记编号 + 现场日期', () => {
  it('编号与日期都匹配已确认巡检时核对通过并冻结旧快照', () => {
    const check = inspectCorrectionReference('INSP-0003', '2026-08-20')
    expect(check.ok).toBe(true)
    expect(check.inspection?.['长势评分']).toBe('一般')

    const result = submitCorrectionApplication(r4Correction, { now: '2026-09-29 16:40:00' })
    expect(result.ok).toBe(true)
    expect(result.receipt?.receiptNo).toBe('CORR-0001')
    expect(result.receipt?.originalScore).toBe('一般')
    expect(result.receipt?.originalPhoto).toBe('inspect-plota02-20260820.jpg')
    expect(result.receipt?.status).toBe('待归档')
  })

  it('登记编号不存在时拒绝发起', () => {
    const result = submitCorrectionApplication({ ...r4Correction, originalRegNo: 'INSP-9999' })
    expect(result.ok).toBe(false)
    expect(result.message).toContain('不存在')
    expect(listCorrectionReceipts()).toHaveLength(0)
  })

  it('现场日期与该次巡检日期不一致时拒绝，并回显两个日期', () => {
    const result = submitCorrectionApplication({ ...r4Correction, originalDate: '2026-08-21' })
    expect(result.ok).toBe(false)
    expect(result.message).toContain('现场日期为「2026-08-20」')
    expect(result.message).toContain('2026-08-21')
  })

  it('待确认巡检不能发起更正（只针对已确认巡检）', () => {
    const result = submitCorrectionApplication({
      ...r4Correction,
      originalRegNo: 'INSP-0004',
      originalDate: '2026-09-10',
    })
    expect(result.ok).toBe(false)
    expect(result.message).toContain('当前状态为「待确认」')
  })

  it('缺少必填字段或评分词表非法时拒绝', () => {
    expect(submitCorrectionApplication({ ...r4Correction, reason: '' }).ok).toBe(false)
    const badScore = submitCorrectionApplication({ ...r4Correction, correctedScore: '优秀' })
    expect(badScore.ok).toBe(false)
    expect(badScore.message).toContain('更正评分（需为：优、良、一般、差）')
  })

  it('通用 createEntry 中文键入口同样执行核对与幂等编排', () => {
    const values = {
      原巡检登记编号: 'INSP-0001',
      原现场日期: '2026-07-15',
      更正评分: '优',
      更正照片: 'new-photo-1.jpg',
      更正原因: '照片行号绑定错误',
      发起人员: '张三',
    }
    const first = createEntry('correction_receipt', values)
    expect(first.ok).toBe(true)
    const second = createEntry('correction_receipt', values)
    expect(second.ok).toBe(true)
    expect(second.message).toContain('幂等合并')
    expect(listCorrectionReceipts()).toHaveLength(1)
    expect(listCorrectionReceipts()[0].sendCount).toBe(2)
  })
})

describe('幂等：同一编号无论发送几遍只有一张回执', () => {
  it('连续三次相同补报合并为一张回执，发送次数累加', () => {
    for (let i = 1; i <= 3; i += 1) {
      const result = submitCorrectionApplication(
        { ...r4Correction, remark: `第 ${i} 遍发送` },
        { now: `2026-09-29 16:4${i}:00` },
      )
      expect(result.ok).toBe(true)
      expect(result.receipt?.receiptNo).toBe('CORR-0001')
    }
    const all = listCorrectionReceipts()
    expect(all).toHaveLength(1)
    expect(all[0].sendCount).toBe(3)
    expect(all[0].events.filter((event) => event.kind === '重发')).toHaveLength(2)
    // 最新更正内容被合并，但旧快照始终是首次申请时冻结的「一般」。
    expect(all[0].correctedScore).toBe('良')
    expect(all[0].originalScore).toBe('一般')
  })

  it('不同原巡检编号各自一张回执', () => {
    const a = submitCorrectionApplication({ ...r4Correction, originalRegNo: 'INSP-0001', originalDate: '2026-07-15' })
    const b = submitCorrectionApplication({ ...r4Correction, originalRegNo: 'INSP-0002', originalDate: '2026-08-01' })
    expect(a.receipt?.receiptNo).toBe('CORR-0001')
    expect(b.receipt?.receiptNo).toBe('CORR-0002')
    expect(listCorrectionReceipts()).toHaveLength(2)
  })

  it('驳回后重新提交仍复用同一张回执', () => {
    const created = submitCorrectionApplication(r4Correction)
    const id = created.receipt!.id
    const rejected = rejectCorrectionReceipt(id, { handler: '王五', reason: '照片仍不清晰' })
    expect(rejected.ok).toBe(true)
    const again = submitCorrectionApplication({ ...r4Correction, correctedPhoto: 'clear-correct.jpg' })
    expect(again.ok).toBe(true)
    expect(again.receipt?.id).toBe(id)
    const receipts = listCorrectionReceipts()
    expect(receipts).toHaveLength(1)
    expect(receipts[0].status).toBe('待归档')
    expect(receipts[0].events.some((e) => e.kind === '驳回')).toBe(true)
    expect(receipts[0].events.some((e) => e.kind === '重新申请')).toBe(true)
  })
})

describe('旧评分溯源：补图期间原始观察不被改写', () => {
  it('回执快照、领用链接快照与原巡检行三者都保留旧评分', () => {
    claimInspectionForReport('REPO-0004', 'INSP-0003', { claimedBy: '张三' })
    submitCorrectionApplication(r4Correction)

    const inspection = listRows('inspection').find((row) => row['登记编号'] === 'INSP-0003')!
    expect(inspection['长势评分']).toBe('一般')
    expect(inspection['现场照片']).toBe('inspect-plota02-20260820.jpg')

    const link = listReportSources('REPO-0004')[0]
    expect(link.scoreSnapshot).toBe('一般')
    expect(link.photoSnapshot).toBe('inspect-plota02-20260820.jpg')

    const receipt = getCorrectionReceipt('CORR-0001')!
    expect(receipt.originalScore).toBe('一般')
    expect(receipt.originalPhoto).toBe('inspect-plota02-20260820.jpg')
  })
})

describe('R4 重叠窗口端到端：断网补报 → 一张回执 → 一套来源 → 待办 → 归档关联', () => {
  it('R4（REPO-0004）确认结果只对应一套完整来源，接手人随后可确定待办', () => {
    // ① 旧巡检 INSP-0003 已被报告人员张三领用（含旧评分快照）。
    const claim = claimInspectionForReport('REPO-0004', 'INSP-0003', {
      claimedBy: '张三',
      now: '2026-09-29 10:12:00',
    })
    expect(claim.ok).toBe(true)
    expect(listReportSources('REPO-0004')).toHaveLength(1)

    // ② 手机刚进入报告确认窗口即断开网络，同时把评分更正连发 3 遍（离线排队）。
    const phone = createPhoneCorrectionChannel({ now: () => '2026-09-29 16:40:00' })
    phone.setOnline(false)
    const sends = [0, 1, 2].map((i) =>
      phone.sendCorrection({ ...r4Correction, remark: `手机第 ${i + 1} 遍` }),
    )
    expect(sends.every((item) => item.queued)).toBe(true)
    expect(phone.pendingMessages()).toHaveLength(3)
    // 队列未同步前，工作站接手人看不到回执待办。
    expect(pendingCorrectionCount()).toBe(0)

    // ③ 网络恢复，迟到的更正同步到达报告确认窗口。
    phone.setOnline(true)
    const flush = phone.flush({ now: '2026-09-29 16:41:00' })
    expect(flush.processed).toBe(3)
    expect(flush.delivered).toBe(3)
    expect(flush.merged).toBe(2)

    const receipts = listCorrectionReceipts({ originalRegNo: 'INSP-0003' })
    expect(receipts).toHaveLength(1)
    const receipt = receipts[0]
    expect(receipt.receiptNo).toBe('CORR-0001')
    expect(receipt.sendCount).toBe(3)
    expect(receipt.status).toBe('待归档')
    expect(window.localStorage.getItem(OUTBOX_STORAGE_KEY)).toContain('deliveredReceiptNo')

    // 原巡检行仍是原始观察。
    const inspection = listRows('inspection').find((row) => row['登记编号'] === 'INSP-0003')!
    expect(inspection['长势评分']).toBe('一般')

    // ④ 报告确认必须先查看回执：未查看时确认被拦截。
    const blocked = confirmReport('REPO-0004', { actor: '张三', now: '2026-09-29 17:00:00' })
    expect(blocked.ok).toBe(false)
    expect(blocked.code).toBe('CORRECTION_RECEIPT_NOT_REVIEWED')
    expect(blocked.missing?.map((item) => item.receiptNo)).toEqual(['CORR-0001'])

    // ⑤ 领用者查看回执后确认 R4。
    const viewed = viewCorrectionReceipt(receipt.id, {
      reportRegNo: 'REPO-0004',
      actor: '张三',
      now: '2026-09-29 17:02:00',
    })
    expect(viewed.ok).toBe(true)
    const confirmed = confirmReport('REPO-0004', {
      actor: '张三',
      now: '2026-09-29 17:05:00',
      reviewedReceiptIds: [receipt.id],
    })
    expect(confirmed.ok).toBe(true)
    const confirmation = confirmed.confirmation!

    // ⑥ R4 的确认结果只对应一套完整来源：1 条领用巡检 + 1 张回执。
    expect(confirmation.reportRegNo).toBe('REPO-0004')
    expect(confirmation.inspectionRegNos).toEqual(['INSP-0003'])
    expect(confirmation.receiptNos).toEqual(['CORR-0001'])
    expect(confirmation.receiptIds).toEqual([receipt.id])
    expect(confirmation.complete).toBe(true)
    const bundle = getReportSourceBundle('REPO-0004')
    expect(bundle.sourceSet?.complete).toBe(true)
    expect(bundle.sourceSet?.sourceSetId).toBe(confirmation.sourceSetId)
    expect(bundle.receipts).toHaveLength(1)
    expect(bundle.inspections[0].scoreSnapshot).toBe('一般')
    expect(bundle.inspections[0].currentScore).toBe('一般')

    // 确认结果已落盘，重新打开报告仍可核对。
    const reportRow = listRows('report').find((row) => row['登记编号'] === 'REPO-0004')!
    expect(reportRow.status).toBe('已确认')
    const persisted = getReportConfirmation('REPO-0004')!
    expect(persisted.sourceSetId).toBe(confirmation.sourceSetId)
    expect(persisted.receiptNos).toEqual(['CORR-0001'])

    // ⑦ 确认后手机断网重发 2 遍：不新增回执，来源集合指纹不变。
    const latePhone = createPhoneCorrectionChannel({ now: () => '2026-09-29 18:00:00' })
    latePhone.setOnline(false)
    latePhone.sendCorrection(r4Correction)
    latePhone.sendCorrection(r4Correction)
    latePhone.setOnline(true)
    latePhone.flush({ now: '2026-09-29 18:01:00' })
    expect(listCorrectionReceipts({ originalRegNo: 'INSP-0003' })).toHaveLength(1)
    expect(getCorrectionReceipt('CORR-0001')?.sendCount).toBe(5)
    expect(getReportConfirmation('REPO-0004')!.sourceSetId).toBe(confirmation.sourceSetId)
    expect(getReportSourceBundle('REPO-0004').sourceSet?.sourceSetId).toBe(confirmation.sourceSetId)

    // ⑧ 稍后接手人查看：回执仍待归档 → 明确还有 1 条补记待办。
    expect(hasPendingCorrections()).toBe(true)
    expect(pendingCorrectionCount()).toBe(1)
    expect(listCorrectionTodos().map((item) => item.receiptNo)).toEqual(['CORR-0001'])

    // ⑨ 接手人确认归档：状态流转送达报告人并关联到 REPO-0004。
    const archived = archiveCorrectionReceipt(receipt.id, { handler: '王五', now: '2026-09-30 09:20:00' })
    expect(archived.ok).toBe(true)
    const archivedReceipt = getCorrectionReceipt('CORR-0001')!
    expect(archivedReceipt.status).toBe('已归档')
    expect(archivedReceipt.handler).toBe('王五')
    expect(archivedReceipt.archiveAt).toBe('2026-09-30 09:20:00')
    expect(archivedReceipt.deliveredAt).toBe('2026-09-30 09:20:00')
    expect(archivedReceipt.linkedReportNos).toContain('REPO-0004')
    expect(archivedReceipt.events.some((e) => e.kind === '归档' && e.actor === '王五')).toBe(true)
    expect(archivedReceipt.events.some((e) => e.kind === '送达' && e.detail?.includes('REPO-0004'))).toBe(true)
    expect(archivedReceipt.events.some((e) => e.kind === '关联')).toBe(true)

    // ⑩ 领用者重新打开总结报告，能核对这次更正已关联到报告。
    const corrections = getCorrectionsForReport('REPO-0004')
    expect(corrections).toHaveLength(1)
    expect(corrections[0].associated).toBe(true)
    expect(corrections[0].claimed).toBe(true)
    expect(isCorrectionAssociatedWithReport('CORR-0001', 'REPO-0004')).toBe(true)

    // ⑪ 归档后接手人再查待办：没有补记待办。
    expect(hasPendingCorrections()).toBe(false)
    expect(listCorrectionTodos()).toHaveLength(0)
    expect(pendingCorrectionCount()).toBe(0)
  })

  it('先归档后领用报告时，领用动作自动把回执送达并关联', () => {
    const created = submitCorrectionApplication({
      ...r4Correction,
      originalRegNo: 'INSP-0001',
      originalDate: '2026-07-15',
      correctedScore: '优',
      correctedPhoto: 'correct-insp0001.jpg',
    })
    archiveCorrectionReceipt(created.receipt!.id, { handler: '王五', now: '2026-09-28 09:00:00' })
    expect(getCorrectionReceipt(created.receipt!.id)?.linkedReportNos).toEqual([])

    const claim = claimInspectionForReport('REPO-0002', 'INSP-0001', { claimedBy: '李四', now: '2026-09-28 10:00:00' })
    expect(claim.ok).toBe(true)
    const receipt = getCorrectionReceipt(created.receipt!.id)!
    expect(receipt.linkedReportNos).toContain('REPO-0002')
    expect(receipt.events.some((e) => e.kind === '关联' && e.detail?.includes('REPO-0002'))).toBe(true)
    expect(isCorrectionAssociatedWithReport(receipt.id, 'REPO-0002')).toBe(true)
  })

  it('通用 runAction 归档委托到同一套状态流转；报告确认动作自动查看回执并落来源集合', () => {
    // 工作台通用动作入口对回执执行「确认归档」。
    const created = createEntry('correction_receipt', {
      回执编号: '',
      原巡检登记编号: 'INSP-0002',
      原现场日期: '2026-08-01',
      更正评分: '优',
      更正照片: 'fixed-insp0002.jpg',
      更正原因: '手机迟到的照片更正',
      发起人员: '张三',
    })
    expect(created.ok).toBe(true)
    const receipt = listCorrectionReceipts({ originalRegNo: 'INSP-0002' })[0]
    const actionResult = runAction('correction_receipt', receipt.id, '确认归档')
    expect(actionResult.ok).toBe(true)
    expect(getCorrectionReceipt(receipt.id)?.status).toBe('已归档')

    // 报告 REPO-0004 领用 INSP-0003 并有一张待归档回执时，通用「生成报告」确认仍闭环。
    claimInspectionForReport('REPO-0004', 'INSP-0003', { claimedBy: '张三' })
    submitCorrectionApplication(r4Correction)
    const reportId = Number(listRows('report').find((row) => row['登记编号'] === 'REPO-0004')!.id)
    const confirmed = runAction('report', reportId, '生成报告')
    expect(confirmed.ok).toBe(true)
    const confirmation = getReportConfirmation('REPO-0004')
    expect(confirmation?.receiptNos).toEqual(['CORR-0002']) // 上一张是 CORR-0001(INSP-0002)
    expect(confirmation?.inspectionRegNos).toEqual(['INSP-0003'])
    const mobileReceipt = listCorrectionReceipts({ originalRegNo: 'INSP-0003' })[0]
    expect(mobileReceipt.reportViewedAt).toBeTruthy()
    expect(listRows('report').find((row) => row['登记编号'] === 'REPO-0004')!.status).toBe('已确认')
  })
})
