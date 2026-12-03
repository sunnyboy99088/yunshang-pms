# D1 并发、原子性与全量同步整改记录

## 本轮实际修改

### bootstrap 快照写入改为非破坏式 UPSERT
- 移除了 `payment_channels` 的整表 DELETE，再逐条重建。
- 移除了 `police_web_registry` 的整表 DELETE，再逐条重建。
- 移除了 `peripheral_categories` 的整表 DELETE，再逐条重建。
- 对收款渠道按 `id` UPSERT，并校验原记录 `channel_type` 一致，避免 offline/online 跨类型覆盖。
- 对公安登记按 `room_id` UPSERT。
- 对外设分类按唯一 `name` UPSERT。
- 保留原有 `syncVersion` 乐观版本检查和 `sync_lock` 租约锁；未把全局锁扩大到其他 API。

这消除了 bootstrap 保存时因旧快照缺少记录而整表清空/重建的风险。但为了避免把“快照里缺少”误判为用户明确删除，本轮不再通过 bootstrap 自动删除这三类数据。删除应由对应专用管理 API 显式执行。

## 本轮检查
- `functions/**/*.js` 全部通过 `node --check`。
- `schema.sql` 可由 SQLite 执行，生成 21 张非 SQLite 内部业务表。
- payment_channels、police_web_registry、peripheral_categories 的 UPSERT SQL 已在实际 schema 上执行验证。
- `finance_business_operations.idempotency_key` 已有 UNIQUE 约束。

## 尚未完成、不可误认为已完成
本轮并未完成所有业务 API 的原子事务重构。静态检查仍发现以下路径有“先单独写状态/库存，再 batch 写流水，失败后补偿”的结构：
- `finance/checkin.js`：房间占用、外设库存扣减、OTA 核销、财务流水/幂等记录并非一个原子批次；补偿失败仍有风险。
- `peripherals/action.js`：多类租借、归还、报损、补减库存、送修和维修完成流程仍存在分步写入/补偿。
- `finance/reserve.js`、`reservation-cancel.js`、`extend.js`、`swap-room.js`、`handover.js`：需要逐个验证状态前置条件和批次结果；本轮未完成统一重构。
- `finance/checkout.js` 虽已使用条件状态标记和 batch，但仍需进一步检查所有条件语句的影响行数与业务一致性。
- 全量状态同步的另外一项根本风险仍在：`bootstrap` 的 `syncVersion` 是全局版本，但业务 API 的每次写入并未统一推进该版本。若浏览器持有旧版本，仍可能在版本未变化时提交旧的可同步设置值。下一步应引入服务端行级版本/字段级差异提交，或彻底将 bootstrap POST 限定为非业务设置，不再接受业务快照。

## 上线状态
以上仅为本地源码和 SQLite 静态验证，尚未部署 Cloudflare，也未进行真实 D1 并发/失败注入测试。不要将本轮视为全部三个阶段已完成。
