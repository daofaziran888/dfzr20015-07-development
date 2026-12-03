<template>
  <div v-if="report" class="modal-backdrop" data-testid="report-review-modal" @click.self="emit('close')">
    <div class="modal report-review" role="dialog" aria-modal="true" :aria-label="`报告 ${reportRegNo} 更正回执核对`">
      <header class="modal-head">
        <div>
          <h3>总结报告核对 · {{ reportRegNo }}</h3>
          <p class="modal-sub">{{ report['报告周期'] }} · 负责人 {{ report['负责人'] }} · 当前状态「{{ report.status }}」</p>
        </div>
        <button class="btn ghost" type="button" data-testid="report-review-close" @click="emit('close')">关闭</button>
      </header>

      <p v-if="errorMessage" class="error-text" data-testid="report-review-error">{{ errorMessage }}</p>

      <!-- 已有的确认结果：重新打开报告时核对更正是否关联 -->
      <section v-if="bundle?.confirmation" class="confirm-result" data-testid="report-confirmation-result">
        <h4>报告确认结果（{{ bundle.confirmation.confirmedAt }} · {{ bundle.confirmation.confirmedBy }}）</h4>
        <p>
          来源集合 <strong class="mono">{{ bundle.confirmation.sourceSetId }}</strong>
          ｜ 领用巡检 {{ bundle.confirmation.inspectionRegNos.length }} 条
          ｜ 更正回执 {{ bundle.confirmation.receiptNos.length }} 张：
          <span class="mono">{{ bundle.confirmation.receiptNos.join('、') || '无' }}</span>
        </p>
        <p class="muted">该确认结果只对应这一套完整来源；手机后续重发不会产生第二张回执或第二套来源。</p>
      </section>

      <section class="review-block">
        <h4>① 报告领用的巡检来源（旧评分可追溯原始观察）</h4>
        <div v-if="bundle?.inspections.length" class="source-list">
          <article v-for="item in bundle.inspections" :key="item.regNo" class="source-card" data-testid="report-source-card">
            <div class="source-title">
              <strong>{{ item.regNo }}</strong>
              <span class="muted">现场日期 {{ item.date }}</span>
            </div>
            <dl class="source-dl">
              <dt>领用时旧评分快照</dt><dd><strong>{{ item.scoreSnapshot || '—' }}</strong>（当前巡检评分：{{ item.currentScore || '—' }}）</dd>
              <dt>旧照片快照</dt><dd>{{ item.photoSnapshot || '—' }}</dd>
              <dt>领用人</dt><dd>{{ item.claimedBy }}</dd>
            </dl>
          </article>
        </div>
        <p v-else class="empty-line">本报告尚未领用任何田间巡检，可在下方领用后再核对更正。</p>

        <div class="claim-bar">
          <select v-model="claimRegNo" data-testid="claim-inspection-select" aria-label="选择要领用的已确认巡检">
            <option value="">选择已确认巡检进行领用…</option>
            <option v-for="insp in claimableInspections" :key="String(insp.id)" :value="String(insp['登记编号'])">
              {{ insp['登记编号'] }} · {{ insp['巡检日期'] }} · 评分 {{ insp['长势评分'] }} · {{ insp['负责人'] }}
            </option>
          </select>
          <button class="btn" type="button" data-testid="claim-inspection" :disabled="claiming || !claimRegNo" @click="doClaim">
            {{ claiming ? '领用中…' : '领用该巡检' }}
          </button>
        </div>
      </section>

      <section class="review-block">
        <h4>② 巡检更正回执（报告确认需逐张查看）</h4>
        <div v-if="bundle?.receipts.length" class="receipt-review-list">
          <article
            v-for="receipt in bundle.receipts"
            :key="receipt.id"
            class="receipt-review-card"
            :data-testid="`report-receipt-${receipt.id}`"
            :data-status="receipt.status"
          >
            <div class="receipt-review-head">
              <strong>{{ receipt.receiptNo }}</strong>
              <span class="badge" :data-status="receipt.status">{{ receipt.status }}</span>
              <span class="muted">原巡检 {{ receipt.originalRegNo }} · {{ receipt.originalDate }}（编号与日期已核对）</span>
            </div>
            <p class="score-change">
              评分：<span class="old-score">{{ receipt.originalScore || '—' }}</span>
              → <span class="new-score">{{ receipt.correctedScore || '—' }}</span>
              ｜照片：{{ receipt.originalPhoto || '—' }} → {{ receipt.correctedPhoto || '—' }}
              ｜手机累计发送 {{ receipt.sendCount }} 次
            </p>
            <p class="muted reason-line">{{ receipt.reason }}</p>
            <div class="receipt-review-actions">
              <button class="link" type="button" :data-testid="`view-receipt-${receipt.id}`" @click="openDetail(receipt)">查看回执详情</button>
              <button
                class="link"
                type="button"
                :data-testid="`ack-receipt-${receipt.id}`"
                :disabled="Boolean(receipt.reportViewedAt)"
                @click="acknowledge(receipt.id)"
              >
                {{ receipt.reportViewedAt ? `已查看（${receipt.reportViewedAt}）` : '我已查看该回执' }}
              </button>
              <span v-if="isAssociated(receipt)" class="assoc-tag" data-testid="receipt-associated">✓ 已关联到本报告</span>
              <span v-else-if="receipt.status === '待归档'" class="assoc-tag pending">待接手人归档后自动关联</span>
            </div>
          </article>
        </div>
        <p v-else class="empty-line">本报告领用的巡检暂无更正回执。</p>
      </section>

      <footer class="modal-foot">
        <label class="actor-field">
          <span>确认人</span>
          <input v-model="actor" data-testid="report-confirm-actor" placeholder="报告领用者" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="emit('close')">取消</button>
          <button
            class="btn primary"
            type="button"
            data-testid="confirm-report"
            :disabled="confirming || !allReviewed"
            @click="doConfirm"
          >
            {{ confirming ? '确认中…' : confirmButtonText }}
          </button>
        </div>
      </footer>
      <p v-if="confirmMessage" class="confirm-message" data-testid="confirm-report-message">{{ confirmMessage }}</p>
    </div>

    <CorrectionDetailModal :receipt="detailReceipt" @close="detailReceipt = null" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'

import CorrectionDetailModal from '@/components/CorrectionDetailModal.vue'
import { listEntries } from '@/api/local-service'
import type { EntryRow } from '@/data/types'
import {
  claimInspectionForReport,
  confirmReport,
  getReportSourceBundle,
  viewCorrectionReceipt,
  type CorrectionReceipt,
  type ReportSourceBundle,
} from '@/api/correction-service'

const props = defineProps<{ report: EntryRow | null }>()
const emit = defineEmits<{ close: []; changed: [] }>()

const reportRegNo = computed(() => String(props.report?.['登记编号'] ?? ''))
const bundle = ref<ReportSourceBundle | null>(null)
const claimableInspections = ref<EntryRow[]>([])
const claimRegNo = ref('')
const claiming = ref(false)
const confirming = ref(false)
const errorMessage = ref('')
const confirmMessage = ref('')
const actor = ref('')
const detailReceipt = ref<CorrectionReceipt | null>(null)

const allReviewed = computed(() => {
  const receipts = bundle.value?.receipts ?? []
  return receipts.every((receipt) => Boolean(receipt.reportViewedAt))
})

const confirmButtonText = computed(() => {
  const count = bundle.value?.receipts.length ?? 0
  if (count === 0) return '确认报告（无更正回执）'
  return allReviewed.value ? '确认报告并绑定来源集合' : `请先逐张查看 ${count} 张更正回执`
})

function isAssociated(receipt: CorrectionReceipt): boolean {
  return receipt.linkedReportNos.includes(reportRegNo.value)
}

async function reload() {
  errorMessage.value = ''
  if (!reportRegNo.value) return
  bundle.value = getReportSourceBundle(reportRegNo.value)
  actor.value = String(props.report?.['负责人'] ?? '张三')
  const payload = await listEntries('inspection')
  const linked = new Set((bundle.value?.links ?? []).map((link) => link.inspectionRegNo))
  claimableInspections.value = payload.items.filter(
    (row) => row.status === '已确认' && !linked.has(String(row['登记编号'] ?? '')),
  )
}

async function doClaim() {
  if (!claimRegNo.value) return
  claiming.value = true
  errorMessage.value = ''
  try {
    const result = claimInspectionForReport(reportRegNo.value, claimRegNo.value, {
      claimedBy: actor.value || undefined,
    })
    if (!result.ok) throw new Error(result.message)
    claimRegNo.value = ''
    emit('changed')
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '领用失败'
  } finally {
    claiming.value = false
  }
}

function openDetail(receipt: CorrectionReceipt) {
  detailReceipt.value = receipt
}

function acknowledge(id: number) {
  const result = viewCorrectionReceipt(id, { reportRegNo: reportRegNo.value, actor: actor.value || undefined })
  if (!result.ok) {
    errorMessage.value = result.message
    return
  }
  emit('changed')
  void reload()
}

function doConfirm() {
  errorMessage.value = ''
  confirmMessage.value = ''
  confirming.value = true
  try {
    const reviewedIds = (bundle.value?.receipts ?? []).map((receipt) => receipt.id)
    const result = confirmReport(reportRegNo.value, {
      actor: actor.value || undefined,
      reviewedReceiptIds: reviewedIds,
    })
    if (!result.ok) {
      errorMessage.value = result.message
      return
    }
    confirmMessage.value = result.message
    emit('changed')
    void reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '报告确认失败'
  } finally {
    confirming.value = false
  }
}

watch(reportRegNo, () => {
  confirmMessage.value = ''
  errorMessage.value = ''
  detailReceipt.value = null
  claimRegNo.value = ''
  void reload()
})
onMounted(reload)
</script>
