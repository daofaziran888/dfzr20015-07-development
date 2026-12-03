/**
 * 巡检更正回执界面冒烟测试：挂载真实 Vue 组件，验证关键入口与 R4 演示接线。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import CorrectionView from '@/views/CorrectionView.vue'
import ReportReviewModal from '@/components/ReportReviewModal.vue'
import { clearCorrectionData } from '@/api/correction-service'
import { resetRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'

const routerStub = {
  global: {
    stubs: { RouterLink: { template: '<a class="router-link-stub"><slot /></a>' } },
  },
}

beforeEach(() => {
  clearCorrectionData()
  resetRows('inspection')
  resetRows('report')
  window.localStorage.removeItem('field-patrol:correction-outbox')
})

describe('CorrectionView 手机/工作站回执页', () => {
  it('渲染空态、发起入口，并通过 R4 演示生成唯一回执与待办计数', async () => {
    const wrapper = mount(CorrectionView, routerStub)
    await flushPromises()

    expect(wrapper.text()).toContain('巡检更正回执')
    expect(wrapper.find('[data-testid="open-correction-create"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="pending-count"]').text()).toBe('0')

    await wrapper.find('[data-testid="load-r4-demo"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="receipt-row-1"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('CORR-0001')
    expect(wrapper.text()).toContain('INSP-0003')
    expect(wrapper.find('[data-testid="pending-count"]').text()).toBe('1')
    expect(wrapper.find('[data-testid="todo-banner"]').exists()).toBe(true)
    // 同一演示按钮再点一次仍是同一张回执（幂等）。
    await wrapper.find('[data-testid="load-r4-demo"]').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[data-testid^="receipt-row-"]')).toHaveLength(1)

    // 打开新建弹窗，原巡检下拉包含已确认巡检。
    await wrapper.find('[data-testid="open-correction-create"]').trigger('click')
    await flushPromises()
    const select = wrapper.find('[data-testid="create-inspection-select"]')
    expect(select.exists()).toBe(true)
    const options = select.findAll('option')
    expect(options.some((option) => option.text().includes('INSP-0003'))).toBe(true)

    wrapper.unmount()
  })

  it('在弹窗中选择原巡检会自动核对编号与现场日期并显示旧快照', async () => {
    const wrapper = mount(CorrectionView, routerStub)
    await flushPromises()
    await wrapper.find('[data-testid="open-correction-create"]').trigger('click')
    await flushPromises()

    await wrapper.find('[data-testid="create-inspection-select"]').setValue('INSP-0003')
    await flushPromises()

    expect((wrapper.find('[data-testid="create-original-reg-no"]').element as HTMLInputElement).value).toBe('INSP-0003')
    expect((wrapper.find('[data-testid="create-original-date"]').element as HTMLInputElement).value).toBe('2026-08-20')
    expect(wrapper.find('[data-testid="verify-result"]').text()).toContain('核对通过')
    expect(wrapper.find('[data-testid="original-snapshot"]').text()).toContain('一般')

    wrapper.unmount()
  })
})

describe('ReportReviewModal 报告核对弹窗', () => {
  it('展示领用来源与回执，未查看时确认按钮禁用，查看后可确认并显示来源集合', async () => {
    const reportRow = {
      id: 4,
      status: '草稿',
      pending: true,
      abnormal: false,
      报告周期: '2026年水稻季总结',
      覆盖地块: 'A01、A02',
      问题汇总: 'A02受稻飞虱影响',
      建议措施: '全生育期回顾',
      登记编号: 'REPO-0004',
      负责人: '张三',
      生效版本: 'v1.0',
      备注说明: '',
    } as EntryRow

    // 通过服务先建立领用与回执（模拟 R4 到达时刻）。
    const { claimInspectionForReport, submitCorrectionApplication } = await import('@/api/correction-service')
    claimInspectionForReport('REPO-0004', 'INSP-0003', { claimedBy: '张三' })
    submitCorrectionApplication({
      originalRegNo: 'INSP-0003',
      originalDate: '2026-08-20',
      correctedScore: '良',
      correctedPhoto: 'correct.jpg',
      reason: '照片绑错行',
      applicant: '李四',
    })

    const wrapper = mount(ReportReviewModal, { props: { report: reportRow } })
    await flushPromises()

    expect(wrapper.find('[data-testid="report-source-card"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="report-receipt-1"]').exists()).toBe(true)
    // 回执未查看：确认按钮禁用。
    const confirmBtn = wrapper.find('[data-testid="confirm-report"]')
    expect((confirmBtn.element as HTMLButtonElement).disabled).toBe(true)

    await wrapper.find('[data-testid="ack-receipt-1"]').trigger('click')
    await flushPromises()
    expect((wrapper.find('[data-testid="confirm-report"]').element as HTMLButtonElement).disabled).toBe(false)

    await wrapper.find('[data-testid="confirm-report"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="report-confirmation-result"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="report-confirmation-result"]').text()).toContain('SET-')
    expect(wrapper.find('[data-testid="confirm-report-message"]').text()).toContain('已确认')

    wrapper.unmount()
  })
})
