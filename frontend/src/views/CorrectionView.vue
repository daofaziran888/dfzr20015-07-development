<template>
  <section class="page correction-page" data-module="correction_receipt">
    <header class="page-head">
      <div>
        <h2>巡检更正回执</h2>
        <p class="page-desc">
          现场人员对已确认巡检补记照片与评分更正：先核对原巡检登记编号和该次现场日期；同一编号手机发送多遍只生成一张回执；
          接手人确认归档后，状态流转给正在编写总结报告的人。
        </p>
      </div>
      <div class="page-actions">
        <RouterLink class="btn" to="/report" data-testid="goto-report">前往总结报告</RouterLink>
        <button class="btn" type="button" data-testid="load-r4-demo" @click="loadR4Demo">载入 R4 重叠窗口演示</button>
        <button class="btn primary" type="button" data-testid="open-correction-create" @click="openCreate">发起更正申请</button>
      </div>
    </header>

    <div class="stat-row">
      <article class="stat-card"><span class="stat-label">回执总数</span><strong class="stat-value">{{ receipts.length }}</strong></article>
      <article class="stat-card todo"><span class="stat-label">待归档补记（接手人待办）</span><strong class="stat-value" data-testid="pending-count">{{ pendingCount }}</strong></article>
      <article class="stat-card"><span class="stat-label">已归档</span><strong class="stat-value">{{ archivedCount }}</strong></article>
      <article class="stat-card"><span class="stat-label">已送达/关联报告</span><strong class="stat-value">{{ linkedCount }}</strong></article>
      <article class="stat-card"><span class="stat-label">手机离线队列</span><strong class="stat-value" data-testid="outbox-count">{{ outboxPending }}</strong></article>
    </div>

    <div v-if="todos.length" class="todo-banner" data-testid="todo-banner">
      <strong>接手人待办：还有 {{ todos.length }} 张补记待确认归档</strong>
      <ul>
        <li v-for="item in todos" :key="item.id">
          <span class="mono">{{ item.receiptNo }}</span>
          原巡检 {{ item.originalRegNo }}（{{ item.originalDate }}）
          评分 {{ item.originalScore }} → {{ item.correctedScore }}
          ｜发起人 {{ item.applicant }} ｜手机发送 {{ item.sendCount }} 次
          <button class="link" type="button" :data-testid="`todo-archive-${item.id}`" @click="openArchive(item, 'archive')">确认归档</button>
        </li>
      </ul>
    </div>

    <div class="sync-bar">
      <span>手机端补报队列（与 /desk 手机页共用）：未同步 {{ outboxPending }} 条</span>
      <button class="btn secondary" type="button" data-testid="flush-outbox" :disabled="flushing" @click="syncOutbox">
        {{ flushing ? '同步中…' : '同步手机补记队列' }}
      </button>
      <span v-if="flushSummary" class="muted" data-testid="flush-summary">{{ flushSummary }}</span>
    </div>

    <p class="status-legend">
      <span class="legend-item">待归档：{{ statusCount['待归档'] ?? 0 }}</span>
      <span class="legend-item">已归档：{{ statusCount['已归档'] ?? 0 }}</span>
      <span class="legend-item">已驳回：{{ statusCount['已驳回'] ?? 0 }}</span>
      <span v-if="message" class="legend-item message-item" :class="{ error: messageError }" data-testid="page-message">{{ message }}</span>
    </p>

    <div class="table-scroll">
      <table class="data-table correction-table">
        <thead>
          <tr>
            <th>回执编号</th>
            <th>原巡检（登记编号 + 现场日期）</th>
            <th>评分更正（旧→新）</th>
            <th>照片更正</th>
            <th>人员 / 时间</th>
            <th>状态</th>
            <th>关联报告</th>
            <th>发送次数</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in receipts" :key="row.id" :data-testid="`receipt-row-${row.id}`" :data-status="row.status">
            <td><strong class="mono">{{ row.receiptNo }}</strong></td>
            <td>
              <div class="mono">{{ row.originalRegNo }}</div>
              <div class="muted">{{ row.originalDate }}</div>
              <div class="muted">旧照片：{{ row.originalPhoto || '—' }}</div>
            </td>
            <td>
              <span class="old-score">{{ row.originalScore || '—' }}</span>
              → <span class="new-score">{{ row.correctedScore || '—' }}</span>
            </td>
            <td>
              <div>{{ row.correctedPhoto || '—' }}</div>
              <div v-if="row.correctedRow" class="muted">正确行：{{ row.correctedRow }}</div>
            </td>
            <td>
              <div>发起：{{ row.applicant || '—' }} · {{ row.applyAt }}</div>
              <div>接手：{{ row.handler || '待归档' }}<span v-if="row.archiveAt"> · {{ row.archiveAt }}</span></div>
            </td>
            <td><span class="badge" :data-status="row.status">{{ row.status }}</span></td>
            <td>
              <RouterLink v-for="no in row.linkedReportNos" :key="no" class="link report-link" to="/report">
                {{ no }}
              </RouterLink>
              <span v-if="!row.linkedReportNos.length" class="muted">—</span>
            </td>
            <td>{{ row.sendCount }}</td>
            <td class="row-actions">
              <button class="link" type="button" :data-testid="`receipt-detail-${row.id}`" @click="detailReceipt = row">查看详情</button>
              <template v-if="row.status === '待归档'">
                <button class="link primary-link" type="button" :data-testid="`archive-${row.id}`" @click="openArchive(row, 'archive')">确认归档</button>
                <button class="link danger-link" type="button" :data-testid="`reject-${row.id}`" @click="openArchive(row, 'reject')">驳回</button>
              </template>
            </td>
          </tr>
          <tr v-if="!receipts.length">
            <td colspan="9" class="empty-state">
              暂无巡检更正回执。现场人员可在手机 /desk 页面补报，或点击「发起更正申请」核对原巡检后新建。
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- 发起更正申请 -->
    <div v-if="showCreate" class="modal-backdrop" data-testid="correction-create-modal" @click.self="showCreate = false">
      <form class="modal correction-form" @submit.prevent="submitCreate">
        <h3>发起巡检更正申请</h3>
        <p class="modal-sub">补记必须核对原巡检的登记编号与该次现场日期；同一编号的重复发送会合并到同一张回执。</p>

        <label class="create-field">
          <span>选择已确认原巡检（自动核对编号与日期）</span>
          <select v-model="selectedInspectionNo" data-testid="create-inspection-select" @change="onSelectInspection">
            <option value="">手工填写登记编号与现场日期</option>
            <option v-for="insp in confirmedInspections" :key="String(insp.id)" :value="String(insp['登记编号'])">
              {{ insp['登记编号'] }} · {{ insp['巡检日期'] }} · {{ insp['作物阶段'] }} · 评分 {{ insp['长势评分'] }} · {{ insp['负责人'] }}
            </option>
          </select>
        </label>

        <div class="form-grid">
          <label class="create-field">
            <span>原巡检登记编号 *</span>
            <input v-model="form.originalRegNo" data-testid="create-original-reg-no" placeholder="例如 INSP-0003" />
          </label>
          <label class="create-field">
            <span>该次现场日期 *</span>
            <input v-model="form.originalDate" type="date" data-testid="create-original-date" />
          </label>
        </div>

        <div class="verify-row">
          <button class="btn secondary" type="button" data-testid="verify-reference" @click="runVerify">核对登记编号 + 现场日期</button>
          <span v-if="verifyResult" class="verify-result" :class="verifyResult.ok ? 'ok' : 'fail'" data-testid="verify-result">
            {{ verifyResult.ok ? `核对通过：与原巡检一致（旧评分 ${verifyResult.inspection?.['长势评分']}，旧照片 ${verifyResult.inspection?.['现场照片']}）` : verifyResult.errors.join('；') }}
          </span>
        </div>

        <div v-if="verifiedInspection" class="snapshot-box" data-testid="original-snapshot">
          原观察快照：评分 <strong>{{ verifiedInspection['长势评分'] }}</strong>
          ｜照片 {{ verifiedInspection['现场照片'] || '无' }}
          ｜负责人 {{ verifiedInspection['负责人'] }}
          <em>（申请后冻结，原巡检记录不被覆盖）</em>
        </div>

        <div class="form-grid">
          <label class="create-field">
            <span>更正评分 *</span>
            <select v-model="form.correctedScore" data-testid="create-corrected-score">
              <option value="">请选择</option>
              <option v-for="score in scoreOptions" :key="score" :value="score">{{ score }}</option>
            </select>
          </label>
          <label class="create-field">
            <span>更正照片文件名 *</span>
            <input v-model="form.correctedPhoto" data-testid="create-corrected-photo" placeholder="例如 inspect-plota02-row3-20260820.jpg" />
          </label>
        </div>
        <label class="create-field">
          <span>选择照片文件（自动取文件名）</span>
          <input type="file" accept="image/*" data-testid="create-photo-file" @change="onPhotoFile" />
        </label>
        <label class="create-field">
          <span>更正后的正确行 / 位置</span>
          <input v-model="form.correctedRow" data-testid="create-corrected-row" placeholder="例如 A02地块第3行" />
        </label>
        <label class="create-field">
          <span>更正原因 *（照片绑错行等）</span>
          <textarea v-model="form.reason" rows="3" data-testid="create-reason" placeholder="说明照片原绑定错误行、重新绑定与评分复核情况"></textarea>
        </label>
        <label class="create-field">
          <span>现场发起人员 *</span>
          <input v-model="form.applicant" data-testid="create-applicant" placeholder="例如 李四" />
        </label>

        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" type="submit" data-testid="submit-correction" :disabled="submitting">
            {{ submitting ? '提交中…' : '提交更正申请' }}
          </button>
        </div>
      </form>
    </div>

    <!-- 接手人归档 / 驳回 -->
    <div v-if="archiveTarget" class="modal-backdrop" data-testid="archive-modal" @click.self="archiveTarget = null">
      <form class="modal archive-form" @submit.prevent="submitArchive">
        <h3>{{ archiveMode === 'archive' ? '接手人确认归档' : '驳回更正申请' }} · {{ archiveTarget.receiptNo }}</h3>
        <p class="modal-sub">
          原巡检 {{ archiveTarget.originalRegNo }}（{{ archiveTarget.originalDate }}）：
          评分 {{ archiveTarget.originalScore }} → {{ archiveTarget.correctedScore }}；
          照片 {{ archiveTarget.originalPhoto }} → {{ archiveTarget.correctedPhoto }}。
        </p>
        <label class="create-field">
          <span>接手人 *</span>
          <input v-model="archiveHandler" data-testid="archive-handler" placeholder="例如 王五" required />
        </label>
        <label v-if="archiveMode === 'reject'" class="create-field">
          <span>驳回原因</span>
          <textarea v-model="archiveNote" rows="2" data-testid="archive-note"></textarea>
        </label>
        <p v-if="archiveError" class="error-text" data-testid="archive-error">{{ archiveError }}</p>
        <div class="page-actions">
          <button class="btn" type="button" @click="archiveTarget = null">取消</button>
          <button class="btn primary" type="submit" data-testid="submit-archive">
            {{ archiveMode === 'archive' ? '确认归档并流转报告' : '确认驳回' }}
          </button>
        </div>
      </form>
    </div>

    <CorrectionDetailModal :receipt="detailReceipt" @close="detailReceipt = null" />
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'

import CorrectionDetailModal from '@/components/CorrectionDetailModal.vue'
import { listEntries } from '@/api/local-service'
import type { EntryRow } from '@/data/types'
import {
  archiveCorrectionReceipt,
  createPhoneCorrectionChannel,
  inspectCorrectionReference,
  listCorrectionReceipts,
  rejectCorrectionReceipt,
  submitCorrectionApplication,
  claimInspectionForReport,
  OUTBOX_STORAGE_KEY,
  type CorrectionReceipt,
  type CorrectionApplicationInput,
} from '@/api/correction-service'
import { VALID_SCORES } from '@/domain/correction_receipt'

const scoreOptions = [...VALID_SCORES]

const receipts = ref<CorrectionReceipt[]>([])
const confirmedInspections = ref<EntryRow[]>([])
const outboxPending = ref(0)
const flushing = ref(false)
const flushSummary = ref('')
const message = ref('')
const messageError = ref(false)

const showCreate = ref(false)
const submitting = ref(false)
const selectedInspectionNo = ref('')
const verifyResult = ref<{ ok: boolean; errors: string[]; inspection?: EntryRow } | null>(null)
const verifiedInspection = ref<EntryRow | null>(null)
const form = reactive<CorrectionApplicationInput>({
  originalRegNo: '',
  originalDate: '',
  correctedScore: '',
  correctedPhoto: '',
  correctedRow: '',
  reason: '',
  applicant: '',
})

const detailReceipt = ref<CorrectionReceipt | null>(null)
const archiveTarget = ref<CorrectionReceipt | null>(null)
const archiveMode = ref<'archive' | 'reject'>('archive')
const archiveHandler = ref('王五')
const archiveNote = ref('')
const archiveError = ref('')

const channel = createPhoneCorrectionChannel()

const todos = computed(() => receipts.value.filter((item) => item.status === '待归档'))
const pendingCount = computed(() => todos.value.length)
const archivedCount = computed(() => receipts.value.filter((item) => item.status === '已归档').length)
const linkedCount = computed(() => receipts.value.filter((item) => item.linkedReportNos.length > 0).length)
const statusCount = computed(() => {
  const counts: Record<string, number> = {}
  for (const item of receipts.value) counts[item.status] = (counts[item.status] ?? 0) + 1
  return counts
})

function notify(text: string, error = false) {
  message.value = text
  messageError.value = error
}

async function reload() {
  receipts.value = listCorrectionReceipts()
  outboxPending.value = channel.pendingMessages().length
  try {
    const payload = await listEntries('inspection')
    confirmedInspections.value = payload.items.filter((row) => row.status === '已确认')
  } catch {
    confirmedInspections.value = []
  }
}

function openCreate() {
  Object.assign(form, {
    originalRegNo: '',
    originalDate: '',
    correctedScore: '',
    correctedPhoto: '',
    correctedRow: '',
    reason: '',
    applicant: '李四',
  })
  selectedInspectionNo.value = ''
  verifyResult.value = null
  verifiedInspection.value = null
  notify('')
  showCreate.value = true
}

function onSelectInspection() {
  const insp = confirmedInspections.value.find((row) => String(row['登记编号']) === selectedInspectionNo.value)
  if (!insp) {
    verifiedInspection.value = null
    return
  }
  form.originalRegNo = String(insp['登记编号'] ?? '')
  form.originalDate = String(insp['巡检日期'] ?? '')
  form.correctedScore = String(insp['长势评分'] ?? '')
  form.correctedPhoto = ''
  form.correctedRow = ''
  form.reason = ''
  form.applicant = String(insp['负责人'] ?? '李四')
  runVerify()
}

function runVerify() {
  verifyResult.value = inspectCorrectionReference(form.originalRegNo, form.originalDate)
  verifiedInspection.value = verifyResult.value.ok ? verifyResult.value.inspection ?? null : null
}

function onPhotoFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) form.correctedPhoto = file.name
}

function submitCreate() {
  submitting.value = true
  try {
    // 提交前再做一次权威核对，避免表单状态被手工改动后绕过。
    const check = inspectCorrectionReference(form.originalRegNo, form.originalDate)
    if (!check.ok) {
      notify(check.errors[0] ?? '原巡检核对未通过', true)
      verifyResult.value = check
      return
    }
    const result = submitCorrectionApplication({ ...form })
    if (!result.ok) {
      notify(result.message, true)
      return
    }
    showCreate.value = false
    notify(result.message)
    void reload()
  } finally {
    submitting.value = false
  }
}

function openArchive(receipt: CorrectionReceipt, mode: 'archive' | 'reject') {
  archiveTarget.value = receipt
  archiveMode.value = mode
  archiveHandler.value = receipt.handler || '王五'
  archiveNote.value = ''
  archiveError.value = ''
}

function submitArchive() {
  if (!archiveTarget.value) return
  archiveError.value = ''
  const handler = archiveHandler.value.trim()
  if (!handler) {
    archiveError.value = '请填写接手人姓名'
    return
  }
  const result =
    archiveMode.value === 'archive'
      ? archiveCorrectionReceipt(archiveTarget.value.id, { handler })
      : rejectCorrectionReceipt(archiveTarget.value.id, { handler, reason: archiveNote.value })
  if (!result.ok) {
    archiveError.value = result.message
    return
  }
  archiveTarget.value = null
  notify(result.message)
  void reload()
}

function syncOutbox() {
  flushing.value = true
  try {
    const result = channel.flush()
    flushSummary.value = `同步 ${result.processed} 条，投递 ${result.delivered} 张回执（其中幂等合并 ${result.merged} 条），失败 ${result.failures.length} 条`
    if (result.failures.length) notify(result.failures[0].message, true)
    void reload()
  } finally {
    flushing.value = false
  }
}

/** 一键载入任务叙述中的 R4 重叠窗口：REPO-0004 领用 INSP-0003，手机迟到评分/照片更正。 */
function loadR4Demo() {
  const claim = claimInspectionForReport('REPO-0004', 'INSP-0003', { claimedBy: '张三' })
  const correction = submitCorrectionApplication({
    originalRegNo: 'INSP-0003',
    originalDate: '2026-08-20',
    correctedScore: '良',
    correctedPhoto: 'inspect-plota02-correct-row-20260820.jpg',
    correctedRow: 'A02地块第3行',
    reason: '巡完稻田核对发现照片绑在错误行：原照片误绑相邻行，已按实际巡田行重新绑定正确照片，并复核评分由「一般」更正为「良」。',
    applicant: '李四',
    remark: 'R4 报告确认与现场补记窗口重叠的迟到更正',
  })
  notify(`${claim.message}；${correction.message}`)
  void reload()
}

function onStorage(event: StorageEvent) {
  if (event.key === OUTBOX_STORAGE_KEY || event.key === 'field-patrol:entries') {
    void reload()
  }
}

onMounted(() => {
  // 工作站打开页面时自动把手机离线队列同步进回执集合。
  const result = channel.flush()
  if (result.processed) flushSummary.value = `启动时自动同步手机队列 ${result.processed} 条，合并/投递 ${result.delivered} 张回执`
  void reload()
  window.addEventListener('storage', onStorage)
})

onUnmounted(() => {
  window.removeEventListener('storage', onStorage)
})
</script>

<style scoped>
.correction-page .todo-banner {
  background: #fff7ed;
  border: 1px solid #f0c08a;
  border-radius: 10px;
  padding: 12px 16px;
  margin: 12px 0;
  font-size: 13px;
}
.todo-banner ul { margin: 8px 0 0; padding-left: 18px; display: grid; gap: 4px; }
.sync-bar { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; background: #fff; border: 1px solid var(--border); border-radius: 10px; padding: 10px 14px; margin: 12px 0; font-size: 13px; }
.badge { display: inline-block; border-radius: 999px; padding: 2px 10px; font-size: 12px; font-weight: 700; white-space: nowrap; }
.badge[data-status='待归档'] { background: #fef3c7; color: #92400e; }
.badge[data-status='已归档'] { background: #dcfce7; color: #166534; }
.badge[data-status='已驳回'] { background: #fee2e2; color: #991b1b; }
.mono { font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 12px; }
.muted { color: var(--muted); font-size: 12px; }
.old-score { color: #b42318; text-decoration: line-through; }
.new-score { color: #166534; font-weight: 700; }
.primary-link { color: #166534; font-weight: 700; }
.danger-link { color: #b42318; }
.report-link { margin-right: 6px; }
.message-item { background: #e6ede7; color: #163e32; }
.message-item.error { background: #fee2e2; color: #991b1b; }
.form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 12px; }
.verify-row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin: 4px 0 10px; }
.verify-result { font-size: 12px; }
.verify-result.ok { color: #166534; }
.verify-result.fail { color: #b42318; }
.snapshot-box { background: #f0f7f2; border: 1px solid #bcd6c6; border-radius: 8px; padding: 10px 12px; font-size: 13px; margin-bottom: 10px; }
.snapshot-box em { color: var(--muted); font-style: normal; font-size: 12px; }
.correction-form textarea, .archive-form textarea { width: 100%; border: 1px solid #9eafa4; border-radius: 6px; padding: 8px; font: inherit; }
@media (max-width: 720px) { .form-grid { grid-template-columns: 1fr; } }
</style>
