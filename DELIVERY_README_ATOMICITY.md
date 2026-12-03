# 云上电竞酒店 PMS — D1 同步与并发修订包

本包基于班次版源码。已修订 bootstrap 三类配置表的破坏式整表覆盖，改为 UPSERT，并保留 `/api/bootstrap` 原有租约锁和版本检查。

## 重要说明
本包不是完整原子事务重构的最终版。入住、外设库存、退房、预订/续住/换房、交班仍需完成逐 API 的原子性整改。详细范围见 `ATOMICITY_AND_SYNC_REVIEW.md`。

## 本地验证
- 全部 Functions JavaScript 通过 `node --check`。
- 根 `schema.sql` 在 SQLite 内存数据库执行成功。
- 本轮 UPSERT SQL 在 schema 上验证成功。

## 部署前
请先备份 D1，再将本包源码更新到 GitHub。当前仅做了本地验证，尚未 Cloudflare 线上验证。
