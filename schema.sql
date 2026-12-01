-- ============================================================================
-- 云上电竞 & 蚂蚁电竞酒店 PMS · Cloudflare D1 完整整合版建表脚本 (schema.sql)
-- 说明：
--   1. 已为全部 19 张业务表的每个字段添加清晰中文注释，方便在 D1 Studio 或文档中对照查阅
--   2. 完整保留原 13 张核心业务表 + 新增多间房拆分入住与扩展表
--   3. 所有建表均采用 CREATE TABLE IF NOT EXISTS，重复执行安全幂等
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. 员工与管理员真实账号密码表
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,                                  -- 用户唯一ID（主键）
  username TEXT UNIQUE NOT NULL,                        -- 登录账号（唯一）
  display_name TEXT NOT NULL,                           -- 员工显示姓名/昵称
  role TEXT NOT NULL CHECK(role IN ('admin', 'cashier')), -- 角色权限：admin=管理员，cashier=收银员
  password_salt TEXT NOT NULL,                          -- 密码加密盐值
  password_hash TEXT NOT NULL,                          -- 加盐哈希后的密码
  enabled INTEGER NOT NULL DEFAULT 1,                   -- 账号启用状态：1=启用，0=停用
  created_at TEXT NOT NULL                              -- 账号创建时间
);

-- 2. 登录会话令牌表（7天有效期）
CREATE TABLE IF NOT EXISTS user_sessions (
  token TEXT PRIMARY KEY,                               -- 登录会话Token（主键）
  user_id TEXT NOT NULL,                                -- 关联的员工用户ID（对应 users.id）
  expires_at INTEGER NOT NULL,                          -- 过期时间戳（毫秒/秒）
  created_at TEXT NOT NULL                              -- 会话创建时间
);

-- 3. 系统配置与旅馆业网页抓取配置表
CREATE TABLE IF NOT EXISTS system_config (
  cfg_key TEXT PRIMARY KEY,                             -- 配置项键名（主键，如 currentShiftName、syncVersion 等）
  cfg_value TEXT NOT NULL,                              -- 配置项值（通常为JSON字符串）
  updated_at TEXT NOT NULL                              -- 最后更新时间
);

-- 4. 收款与核销渠道表
CREATE TABLE IF NOT EXISTS payment_channels (
  id TEXT PRIMARY KEY,                                  -- 渠道唯一ID（主键）
  channel_type TEXT NOT NULL CHECK(channel_type IN ('offline', 'online')), -- 渠道类型：offline=线下收款，online=线上平台
  name TEXT NOT NULL,                                   -- 渠道名称（如 微信收款码、美团、携程）
  enabled INTEGER NOT NULL DEFAULT 1,                   -- 是否启用：1=启用，0=停用
  sort_order INTEGER NOT NULL DEFAULT 0                 -- 前端展示排序权重（越小越靠前）
);

-- 5. 旅馆业登记网页按房号缓存库
CREATE TABLE IF NOT EXISTS police_web_registry (
  room_id TEXT PRIMARY KEY,                             -- 房号（主键，如 101）
  guest_name TEXT NOT NULL,                             -- 公安旅馆业系统登记的住客姓名
  id_card TEXT NOT NULL,                                -- 住客18位身份证号
  phone TEXT NOT NULL,                                  -- 住客联系电话
  reg_time TEXT NOT NULL                                -- 旅馆业系统登记时间
);

-- 6. 房间与房价规则表
CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,                                  -- 房号（主键，如 101、202）
  type TEXT NOT NULL,                                   -- 房型名称（如 电竞双人间、五黑开黑房）
  today_day_price REAL NOT NULL DEFAULT 228,            -- 今日临时全日房价（元/天，退房后恢复为默认价）
  max_check_in_days INTEGER NOT NULL DEFAULT 1,         -- 当前允许最大连续入住天数（退房后恢复为1）
  today_hour_price REAL NOT NULL DEFAULT 88,            -- 今日临时钟点房起步价（元）
  default_day_price REAL NOT NULL DEFAULT 228,          -- 默认标准全日房价（元/天）
  default_hour_price REAL NOT NULL DEFAULT 88,          -- 默认标准钟点房起步价（元）
  ota_bottom_ref REAL NOT NULL DEFAULT 198,             -- 线上OTA平台底价参考（元）
  status TEXT NOT NULL DEFAULT 'free' CHECK(status IN ('free', 'reserved', 'occupied', 'cleaning')), -- 房态：free=空净，reserved=已预订，occupied=在住，cleaning=脏房待打扫
  pc_cpu TEXT NOT NULL DEFAULT '',                      -- 房间电脑CPU型号
  pc_gpu TEXT NOT NULL DEFAULT '',                      -- 房间电脑显卡型号
  pc_monitor TEXT NOT NULL DEFAULT '',                  -- 房间显示器规格
  pc_ram TEXT NOT NULL DEFAULT '',                      -- 房间电脑内存规格
  stay_json TEXT,                                       -- 当前在住或预订详情JSON（含住客、押金、租借外设等）
  updated_at TEXT NOT NULL                              -- 房间信息最后更新时间
);

-- 7. 线上平台待核销与已核销订单池（融合多间房拆分入住字段）
CREATE TABLE IF NOT EXISTS online_orders (
  order_no TEXT PRIMARY KEY,                            -- 线上平台订单号（主键）
  platform TEXT NOT NULL,                               -- 来源平台名称（如 美团、携程）
  status INTEGER NOT NULL DEFAULT 0,                    -- 订单状态：0=正常/已入住/已过离店日期，1=订单取消
  guest_name TEXT NOT NULL,                             -- 预订人姓名
  id_card TEXT NOT NULL,                                -- 预订人身份证号（如有）
  phone TEXT NOT NULL,                                  -- 预订人联系电话
  room_type_hint TEXT NOT NULL DEFAULT '',              -- 平台预订房型提示
  days INTEGER NOT NULL DEFAULT 1,                      -- 预订入住天数（间夜天数）
  bottom_price REAL NOT NULL DEFAULT 0,                 -- 平台结算底价/订单总金额（元）
  used INTEGER NOT NULL DEFAULT 0,                      -- 核销完结标记：0=未全部入住，1=已全部入住（booked_rooms_2 = booked_rooms）
  used_room TEXT NOT NULL DEFAULT '',                   -- 已核销分配的房号（单间如 "101"，多间如 "101/102"）
  reserved_room TEXT NOT NULL DEFAULT '',               -- 预留/排房房号
  booked_rooms INTEGER NOT NULL DEFAULT 1,              -- 平台取到的原始预订间数（默认1，保持不变）
  booked_rooms_2 INTEGER NOT NULL DEFAULT 0,            -- 已办理入住间数（默认0，每次办理入住 +1）
  platform_stay_range TEXT NOT NULL DEFAULT '',         -- 平台原始入离日期区间（如 2026-12-01~2026-12-02）
  actual_stay_range TEXT NOT NULL DEFAULT '',           -- 实际办理入离日期区间
  created_at TEXT NOT NULL,                             -- 订单同步/创建时间
  updated_at TEXT NOT NULL DEFAULT ''                   -- 订单最后更新时间
);

-- 8. 线上订单每次办理入住的明细记录表
CREATE TABLE IF NOT EXISTS online_order_checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,                 -- 自增明细ID（主键）
  order_no TEXT NOT NULL,                               -- 关联的线上订单号（对应 online_orders.order_no）
  platform TEXT NOT NULL,                               -- 来源平台名称
  room_id TEXT NOT NULL,                                -- 本次办理入住分配的房号
  guest_name TEXT NOT NULL,                             -- 实际入住人姓名
  id_card TEXT NOT NULL,                                -- 实际入住人身份证号
  phone TEXT NOT NULL,                                  -- 实际入住人联系电话
  booked_rooms INTEGER NOT NULL DEFAULT 1,              -- 该订单原始预订总间数
  booked_rooms_2 INTEGER NOT NULL DEFAULT 1,            -- 截至本次入住累计已入住间数（第几间）
  checkin_time TEXT NOT NULL,                           -- 本次实际办理入住时间
  checkout_time TEXT NOT NULL DEFAULT '',               -- 预计/实际退房时间
  operator_name TEXT NOT NULL DEFAULT '',               -- 办理入住的操作收银员
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')) -- 记录写入时间
);

-- 9. 当前在住房态扩展表
CREATE TABLE IF NOT EXISTS room_stays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,                 -- 自增在住记录ID（主键）
  room_id TEXT NOT NULL UNIQUE,                         -- 房号（唯一，对应 rooms.id）
  guest_name TEXT NOT NULL DEFAULT '',                  -- 在住人姓名
  id_card TEXT NOT NULL DEFAULT '',                     -- 在住人身份证号
  phone TEXT NOT NULL DEFAULT '',                       -- 在住人联系电话
  booked_rooms INTEGER NOT NULL DEFAULT 1,              -- 关联订单原始预订间数
  booked_rooms_2 INTEGER NOT NULL DEFAULT 1,            -- 关联订单已入住间数序号
  pay_mode TEXT NOT NULL DEFAULT 'offline',             -- 付款模式：offline=线下收款，online=线上核销
  channel TEXT NOT NULL DEFAULT '微信收款码',           -- 收款渠道或线上平台名称
  order_no TEXT NOT NULL DEFAULT '',                    -- 关联线上订单号（线下入住为空）
  stay_type TEXT NOT NULL DEFAULT 'day',                -- 入住类型：day=全日房，hour=钟点房
  days INTEGER NOT NULL DEFAULT 1,                      -- 入住天数（全日房有效）
  hours INTEGER NOT NULL DEFAULT 0,                     -- 入住小时数（钟点房有效）
  fee REAL NOT NULL DEFAULT 0,                          -- 已收/核销房费金额（元）
  deposit REAL NOT NULL DEFAULT 0,                      -- 当前在押押金金额（元）
  checkin_time TEXT NOT NULL,                           -- 实际入住时间
  checkout_time TEXT NOT NULL,                          -- 预计退房时间
  peripherals_json TEXT NOT NULL DEFAULT '[]',          -- 本房当前租借外设列表JSON
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')) -- 记录最后更新时间
);

-- 10. 外设分类表
CREATE TABLE IF NOT EXISTS peripheral_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,                 -- 分类自增ID（主键）
  name TEXT UNIQUE NOT NULL,                            -- 外设分类名称（唯一，如 鼠标、键盘、耳机）
  sort_order INTEGER NOT NULL DEFAULT 0                 -- 分类排序权重
);

-- 11. 外设库存与外设图片台账表（img_data 直接存储外设照片 DataURL）
CREATE TABLE IF NOT EXISTS peripherals (
  id TEXT PRIMARY KEY,                                  -- 外设型号唯一ID（主键）
  name TEXT NOT NULL,                                   -- 外设名称/型号（如 罗技GPW2）
  category TEXT NOT NULL,                               -- 所属分类名称
  img_data TEXT NOT NULL DEFAULT '',                    -- 外设展示图片（Base64 DataURL 或图片地址）
  rent_fee REAL NOT NULL DEFAULT 5,                     -- 单次/每日租金参考（元）
  total INTEGER NOT NULL DEFAULT 1,                     -- 库存总数量
  available INTEGER NOT NULL DEFAULT 1,                 -- 当前可借数量
  repair INTEGER NOT NULL DEFAULT 0,                    -- 当前返厂/送修数量
  damaged INTEGER NOT NULL DEFAULT 0,                   -- 当前待处理报损数量
  active INTEGER NOT NULL DEFAULT 1,                    -- 上架状态：1=上架可借，0=下架停用
  updated_at TEXT NOT NULL                              -- 库存台账最后更新时间
);

-- 12. 网吧外设在借记录表
CREATE TABLE IF NOT EXISTS cafe_rentals (
  id TEXT PRIMARY KEY,                                  -- 网吧外设租借单号（主键）
  guest_name TEXT NOT NULL,                             -- 租借顾客姓名
  id_card TEXT NOT NULL,                                -- 租借顾客身份证号
  phone TEXT NOT NULL,                                  -- 租借顾客联系电话
  machine_no TEXT NOT NULL,                             -- 网吧机位号（如 A08）
  peri_id TEXT NOT NULL,                                -- 外设ID（对应 peripherals.id）
  peri_name TEXT NOT NULL,                              -- 外设名称
  qty INTEGER NOT NULL DEFAULT 1,                       -- 租借数量
  rent_fee REAL NOT NULL DEFAULT 0,                     -- 收取租金（元）
  deposit REAL NOT NULL DEFAULT 0,                      -- 收取押金（元）
  channel TEXT NOT NULL,                                -- 收款渠道
  rent_time TEXT NOT NULL,                              -- 借出时间
  operator TEXT NOT NULL                                -- 经办操作员
);

-- 13. 外设报损与售后维修追踪表
CREATE TABLE IF NOT EXISTS peripheral_incidents (
  id TEXT PRIMARY KEY,                                  -- 异常事件单号（主键）
  incident_type TEXT NOT NULL CHECK(incident_type IN ('damage', 'repair')), -- 事件类型：damage=报损待处理，repair=返厂维修中
  peri_id TEXT NOT NULL,                                -- 关联外设ID
  peri_name TEXT NOT NULL,                              -- 关联外设名称
  qty INTEGER NOT NULL DEFAULT 1,                       -- 涉及数量
  source_label TEXT NOT NULL DEFAULT '',                -- 报损来源（如 101房、网吧A08、库存自检）
  guest_name TEXT NOT NULL DEFAULT '',                  -- 责任/关联顾客姓名
  fault TEXT NOT NULL DEFAULT '',                       -- 故障/损坏原因说明
  contact TEXT NOT NULL DEFAULT '',                     -- 售后维修联系人/厂商信息
  address TEXT NOT NULL DEFAULT '',                     -- 寄修收件地址/物流单号
  status TEXT NOT NULL DEFAULT 'pending',               -- 处理状态：pending=待处理，repairing=维修中，resolved=已修复/完结
  handle_note TEXT NOT NULL DEFAULT '',                 -- 处理结果备注
  created_time TEXT NOT NULL,                           -- 登记/寄修时间
  operator TEXT NOT NULL                                -- 操作人
);

-- 14. 外设借还与库存变更审计流水表
CREATE TABLE IF NOT EXISTS peripheral_logs (
  id TEXT PRIMARY KEY,                                  -- 日志唯一ID（主键）
  log_type TEXT NOT NULL CHECK(log_type IN ('borrow', 'stock')), -- 日志类型：borrow=借还记录，stock=库存增减记录
  log_time TEXT NOT NULL,                               -- 操作发生时间
  target_type TEXT NOT NULL DEFAULT '',                 -- 业务对象类型（如 酒店、网吧）
  target_no TEXT NOT NULL DEFAULT '',                   -- 房号或机位号
  guest_name TEXT NOT NULL DEFAULT '',                  -- 关联顾客姓名
  peri_name TEXT NOT NULL,                              -- 外设名称
  action TEXT NOT NULL,                                 -- 动作描述（如 借出、归还、入库、报损、修复回库）
  qty INTEGER NOT NULL DEFAULT 0,                       -- 变动数量
  total_after INTEGER NOT NULL DEFAULT 0,               -- 变动后的总库存数（库存日志有效）
  amount REAL NOT NULL DEFAULT 0,                       -- 涉及金额（租金/赔偿金，元）
  operator TEXT NOT NULL                                -- 操作员
);

-- 15. 营业账目流水表（主流水表）
CREATE TABLE IF NOT EXISTS ledger_records (
  id TEXT PRIMARY KEY,                                  -- 流水单号（主键）
  biz_date TEXT NOT NULL,                               -- 营业日期（YYYY-MM-DD）
  biz_time TEXT NOT NULL,                               -- 业务发生时间（HH:mm:ss）
  shift TEXT NOT NULL,                                  -- 所属班次（如 早班、晚班）
  room_id TEXT NOT NULL,                                -- 关联房号或机位号
  guest_name TEXT NOT NULL,                             -- 顾客姓名
  id_card TEXT NOT NULL,                                -- 顾客身份证号
  pay_mode TEXT NOT NULL CHECK(pay_mode IN ('offline', 'online')), -- 支付方式：offline=线下收款，online=线上核销
  channel TEXT NOT NULL,                                -- 收款/核销渠道名称
  biz_type TEXT NOT NULL,                               -- 业务类型（checkin=入住，extend=续住，checkout=退房结算，reserve=预订等）
  description TEXT NOT NULL,                            -- 流水业务摘要说明
  std_fee REAL NOT NULL DEFAULT 0,                      -- 标准应收房费（元，用于夜审比对差价）
  fee REAL NOT NULL DEFAULT 0,                          -- 实际入账房费/营业额（元，退费为负数）
  deposit REAL NOT NULL DEFAULT 0,                      -- 押金变动金额（元，收押为正，退押为负）
  cashier TEXT NOT NULL,                                -- 经办收银员
  audit_status TEXT NOT NULL DEFAULT 'pending',         -- 夜审状态：pending=待审，passed=通过，flagged=异常待追缴，auto_exempt=线上免审
  locked INTEGER NOT NULL DEFAULT 0,                    -- 交接班锁定状态：0=未锁定，1=已交班锁定
  shift_transfer TEXT NOT NULL DEFAULT ''               -- 跨班次结转标记/说明
);

-- 16. 财务流水扩展表（兼容新版多间房字段结构）
CREATE TABLE IF NOT EXISTS ledger_entries (
  id TEXT PRIMARY KEY,                                  -- 流水单号（主键）
  biz_date TEXT NOT NULL,                               -- 营业日期（YYYY-MM-DD）
  biz_time TEXT NOT NULL,                               -- 业务发生时间（HH:mm:ss）
  shift_name TEXT NOT NULL DEFAULT '早班',              -- 所属班次名称
  room_id TEXT NOT NULL,                                -- 关联房号
  guest_name TEXT NOT NULL DEFAULT '',                  -- 顾客姓名
  id_card TEXT NOT NULL DEFAULT '',                     -- 顾客身份证号
  phone TEXT NOT NULL DEFAULT '',                       -- 顾客联系电话
  booked_rooms INTEGER NOT NULL DEFAULT 1,              -- 关联订单原始预订间数
  booked_rooms_2 INTEGER NOT NULL DEFAULT 1,            -- 关联订单已入住间数序号
  pay_mode TEXT NOT NULL DEFAULT 'offline',             -- 支付方式（offline/online）
  channel TEXT NOT NULL DEFAULT '',                     -- 收款或核销渠道
  biz_type TEXT NOT NULL DEFAULT 'checkin',             -- 业务类型（checkin/extend/checkout等）
  description TEXT NOT NULL DEFAULT '',                 -- 流水业务摘要说明
  checkout_time TEXT NOT NULL DEFAULT '',               -- 预计/实际退房时间
  std_fee REAL NOT NULL DEFAULT 0,                      -- 标准应收房费（元）
  fee REAL NOT NULL DEFAULT 0,                          -- 实际入账房费（元）
  deposit REAL NOT NULL DEFAULT 0,                      -- 押金变动金额（元）
  cashier TEXT NOT NULL DEFAULT '',                     -- 经办收银员
  audit_status TEXT NOT NULL DEFAULT 'pending',         -- 夜审状态
  locked INTEGER NOT NULL DEFAULT 0,                    -- 交接班锁定状态（0/1）
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')) -- 记录创建时间
);

-- 17. 夜审追缴单表
CREATE TABLE IF NOT EXISTS recovery_orders (
  id TEXT PRIMARY KEY,                                  -- 追缴单号（主键）
  orig_ledger_id TEXT NOT NULL,                         -- 原异常流水单号（对应 ledger_records.id）
  orig_desc TEXT NOT NULL,                              -- 原流水业务描述
  room_id TEXT NOT NULL,                                -- 关联房号
  guest_name TEXT NOT NULL,                             -- 关联顾客姓名
  diff_amount REAL NOT NULL,                            -- 少收/需追缴差价金额（元）
  reason TEXT NOT NULL,                                 -- 追缴原因说明
  created_time TEXT NOT NULL,                           -- 创建追缴单时间
  operator TEXT NOT NULL                                -- 发起夜审的管理员
);

-- 18. 交接班快照表
CREATE TABLE IF NOT EXISTS handover_snapshots (
  id TEXT PRIMARY KEY,                                  -- 交接班快照单号（主键）
  push_time TEXT NOT NULL,                              -- 提交交班时间
  biz_date TEXT NOT NULL,                               -- 营业日期
  shift TEXT NOT NULL,                                  -- 交班班次（早班/晚班）
  cashier TEXT NOT NULL,                                -- 交班收银员
  offline_net REAL NOT NULL DEFAULT 0,                  -- 本班线下净收入（元）
  online_total REAL NOT NULL DEFAULT 0,                 -- 本班线上核销总额（元）
  deposit_net REAL NOT NULL DEFAULT 0,                  -- 本班押金净变动（元）
  room_count INTEGER NOT NULL DEFAULT 0,                -- 本班办理开房/业务间数
  locked_ledger_ids TEXT NOT NULL DEFAULT '[]',         -- 本班锁定的流水ID数组JSON
  audit_status TEXT NOT NULL DEFAULT 'pending',         -- 财务审核状态：pending=待审核，approved=已核准
  auditor TEXT NOT NULL DEFAULT '',                     -- 审核人姓名
  audit_time TEXT NOT NULL DEFAULT '',                  -- 审核时间
  audit_note TEXT NOT NULL DEFAULT ''                   -- 审核备注
);

-- 19. 应用快照状态表
CREATE TABLE IF NOT EXISTS pms_app_state (
  singleton_key TEXT PRIMARY KEY,                       -- 单例状态主键（固定标识，如 default）
  version TEXT NOT NULL,                                -- 状态版本号
  state_json TEXT NOT NULL,                             -- 前端完整 state 序列化JSON快照
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')) -- 快照更新时间
);

-- ============================================================================
-- 常用查询索引
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_online_orders_status ON online_orders(status);
CREATE INDEX IF NOT EXISTS idx_online_orders_guest ON online_orders(guest_name, id_card, phone);
CREATE INDEX IF NOT EXISTS idx_online_order_checkins_order_no ON online_order_checkins(order_no);
CREATE INDEX IF NOT EXISTS idx_ledger_records_date_shift ON ledger_records(biz_date, shift);
CREATE INDEX IF NOT EXISTS idx_ledger_entries_date_shift ON ledger_entries(biz_date, shift_name);
