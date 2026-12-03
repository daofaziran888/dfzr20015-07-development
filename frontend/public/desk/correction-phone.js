/*
 * 手机端「巡检更正补记」入口。
 *
 * 两种运行模式：
 * 1. Vite dev（npm run dev，README 的启动方式）：动态加载 /src/api/correction-service.ts，
 *    直接复用与工作站完全相同的「编号+日期核对 / 同编号幂等 / 一张回执」逻辑；
 * 2. 纯静态托管（构建后的 public/desk）：降级为写入与 TS 通道相同契约的
 *    localStorage  outbox（field-patrol:correction-outbox），由工作站
 *    /correction_receipt 页面打开时自动 flush，或在该页点击「同步手机补记队列」。
 *
 * 无论哪种模式，重复发送同一原巡检编号都不会产生第二张回执。
 */
import { $ } from "./client.js";

const OUTBOX_KEY = "field-patrol:correction-outbox";
const ENTRIES_KEY = "field-patrol:entries";
const SERVICE_MODULE = "/src/api/correction-service.ts";

const statusEl = $("correction-status");
const queueEl = $("corr-queue");
const itemsEl = $("correction-items");
const netEl = $("phone-net");
const offlineBox = $("corr-offline");

let svc = null;
let channel = null;
try {
  svc = await import(SERVICE_MODULE);
  channel = svc.createPhoneCorrectionChannel();
} catch {
  svc = null;
  channel = null;
}

function notify(message, error = false) {
  if (!statusEl) return;
  statusEl.textContent = message;
  statusEl.classList.toggle("error", Boolean(error));
}

function nowText() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function phoneOffline() {
  return Boolean(offlineBox?.checked) || navigator.onLine === false;
}

function renderNet() {
  if (!netEl) return;
  const offline = phoneOffline();
  netEl.textContent = offline ? "● 已断网（补报进入本机队列）" : "● 在线（经本地数据层投递）";
  netEl.classList.toggle("offline", offline);
}

function fillInspectionDatalist() {
  const list = $("inspection-reg-list");
  if (!list) return;
  const entries = readJson(ENTRIES_KEY, {});
  const inspections = Array.isArray(entries.inspection) ? entries.inspection : [];
  list.replaceChildren(
    ...inspections
      .filter((row) => row.status === "已确认")
      .map((row) => {
        const option = document.createElement("option");
        option.value = String(row["登记编号"] ?? "");
        option.label = `${row["巡检日期"]} · 评分${row["长势评分"]}`;
        return option;
      }),
  );
}

function readForm() {
  return {
    originalRegNo: $("corr-reg-no").value.trim(),
    originalDate: $("corr-date").value,
    correctedScore: $("corr-score").value,
    correctedPhoto: $("corr-photo").value.trim(),
    correctedRow: $("corr-row").value.trim(),
    reason: $("corr-reason").value.trim(),
    applicant: $("corr-applicant").value.trim(),
  };
}

function validateForm(input) {
  const missing = [];
  if (!input.originalRegNo) missing.push("原巡检登记编号");
  if (!input.originalDate) missing.push("现场日期");
  if (!input.correctedScore) missing.push("更正评分");
  if (!input.correctedPhoto) missing.push("更正照片");
  if (!input.reason) missing.push("更正原因");
  if (!input.applicant) missing.push("现场人员");
  return missing;
}

function appendOutboxFallback(input) {
  const messages = readJson(OUTBOX_KEY, []);
  const message = {
    ...input,
    id:
      globalThis.crypto?.randomUUID?.() ??
      `msg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    queuedAt: nowText(),
    attempts: 0,
    deliveredReceiptNo: null,
    deliveredAt: null,
  };
  messages.push(message);
  writeJson(OUTBOX_KEY, messages);
  return message;
}

function renderQueue() {
  const messages = readJson(OUTBOX_KEY, []);
  const pending = messages.filter((m) => !m.deliveredReceiptNo);
  if (queueEl) {
    if (!messages.length) {
      queueEl.textContent = "";
      return;
    }
    const summary = document.createElement("p");
    summary.className = "queue-summary";
    summary.textContent = `手机发送队列：共 ${messages.length} 条，未同步 ${pending.length} 条（同一编号在工作站只对应一张回执）`;
    queueEl.replaceChildren(summary);
    for (const m of messages.slice(-5).reverse()) {
      const row = document.createElement("article");
      row.className = "queue-item";
      const title = document.createElement("strong");
      title.textContent = `${m.originalRegNo} · ${m.correctedScore} · ${m.correctedPhoto}`;
      const meta = document.createElement("small");
      meta.textContent = `${m.queuedAt} ｜ ${m.deliveredReceiptNo ? `已并入回执 ${m.deliveredReceiptNo}` : "待工作站同步"}`;
      row.append(title, meta);
      queueEl.append(row);
    }
  }
}

function renderReceipts() {
  if (!itemsEl) return;
  let receipts = [];
  if (svc && typeof svc.listCorrectionReceipts === "function") {
    receipts = svc.listCorrectionReceipts();
  } else {
    const entries = readJson(ENTRIES_KEY, {});
    receipts = (Array.isArray(entries.correction_receipt) ? entries.correction_receipt : []).map(
      (row) => ({
        receiptNo: row["回执编号"] ?? `CORR-${String(row.id).padStart(4, "0")}`,
        originalRegNo: row["原巡检登记编号"] ?? "",
        originalDate: row["原现场日期"] ?? "",
        originalScore: row["原评分快照"] ?? "",
        correctedScore: row["更正评分"] ?? "",
        status: row.status ?? "待归档",
        sendCount: Number(row["发送次数"]) || 1,
      }),
    );
  }
  if (!receipts.length) {
    itemsEl.textContent = "暂无更正回执（提交后在此显示）。";
    return;
  }
  const nodes = receipts.slice(0, 8).map((r) => {
    const article = document.createElement("article");
    const title = document.createElement("strong");
    title.textContent = `${r.receiptNo} · ${r.originalRegNo}（${r.originalDate}）`;
    const line = document.createElement("p");
    line.textContent = `评分 ${r.originalScore || "—"} → ${r.correctedScore || "—"} ｜ 状态：${r.status} ｜ 累计发送 ${r.sendCount ?? 1} 次`;
    article.append(title, line);
    return article;
  });
  itemsEl.replaceChildren(...nodes);
}

async function handleSubmit(event) {
  event.preventDefault();
  const input = readForm();
  const missing = validateForm(input);
  if (missing.length) {
    notify(`请填写：${missing.join("、")}`, true);
    return;
  }
  const offline = phoneOffline();

  if (channel && svc) {
    channel.setOnline(!offline);
    const result = channel.sendCorrection(input);
    if (!result.ok) {
      notify(result.error || "更正补记发送失败，已保留在本机队列", true);
    } else if (result.queued) {
      notify("当前处于断网状态：更正补记已进入本机队列，联网/打开工作站后自动同步，不会重复建回执。");
    } else {
      const receipt = result.message.deliveredReceiptNo;
      notify(`更正补记已送达本地数据层${receipt ? `，回执 ${receipt}` : ""}；同一编号重复发送将幂等合并。`);
    }
  } else {
    appendOutboxFallback(input);
    notify(
      offline
        ? "已断网：更正补记存入手机本机队列，打开工作站「巡检更正回执」页即自动同步。"
        : "已写入手机发送队列；请在工作站「巡检更正回执」页点击同步（当前静态模式未加载本地服务）。",
    );
  }

  $("corr-reason").value = "";
  $("corr-photo").value = "";
  $("corr-photo-file").value = "";
  renderQueue();
  renderReceipts();
  fillInspectionDatalist();
}

async function handleFlush() {
  if (channel && svc) {
    const result = channel.flush();
    notify(`同步完成：处理 ${result.processed} 条，投递 ${result.delivered} 张回执，幂等合并 ${result.merged} 条，失败 ${result.failures.length} 条。`);
  } else {
    notify("静态手机页不能直接核对原巡检；请打开工作站 /correction_receipt，页面会自动同步本机队列。");
  }
  renderQueue();
  renderReceipts();
}

$("correction-form")?.addEventListener("submit", handleSubmit);
$("corr-flush")?.addEventListener("click", handleFlush);
offlineBox?.addEventListener("change", renderNet);
window.addEventListener("online", renderNet);
window.addEventListener("offline", renderNet);
window.addEventListener("storage", (event) => {
  if (event.key === OUTBOX_KEY || event.key === ENTRIES_KEY) {
    renderQueue();
    renderReceipts();
    fillInspectionDatalist();
  }
});

// 照片文件选择后自动回填文件名（与种子数据一样以文件名引用照片）。
$("corr-photo-file")?.addEventListener("change", (event) => {
  const file = event.target.files?.[0];
  if (file) $("corr-photo").value = file.name;
});

renderNet();
fillInspectionDatalist();
renderQueue();
renderReceipts();
