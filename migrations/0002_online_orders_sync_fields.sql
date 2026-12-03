-- Add columns required by the Meituan/Ctrip order sync APIs.
-- Safe for existing databases when applied once with Wrangler D1 migrations.
ALTER TABLE online_orders ADD COLUMN status INTEGER NOT NULL DEFAULT 0;
ALTER TABLE online_orders ADD COLUMN reserved_room TEXT NOT NULL DEFAULT '';
ALTER TABLE online_orders ADD COLUMN booked_rooms INTEGER NOT NULL DEFAULT 1;
ALTER TABLE online_orders ADD COLUMN booked_rooms_2 INTEGER NOT NULL DEFAULT 0;
ALTER TABLE online_orders ADD COLUMN platform_stay_range TEXT NOT NULL DEFAULT '';
ALTER TABLE online_orders ADD COLUMN actual_stay_range TEXT NOT NULL DEFAULT '';
ALTER TABLE online_orders ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
