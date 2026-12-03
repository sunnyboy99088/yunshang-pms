# 云上电竞酒店 PMS 班次流程调整

## 规则
- 班次固定为“白班”和“夜班”，写入前后端程序，不再提供手动选择或开启/切换入口。
- 服务端按北京时间自动计算班次；首次读取时初始化当前班次。
- 页面顶部持续显示当前服务端班次；每 30 秒刷新一次，交接班提交/审核/驳回后立即刷新。
- 提交交班后，当前班次进入 `pending`（待审核）状态；此期间所有依赖营业班次的业务写入均会被服务端拒绝，避免审核期间产生新流水。
- 超级管理员审核通过后解除交班锁；之后服务端按当前北京时间自动确定白班或夜班。
- 超级管理员驳回后，原班次恢复营业，本次交班涉及的流水解锁。
- 没有任何收款流水也允许提交交班，汇总金额、流水数量均为 0。
- 手动开启/切换班次 POST 接口已移除；班次只能由程序按固定时间规则计算。

## 数据库
全新结构中 `pms_active_shift.status` 增加 `pending` 状态，`shift_name` 约束固定为 `白班` / `夜班`。本次同步更新：
- `schema.sql`
- `database/001_fresh_schema.sql`
- `migrations/0008_finance_business_api.sql`

`schema.sql` 与 `database/001_fresh_schema.sql` 内容一致。若数据库业务表尚未成功创建，请在现有 D1 数据库 SQL Console 执行 `database/001_fresh_schema.sql`；不需要删除或重新创建 D1 数据库资源。

## 本地验证
- 所有 Functions / Worker JavaScript 通过 `node --check`。
- `public/index.html` 内嵌脚本通过 `node --check`。
- 两份全新 schema 均可在 SQLite 中创建 22 张表。
- 本地验证 `白班 → pending → 夜班` 状态转换通过。
- 本地验证零流水场景可继续创建 0 金额、0 笔流水的交班快照。
- 尚未连接用户 Cloudflare 账户，未执行线上部署或线上端到端回归。
