-- 0009：外设库存服务端化前的存量校准。
-- 只重算派生数量，不删除业务记录、不修改总库存，也不改变房间/网吧在借记录。
UPDATE peripherals
SET
  repair = COALESCE((
    SELECT SUM(i.qty) FROM peripheral_incidents i
    WHERE i.peri_id = peripherals.id
      AND i.incident_type = 'repair'
      AND i.status IN ('pending', 'repairing')
  ), 0),
  damaged = COALESCE((
    SELECT SUM(i.qty) FROM peripheral_incidents i
    WHERE i.peri_id = peripherals.id
      AND i.incident_type = 'damage'
      AND i.status = 'pending'
  ), 0),
  available = MAX(0,
    total
    - COALESCE((
      SELECT SUM(CAST(json_extract(j.value, '$.qty') AS INTEGER))
      FROM rooms r, json_each(CASE WHEN json_valid(r.stay_json) THEN r.stay_json ELSE '{}' END, '$.peripherals') j
      WHERE r.status = 'occupied'
        AND json_extract(j.value, '$.periId') = peripherals.id
    ), 0)
    - COALESCE((SELECT SUM(c.qty) FROM cafe_rentals c WHERE c.peri_id = peripherals.id), 0)
    - COALESCE((
      SELECT SUM(i.qty) FROM peripheral_incidents i
      WHERE i.peri_id = peripherals.id
        AND i.incident_type = 'repair'
        AND i.status IN ('pending', 'repairing')
    ), 0)
    - COALESCE((
      SELECT SUM(i.qty) FROM peripheral_incidents i
      WHERE i.peri_id = peripherals.id
        AND i.incident_type = 'damage'
        AND i.status = 'pending'
    ), 0)
  ),
  updated_at = datetime('now')
WHERE 1 = 1;
