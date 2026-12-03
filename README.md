# 田间巡检记录助手

农技员在田间进行作物长势巡检、病虫害调查和农事记录，支持离线拍摄、GPS定位标记和恢复草稿，返回工作站后同步上传巡检成果。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 地块档案 | `plot` | 地块 | 地块编号、种植作物、播种日期 |
| 田间巡检 | `inspection` | 巡检记录 | 巡检日期、作物阶段、长势评分 |
| 巡检更正回执 | `correction_receipt` | 更正回执 | 回执编号、原巡检登记编号、原现场日期、原/更正评分、原/更正照片、状态（待归档/已归档/已驳回） |
| 病虫害记录 | `pest` | 虫害记录 | 发现日期、病虫种类、发生程度 |
| 植保措施 | `treatment` | 防治记录 | 药剂名称、施药用量、施用日期 |
| 施肥管理 | `fertilizer` | 施肥记录 | 肥料名称、施肥方式、用量公斤 |
| 灌溉记录 | `irrigation` | 浇灌记录 | 灌溉方式、水量立方、灌溉日期 |
| 生长监测 | `growth` | 监测数据 | 株高厘米、叶片数量、果穗状态 |
| 播种记录 | `sowing` | 播种档案 | 种子品种、播种方式、播种密度 |
| 土壤检测 | `soil` | 检测报告 | 取样地点、pH值、有机质 |
| 收割测产 | `harvest` | 测产记录 | 地块编号、理论亩产、实际亩产 |
| 离线草稿 | `draft` | 草稿箱 | 草稿类型、创建时间、最后编辑 |
| 同步队列 | `sync_queue` | 待同步 | 记录类型、数据大小、创建时间 |
| 设备管理 | `equipment` | 设备档案 | 设备名称、设备型号、购置日期 |
| 任务派发 | `task_assign` | 巡检任务 | 任务内容、执行人员、截止日期 |
| GPS标点 | `marker` | 坐标标记 | 经度坐标、纬度坐标、标记描述 |
| 影像相册 | `photo_album` | 照片记录 | 拍摄时间、拍摄地点、影像描述 |
| 总结报告 | `report` | 巡检报告 | 报告周期、覆盖地块、问题汇总 |
| 离线缓存 | `offline_cache` | 缓存数据 | 数据模块、缓存时间、数据大小 |

## 巡检更正回执（照片绑错行 / R4 重叠窗口）

巡完稻田发现照片绑在错误行时，现场人员可在手机入口 `/desk/index.html` 的「巡检更正补记」
区，或工作站 `/correction_receipt` 页面发起更正回执。完整状态流转：

```text
现场人员发起申请（核对原巡检登记编号 + 该次现场日期）
        │  同一原巡检编号无论手机发送几遍 → 幂等合并到同一张回执（sendCount 累加）
        ▼
待归档（接手人补记待办，listCorrectionTodos / pendingCorrectionCount）
        │  接手人确认归档（或驳回，驳回后仍在同一张回执上重新申请）
        ▼
已归档 → 状态流转送达正在编写总结报告的人
        │  按「报告已领用的巡检」自动关联到报告（report_source 领用链接）
        ▼
总结报告确认前必须逐张查看关联回执（ReportReviewModal / confirmReport）
        → 确认结果落盘一份「来源集合」：1 份报告 + N 条领用巡检 + 每张原编号唯一 1 张回执
```

关键不变量与实现位置：

- **编号 + 日期双核对**：`src/domain/correction_receipt.ts` 的 `verifyInspectionReference`
  与 `src/api/correction-service.ts` 的 `submitCorrectionApplication`；编号不存在、现场日期
  不一致、原巡检非「已确认」都会拒绝。
- **同编号只有一张回执**：回执以「原巡检登记编号」为幂等键，重复发送只累加 `sendCount`
  并追加「重发」流转事件；手机离线队列 `field-patrol:correction-outbox` 经
  `createPhoneCorrectionChannel().flush()` 投递后同样收敛为一张回执。
- **旧评分可追溯**：申请时把原巡检的 `长势评分/现场照片` 冻结到回执快照与
  `report_source` 领用链接；原巡检行永不被更正流程改写，报告中的旧引用始终能追到原始观察。
- **报告确认查看回执**：`confirmReport` 默认要求关联回执已查看，否则返回
  `CORRECTION_RECEIPT_NOT_REVIEWED`；界面在 `src/components/ReportReviewModal.vue`
  中逐张「查看回执 / 我已查看」后才能确认。确认结果（含 `sourceSetId`、巡检编号、
  回执编号）保存在报告行 `确认结果` 字段，领用者重开报告即可在
  `getCorrectionsForReport` / `isCorrectionAssociatedWithReport` 中核对关联。
- **接手人待办**：`listCorrectionTodos()` / `hasPendingCorrections()` 给出待归档数量；
  归档后待办清零，回执事件时间线保留申请、重发、查看、归档、送达、关联、报告确认全过程。

R4 场景（手机刚确认报告即断网、同时补报评分更正，检查确认结果只对应一套完整来源、
稍后接手人能确定有无补记待办）由
`src/__tests__/correction-receipt.test.ts` 中
`R4 重叠窗口端到端…` 用例完整编排断言，UI 接线由
`src/__tests__/correction-ui.test.ts` 覆盖。运行：

```bash
cd frontend
npm test -- correction-receipt correction-ui   # 仅回执相关（19 个用例）
npm test                                        # 全量 70 个用例
```

工作站页面可点「载入 R4 重叠窗口演示」一键构造 `REPO-0004 领用 INSP-0003 + 迟到更正`
的演示数据；手机页勾选「模拟手机刚确认报告后断开网络」即可把补报送入离线队列，
再到 `/correction_receipt` 点「同步手机补记队列」（页面打开时也会自动同步）。

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `field-patrol:entries` 这一项，或调用 `resetModule(模块)`。

## 工作台使用

移动入口 /desk/index.html。使用 HTTPS 或 localhost 首次在线打开。草稿存于 localStorage，确认的日志存于 IndexedDB。支持定位、离线重开及 JSON 导出，数据按设备及站点保留。
