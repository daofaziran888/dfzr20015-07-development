<template>
  <div v-if="receipt" class="modal-backdrop" data-testid="correction-detail-modal" @click.self="emit('close')">
    <div class="modal correction-detail" role="dialog" aria-modal="true" :aria-label="`回执 ${receipt.receiptNo} 详情`">
      <header class="modal-head">
        <div>
          <h3>巡检更正回执 {{ receipt.receiptNo }}</h3>
          <p class="modal-sub">
            <span class="badge" :data-status="receipt.status">{{ receipt.status }}</span>
            <span>原巡检 {{ receipt.originalRegNo }} · 现场日期 {{ receipt.originalDate }}</span>
          </p>
        </div>
        <button class="btn ghost" type="button" data-testid="correction-detail-close" @click="emit('close')">关闭</button>
      </header>

      <section class="trace-grid">
        <article class="trace-card old">
          <h4>原始观察（冻结快照，可追溯）</h4>
          <dl>
            <dt>原评分</dt><dd><strong>{{ receipt.originalScore || '—' }}</strong></dd>
            <dt>原照片</dt><dd>{{ receipt.originalPhoto || '—' }}</dd>
            <dt>原负责人</dt><dd>{{ receipt.originalOwner || '—' }}</dd>
          </dl>
        </article>
        <article class="trace-card new">
          <h4>更正内容（手机补记）</h4>
          <dl>
            <dt>更正评分</dt><dd><strong>{{ receipt.correctedScore || '—' }}</strong></dd>
            <dt>更正照片</dt><dd>{{ receipt.correctedPhoto || '—' }}</dd>
            <dt>更正行</dt><dd>{{ receipt.correctedRow || '未指定' }}</dd>
          </dl>
        </article>
      </section>

      <div class="detail-block">
        <h4>更正原因</h4>
        <p>{{ receipt.reason || '—' }}</p>
      </div>

      <div class="detail-grid">
        <div><span>现场发起人员</span><strong>{{ receipt.applicant || '—' }}</strong></div>
        <div><span>发起时间</span><strong>{{ receipt.applyAt || '—' }}</strong></div>
        <div><span>接手人</span><strong>{{ receipt.handler || '待归档' }}</strong></div>
        <div><span>归档时间</span><strong>{{ receipt.archiveAt || '—' }}</strong></div>
        <div><span>累计发送次数</span><strong>{{ receipt.sendCount }} 次（同一编号仅一张回执）</strong></div>
        <div><span>来源指纹</span><strong class="mono">{{ receipt.sourceFingerprint }}</strong></div>
        <div><span>报告查看时间</span><strong>{{ receipt.reportViewedAt || '尚未查看' }}</strong></div>
        <div><span>送达时间</span><strong>{{ receipt.deliveredAt || '归档后流转' }}</strong></div>
        <div class="wide"><span>关联报告</span><strong>{{ receipt.linkedReportNos.length ? receipt.linkedReportNos.join('、') : '暂未关联报告' }}</strong></div>
        <div v-if="receipt.remark" class="wide"><span>备注</span><strong>{{ receipt.remark }}</strong></div>
      </div>

      <section class="timeline-block">
        <h4>状态流转记录</h4>
        <ol class="event-timeline" data-testid="correction-events">
          <li v-for="(event, index) in receipt.events" :key="index" :data-kind="event.kind">
            <span class="event-dot" />
            <div class="event-body">
              <p class="event-title">{{ event.kind }} · {{ event.actor || '系统' }}</p>
              <p v-if="event.detail" class="event-detail">{{ event.detail }}</p>
              <time>{{ event.at }}</time>
            </div>
          </li>
          <li v-if="!receipt.events.length" class="empty-line">暂无流转记录</li>
        </ol>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { CorrectionReceipt } from '@/api/correction-service'

defineProps<{ receipt: CorrectionReceipt | null }>()
const emit = defineEmits<{ close: [] }>()
</script>
