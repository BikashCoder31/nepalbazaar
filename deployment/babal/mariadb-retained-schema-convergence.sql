-- Bring the retained staging layout to the reviewed input for positions 140–141.
-- Pause writers. Each table ALTER and trigger replacement is independent DDL.
-- An already-canonical database takes the same preflight and performs no DDL.
DELIMITER $$
BEGIN NOT ATOMIC
 DECLARE orders_columns, return_columns, notification_columns CHAR(64);
 DECLARE orders_triggers, payout_triggers, retirement_triggers, notification_triggers, loyalty_triggers CHAR(64);
 DECLARE insert_order, update_order, after_update_order, payout_order TEXT;
 DECLARE fix_insert, fix_update, fix_after_update, fix_payout, fix_retirement, old_guest_check BOOLEAN DEFAULT FALSE;
 DECLARE fix_loyalty, historic_orders BOOLEAN DEFAULT FALSE;
 DECLARE app_owner_upgrade BOOLEAN DEFAULT FALSE;
 DECLARE expected_context, observed_context, four_trigger_context, canonical_digest CHAR(64);
 DECLARE original_orders BIGINT UNSIGNED;
 DECLARE canonical_order CHAR(64);
 DECLARE saved_mode TEXT DEFAULT @@SESSION.sql_mode;
 DECLARE saved_client VARCHAR(64) DEFAULT @@SESSION.character_set_client;
 DECLARE saved_collation VARCHAR(64) DEFAULT @@SESSION.collation_connection;
 DECLARE saved_concat BIGINT UNSIGNED DEFAULT @@SESSION.group_concat_max_len;
 DECLARE finished BOOLEAN DEFAULT FALSE;
 DECLARE name_to_recreate, trigger_table VARCHAR(64);
 DECLARE trigger_event, trigger_timing VARCHAR(8);
 DECLARE trigger_body LONGTEXT;
 DECLARE trigger_definer, trigger_mode TEXT;
 DECLARE trigger_client, trigger_collation VARCHAR(64);
 DECLARE statement_sql LONGTEXT;

 -- CREATE OR REPLACE without FOLLOWS/PRECEDES appends to the timing/event group.
 -- Reinstall only the changed groups, in the reviewed order. Names and bodies
 -- are checked below before the cursor can execute any of them.
 DECLARE changes CURSOR FOR
  SELECT t.TRIGGER_NAME,t.EVENT_OBJECT_TABLE,t.EVENT_MANIPULATION,t.ACTION_TIMING,
         t.ACTION_STATEMENT,
         IF(app_owner_upgrade AND t.EVENT_OBJECT_TABLE='orders' AND t.ACTION_TIMING='AFTER'
            AND t.EVENT_MANIPULATION='UPDATE',CURRENT_USER(),t.DEFINER),
         t.SQL_MODE,t.CHARACTER_SET_CLIENT,t.COLLATION_CONNECTION
  FROM information_schema.TRIGGERS t
  JOIN JSON_TABLE(
   '["orders_promo_insert_guard","first_cod_orders_insert","orders_promo_update_guard","orders_promo_original_immutable","orders_preserve_customer_service_fee","first_cod_orders_update","manual_order_payment_source","clear_closed_delivery_location","invalidate_delivery_otp_after_destination_change","close_cancelled_order_parcels","wallet_cancel_restore","queue_order_email_update","managed_payout_preserve_identity","managed_payout_preserve_terminal","managed_payouts_single_sa_update","managed_actual_execution_packet","managed_live_instruction_retained","recovery_retired_managed","managed_payouts_kind_update","managed_actual_live_instruction_retained","recovery_retirement_original_proof","loyalty_redemption_guard"]',
   '$[*]' COLUMNS (position_number FOR ORDINALITY, name VARCHAR(64) PATH '$')
  ) AS reviewed ON BINARY reviewed.name=BINARY t.TRIGGER_NAME
  WHERE t.TRIGGER_SCHEMA=DATABASE() AND (
   (fix_insert AND t.EVENT_OBJECT_TABLE='orders' AND t.ACTION_TIMING='BEFORE' AND t.EVENT_MANIPULATION='INSERT') OR
   (fix_update AND t.EVENT_OBJECT_TABLE='orders' AND t.ACTION_TIMING='BEFORE' AND t.EVENT_MANIPULATION='UPDATE') OR
   (fix_after_update AND t.EVENT_OBJECT_TABLE='orders' AND t.ACTION_TIMING='AFTER' AND t.EVENT_MANIPULATION='UPDATE') OR
   (fix_payout AND t.EVENT_OBJECT_TABLE='managed_payouts' AND t.ACTION_TIMING='BEFORE' AND t.EVENT_MANIPULATION='UPDATE') OR
   (fix_retirement AND t.TRIGGER_NAME='recovery_retirement_original_proof') OR
   (fix_loyalty AND t.TRIGGER_NAME='loyalty_redemption_guard')
  )
  ORDER BY reviewed.position_number;
 DECLARE CONTINUE HANDLER FOR NOT FOUND SET finished=TRUE;
 DECLARE EXIT HANDLER FOR SQLEXCEPTION
 BEGIN
  SET SESSION sql_mode=saved_mode, character_set_client=saved_client,
      collation_connection=saved_collation, group_concat_max_len=saved_concat;
  RESIGNAL;
 END;

 IF DATABASE() IS NULL OR @@FOREIGN_KEY_CHECKS<>1 OR @@check_constraint_checks<>1
    OR saved_mode LIKE '%NO_BACKSLASH_ESCAPES%'
    OR (saved_mode NOT LIKE '%STRICT_TRANS_TABLES%' AND saved_mode NOT LIKE '%STRICT_ALL_TABLES%') THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_schema_session_state';
 END IF;
 SET SESSION group_concat_max_len=GREATEST(saved_concat,16384);

 -- Signatures record all column definitions and ordinals for the three tables.
 -- In addition to the retained and canonical layouts, recognize one historical
 -- orders layout only together with its exact trigger definitions and context.
 SELECT MAX(IF(TABLE_NAME='orders',signature,NULL)),
        MAX(IF(TABLE_NAME='return_requests',signature,NULL)),
        MAX(IF(TABLE_NAME='notification_messages',signature,NULL))
 INTO orders_columns,return_columns,notification_columns
 FROM (
  SELECT TABLE_NAME,SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(COLUMN_NAME,ORDINAL_POSITION,COLUMN_DEFAULT,
    IS_NULLABLE,DATA_TYPE,COLUMN_TYPE,CHARACTER_SET_NAME,COLLATION_NAME,EXTRA,IS_GENERATED,
    GENERATION_EXPRESSION,COLUMN_COMMENT),256) ORDER BY ORDINAL_POSITION SEPARATOR ''),256) AS signature
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('orders','return_requests','notification_messages')
  GROUP BY TABLE_NAME
 ) AS definitions;
 SET historic_orders=(orders_columns <=> 'a04910025e4050ff1eda9e5a5ab74d2c3cf2f3cd5133b21d040a1562746e2634');
 IF NOT historic_orders AND (orders_columns IS NULL OR orders_columns NOT IN (
   '7236cf555f864a15587015daa1f0fc3fc3f6446241ec7c00b2977444251e312a',
   '860821d81290ad9cdbec5ba30dbc402448d3de373897e30f495de30d4b8bc96d')) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_schema_orders_columns';
 END IF;
 IF return_columns IS NULL OR return_columns NOT IN (
   '23c93a4623383d2d6762e5897ab7a8d6cf0ffc6ab70eeca91ee5f4a758140c61',
   '31510a8e1b972450546a16243836d3ca1d90fb7f2a059bf89e5f0a11316f3ac0') THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_schema_return_columns';
 END IF;
 IF notification_columns IS NULL OR notification_columns NOT IN (
   '328b6a8d61514289171881b781dd8a88a471a5f88a8d16fb7c45f3b0fc605a91',
   'd4a8f0c8c08ae4ba0b01e2e0ecac04a8f73ffb47ebc0a593f3936a9234594df8') THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_schema_notification_columns';
 END IF;

 -- Validate the full set of trigger names, tables, timing, events and bodies.
 -- Check action order separately so an interrupted reorder can be replayed.
 SELECT MAX(IF(EVENT_OBJECT_TABLE='orders',signature,NULL)),
        MAX(IF(EVENT_OBJECT_TABLE='managed_payouts',signature,NULL)),
        MAX(IF(EVENT_OBJECT_TABLE='seller_recovery_payout_retirements',signature,NULL)),
        MAX(IF(EVENT_OBJECT_TABLE='notification_messages',signature,NULL)),
        MAX(IF(EVENT_OBJECT_TABLE='loyalty_redemptions',signature,NULL))
 INTO orders_triggers,payout_triggers,retirement_triggers,notification_triggers,loyalty_triggers
 FROM (
  SELECT EVENT_OBJECT_TABLE,SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(TRIGGER_NAME,EVENT_OBJECT_TABLE,
    ACTION_TIMING,EVENT_MANIPULATION,ACTION_STATEMENT),256) ORDER BY BINARY TRIGGER_NAME SEPARATOR ''),256) AS signature
  FROM information_schema.TRIGGERS
  WHERE TRIGGER_SCHEMA=DATABASE()
    AND EVENT_OBJECT_TABLE IN ('orders','managed_payouts','seller_recovery_payout_retirements','notification_messages','loyalty_redemptions')
  GROUP BY EVENT_OBJECT_TABLE
 ) AS definitions;
 IF NOT (orders_triggers <=> IF(historic_orders,
   '9ab1d6679a2018d45e54e96a904a92ea45d4f7e875dde8c4e0b7328734107a60',
   '46e5b6cdbcecfc27de4d9cfaa8ce97de3970521e5ac3d4eb239ea764f341b4d3'))
    OR NOT (payout_triggers <=> '1e1a4461ac630a12a30374e097f98e251cad12c32a7df59f6fec4336f19e5221')
    OR NOT (notification_triggers <=> 'd4e622829e8a466b4237680cae5cd58ad0beb913149e4da9c0a93d9082a18afd')
    OR retirement_triggers IS NULL OR retirement_triggers NOT IN (
       '11c5b9c0fd26fd0c2a3969585f366686bbd1bf200f78af4f2e570ef0c1072276',
       '0c56b9dad19f1f8b8e8c60e6c9f29d1d3145b9837d41a82db0a75cde3d2fed5c') THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_schema_trigger_definitions';
 END IF;
 SET fix_retirement=retirement_triggers='11c5b9c0fd26fd0c2a3969585f366686bbd1bf200f78af4f2e570ef0c1072276';
 IF loyalty_triggers IS NULL OR loyalty_triggers NOT IN (
   '7bd1d4801db8119399551bb05b9cd78032a31fcc73683d376c4e404c872447a8',
   '95ae111ffee32c169489e08513e51d35a188c39dd21128b9d48bc17125b9326c') THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_schema_loyalty_trigger_definitions';
 END IF;
 SET fix_loyalty=loyalty_triggers='7bd1d4801db8119399551bb05b9cd78032a31fcc73683d376c4e404c872447a8';

 SELECT GROUP_CONCAT(IF(ACTION_TIMING='BEFORE' AND EVENT_MANIPULATION='INSERT',TRIGGER_NAME,NULL)
             ORDER BY ACTION_ORDER SEPARATOR ','),
        GROUP_CONCAT(IF(ACTION_TIMING='BEFORE' AND EVENT_MANIPULATION='UPDATE',TRIGGER_NAME,NULL)
             ORDER BY ACTION_ORDER SEPARATOR ','),
        GROUP_CONCAT(IF(ACTION_TIMING='AFTER' AND EVENT_MANIPULATION='UPDATE',TRIGGER_NAME,NULL)
             ORDER BY ACTION_ORDER SEPARATOR ',')
 INTO insert_order,update_order,after_update_order
 FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() AND EVENT_OBJECT_TABLE='orders';
 SELECT GROUP_CONCAT(TRIGGER_NAME ORDER BY ACTION_ORDER SEPARATOR ',') INTO payout_order
 FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() AND EVENT_OBJECT_TABLE='managed_payouts'
  AND ACTION_TIMING='BEFORE' AND EVENT_MANIPULATION='UPDATE';
 SET fix_insert=BINARY insert_order<>BINARY 'orders_promo_insert_guard,first_cod_orders_insert';
 SET fix_update=BINARY update_order<>BINARY 'orders_promo_update_guard,orders_promo_original_immutable,orders_preserve_customer_service_fee,first_cod_orders_update,manual_order_payment_source';
 SET fix_after_update=BINARY after_update_order<>BINARY 'clear_closed_delivery_location,invalidate_delivery_otp_after_destination_change,close_cancelled_order_parcels,wallet_cancel_restore,queue_order_email_update';
 SET fix_payout=BINARY payout_order<>BINARY 'managed_payout_preserve_identity,managed_payout_preserve_terminal,managed_payouts_single_sa_update,managed_actual_execution_packet,managed_live_instruction_retained,recovery_retired_managed,managed_payouts_kind_update,managed_actual_live_instruction_retained';

 SET app_owner_upgrade=historic_orders AND BINARY CURRENT_USER()=BINARY 'hastabaz_marketapp@localhost';
 IF BINARY DATABASE()=BINARY 'hastabaz_marketplace' AND BINARY CURRENT_USER()=BINARY 'hastabaz_marketapp@localhost'
    AND (historic_orders OR orders_columns='860821d81290ad9cdbec5ba30dbc402448d3de373897e30f495de30d4b8bc96d') THEN
  IF app_owner_upgrade AND EXISTS(SELECT 1 FROM orders) THEN
   SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_app_owner_requires_empty_orders';
  END IF;
  -- The pinned definitions identify the six orders AFTER triggers. The INSERT
  -- trigger stays with its original owner. The five UPDATE triggers move once.
  IF EXISTS(SELECT 1 FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE()
    AND EVENT_OBJECT_TABLE IN ('orders','managed_payouts','seller_recovery_payout_retirements',
                               'notification_messages','loyalty_redemptions')
    AND BINARY DEFINER<>BINARY IF(EVENT_OBJECT_TABLE='orders' AND ACTION_TIMING='AFTER'
      AND (historic_orders OR EVENT_MANIPULATION='INSERT'),'hastabaz@localhost','hastabaz_marketapp@localhost'))
   OR NOT EXISTS(SELECT 1 FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE()
    AND EVENT_OBJECT_TABLE='order_items' AND TRIGGER_NAME='order_items_require_available_inventory'
    AND ACTION_TIMING='BEFORE' AND EVENT_MANIPULATION='INSERT' AND BINARY DEFINER=BINARY CURRENT_USER()) THEN
   SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_app_owner_definers';
  END IF;
 END IF;

 IF historic_orders THEN
  IF BINARY DATABASE()<>BINARY 'hastabaz_marketplace' OR NOT EXISTS (
   SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()
    AND TABLE_NAME='delivery_assignments' AND TABLE_TYPE='BASE TABLE') THEN
   SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_orders_location_target';
  END IF;
  -- Pin the four original definers, modes, connection settings and trigger positions.
  SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(TRIGGER_NAME,ACTION_ORDER,DEFINER,SQL_MODE,
   CHARACTER_SET_CLIENT,COLLATION_CONNECTION),256) ORDER BY BINARY TRIGGER_NAME SEPARATOR ''),256)
   INTO four_trigger_context FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE()
    AND EVENT_OBJECT_TABLE='orders' AND TRIGGER_NAME IN ('clear_closed_delivery_location',
    'orders_promo_insert_guard','orders_promo_update_guard','orders_promo_original_immutable');
  IF NOT (four_trigger_context <=> '44675f837b1cb9a85c35225c843ed23dac89c7fcadb6879cb51b45e47b7adb6b') THEN
   SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_orders_owner_context';
  END IF;
  SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(TRIGGER_NAME,EVENT_OBJECT_TABLE,ACTION_TIMING,
     EVENT_MANIPULATION,IF(app_owner_upgrade AND EVENT_OBJECT_TABLE='orders' AND ACTION_TIMING='AFTER'
       AND EVENT_MANIPULATION='UPDATE',CURRENT_USER(),DEFINER),SQL_MODE,CHARACTER_SET_CLIENT,COLLATION_CONNECTION),256)
     ORDER BY BINARY TRIGGER_NAME SEPARATOR ''),256) INTO expected_context
   FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE()
     AND EVENT_OBJECT_TABLE IN ('orders','managed_payouts','seller_recovery_payout_retirements',
                                'notification_messages','loyalty_redemptions');
  -- Normalize the four bodies even if their timing groups already have target order.
  SET fix_insert=TRUE, fix_update=TRUE, fix_after_update=TRUE;
 END IF;

 SET old_guest_check=EXISTS(SELECT 1 FROM information_schema.CHECK_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='notification_messages'
      AND CONSTRAINT_NAME='chk_notification_guest_shape');
 IF old_guest_check AND NOT EXISTS(SELECT 1 FROM information_schema.CHECK_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='notification_messages'
      AND CONSTRAINT_NAME='chk_notification_guest_shape' AND LEVEL='Table'
      AND BINARY CHECK_CLAUSE=BINARY '`recipient_user_id` is not null or `audience_role` = ''customer'' and `channel` = ''email'' and `guest_email` is not null and `guest_order_id` is not null and `business_event_key` is not null') THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_schema_guest_check_definition';
 END IF;

 -- The new LONGTEXT columns use the existing character set and collation.
 -- Check the byte capacity of each conversion before touching any table.
 IF EXISTS(SELECT 1 FROM notification_messages WHERE OCTET_LENGTH(business_event_key)>4294967295)
    OR EXISTS(SELECT 1 FROM notification_messages WHERE OCTET_LENGTH(required_permission)>4294967295)
    OR EXISTS(SELECT 1 FROM notification_messages WHERE OCTET_LENGTH(delivery_claim_token)>4294967295)
    OR EXISTS(SELECT 1 FROM notification_messages WHERE OCTET_LENGTH(guest_email)>4294967295)
    OR EXISTS(SELECT 1 FROM notification_messages WHERE OCTET_LENGTH(guest_order_id)>4294967295) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_schema_notification_value_too_large';
 END IF;
 IF EXISTS(SELECT 1 FROM notification_messages WHERE (recipient_user_id IS NOT NULL OR
     (BINARY audience_role=BINARY 'customer' AND BINARY channel=BINARY 'email' AND
      guest_email IS NOT NULL AND guest_order_id IS NOT NULL AND business_event_key IS NOT NULL)) IS FALSE) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_schema_notification_recipient_rows';
 END IF;

 -- Check that each existing definer can be preserved before any DDL is sent.
 OPEN changes;
 read_definers: LOOP
  FETCH changes INTO name_to_recreate,trigger_table,trigger_event,trigger_timing,trigger_body,
                      trigger_definer,trigger_mode,trigger_client,trigger_collation;
  IF finished THEN LEAVE read_definers; END IF;
  IF trigger_definer IS NULL OR trigger_definer NOT REGEXP '^[a-zA-Z0-9_]+@[a-zA-Z0-9_.:%-]+$'
     OR trigger_mode LIKE '%NO_BACKSLASH_ESCAPES%'
     OR trigger_client IS NULL OR trigger_collation IS NULL THEN
   SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_schema_trigger_context';
  END IF;
  IF BINARY trigger_definer<>BINARY CURRENT_USER() AND NOT EXISTS (
   SELECT 1 FROM information_schema.USER_PRIVILEGES
   WHERE GRANTEE=CONCAT(QUOTE(SUBSTRING_INDEX(CURRENT_USER(),'@',1)),'@',QUOTE(SUBSTRING_INDEX(CURRENT_USER(),'@',-1)))
    AND PRIVILEGE_TYPE IN ('SUPER','SET USER')) THEN
   SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_schema_trigger_definer_privilege';
  END IF;
 END LOOP;
 CLOSE changes;
 SET finished=FALSE;

 IF historic_orders THEN
  -- Capture all six fields by name before changing ordinals. No buyer details leave this session.
  CREATE TEMPORARY TABLE hb_139a_orders_proof (
   order_key BINARY(32) PRIMARY KEY, values_hash BINARY(32) NOT NULL
  ) ENGINE=InnoDB;
  INSERT INTO hb_139a_orders_proof
   SELECT UNHEX(SHA2(CAST(o.id AS BINARY),256)),UNHEX(SHA2(JSON_ARRAY(HEX(CAST(o.delivery_for AS BINARY)),HEX(CAST(o.recipient_email AS BINARY)),
    HEX(CAST(o.source_address_id AS BINARY)),HEX(CAST(o.address_saved_for_future AS BINARY)),
    HEX(CAST(o.cancellation_version AS BINARY)),HEX(CAST(o.delivery_rate_snapshot_json AS BINARY))),256)) FROM orders o;
  SELECT COUNT(*) INTO original_orders FROM hb_139a_orders_proof;
  ALTER TABLE orders
   MODIFY COLUMN delivery_for VARCHAR(16) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'self' AFTER updated_at,
   MODIFY COLUMN recipient_email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL AFTER delivery_for,
   MODIFY COLUMN source_address_id VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL AFTER recipient_email,
   MODIFY COLUMN address_saved_for_future BIGINT NOT NULL DEFAULT 0 AFTER source_address_id,
   MODIFY COLUMN cancellation_version BIGINT NOT NULL DEFAULT 0 AFTER current_referral_discount_paisa,
   MODIFY COLUMN delivery_rate_snapshot_json TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL AFTER cancellation_version;
  IF original_orders<>(SELECT COUNT(*) FROM orders) OR EXISTS (
   SELECT 1 FROM orders o LEFT JOIN hb_139a_orders_proof p ON p.order_key=UNHEX(SHA2(CAST(o.id AS BINARY),256))
    WHERE NOT (p.values_hash <=> UNHEX(SHA2(JSON_ARRAY(HEX(CAST(o.delivery_for AS BINARY)),HEX(CAST(o.recipient_email AS BINARY)),
    HEX(CAST(o.source_address_id AS BINARY)),HEX(CAST(o.address_saved_for_future AS BINARY)),
    HEX(CAST(o.cancellation_version AS BINARY)),HEX(CAST(o.delivery_rate_snapshot_json AS BINARY))),256)))) THEN
   SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_orders_row_values';
  END IF;
  DROP TEMPORARY TABLE hb_139a_orders_proof;
  SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(COLUMN_NAME,ORDINAL_POSITION,COLUMN_DEFAULT,
    IS_NULLABLE,DATA_TYPE,COLUMN_TYPE,CHARACTER_SET_NAME,COLLATION_NAME,EXTRA,IS_GENERATED,
    GENERATION_EXPRESSION,COLUMN_COMMENT),256) ORDER BY ORDINAL_POSITION SEPARATOR ''),256)
    INTO canonical_digest FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='orders';
  IF NOT (canonical_digest <=> '860821d81290ad9cdbec5ba30dbc402448d3de373897e30f495de30d4b8bc96d') THEN
   SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_orders_column_postcondition';
  END IF;
 ELSEIF orders_columns='7236cf555f864a15587015daa1f0fc3fc3f6446241ec7c00b2977444251e312a' THEN
  ALTER TABLE orders MODIFY COLUMN cancellation_version BIGINT NOT NULL DEFAULT 0 AFTER current_referral_discount_paisa;
 END IF;
 IF return_columns='23c93a4623383d2d6762e5897ab7a8d6cf0ffc6ab70eeca91ee5f4a758140c61' THEN
  ALTER TABLE return_requests MODIFY COLUMN original_seal_intact BIGINT NOT NULL DEFAULT 0 AFTER delivered_at_snapshot;
 END IF;
 IF notification_columns='328b6a8d61514289171881b781dd8a88a471a5f88a8d16fb7c45f3b0fc605a91' THEN
  ALTER TABLE notification_messages
   MODIFY COLUMN business_event_key LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL AFTER delivery_transport,
   MODIFY COLUMN required_permission LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL AFTER business_event_key,
   MODIFY COLUMN delivery_attempts BIGINT NOT NULL DEFAULT 0 AFTER required_permission,
   MODIFY COLUMN delivery_next_attempt_at BIGINT NOT NULL DEFAULT 0 AFTER delivery_attempts,
   MODIFY COLUMN delivery_lease_until BIGINT NOT NULL DEFAULT 0 AFTER delivery_next_attempt_at,
   MODIFY COLUMN delivery_claim_token LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL AFTER delivery_lease_until,
   MODIFY COLUMN guest_email LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL AFTER delivery_claim_token,
   MODIFY COLUMN guest_order_id LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL AFTER guest_email;
 END IF;
 IF old_guest_check THEN
  -- Both exact binary recipient triggers from position 131 have been checked.
  -- Position 140 installs the canonical CHECK after this old one is removed.
  ALTER TABLE notification_messages DROP CONSTRAINT chk_notification_guest_shape;
 END IF;

 OPEN changes;
 reorder: LOOP
  FETCH changes INTO name_to_recreate,trigger_table,trigger_event,trigger_timing,trigger_body,
                     trigger_definer,trigger_mode,trigger_client,trigger_collation;
  IF finished THEN LEAVE reorder; END IF;
  IF historic_orders AND name_to_recreate IN ('clear_closed_delivery_location','orders_promo_insert_guard',
     'orders_promo_original_immutable','orders_promo_update_guard') THEN
   -- Only these four byte-exact inputs passed the pinned group signature above.
   SET trigger_body=REPLACE(trigger_body,CONCAT(CHAR(13),CHAR(10)),CHAR(10));
   IF name_to_recreate='clear_closed_delivery_location' THEN
    SET trigger_body=REPLACE(trigger_body,'UPDATE hastabaz_marketplace.delivery_assignments SET',
                                          'UPDATE delivery_assignments SET');
   END IF;
   IF NOT (SHA2(trigger_body,256) <=> CASE name_to_recreate
     WHEN 'clear_closed_delivery_location' THEN 'f3e73d2f3cb981657d9ea1d52dc412cc1a5f31f316bc2f8a3bf12305c0c97b54'
     WHEN 'orders_promo_original_immutable' THEN '0e7046d3158d29572f0a439adbad70f3a07c78cfc86efe882e2099f89352b67d'
     ELSE 'f5071a8d45516f85d6023d541b318ec2aa44dc3f2edbb516703e3adb2e1996a3' END) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_orders_trigger_body';
   END IF;
  ELSEIF name_to_recreate='recovery_retirement_original_proof' THEN
   -- The retained body differs only by trailing spaces on individual lines.
   SET trigger_body=REGEXP_REPLACE(trigger_body,CONCAT('[',CHAR(32),CHAR(9),']+(?=',CHAR(10),'|$)'),'');
   IF SHA2(trigger_body,256)<>'c6fbe9dda961ed15f36758519aeea5e166b4c7533f250e9dfe20d39357fc6dc1' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_schema_retirement_body';
   END IF;
  ELSEIF name_to_recreate='loyalty_redemption_guard' THEN
   -- Restore the exact reviewed comment immediately above the integer bound.
   SET trigger_body=REPLACE(trigger_body,CONCAT(CHAR(10),' ',CHAR(10),' AND NEW.points DIV'),
     CONCAT(CHAR(10),' -- Division bounds the integer product before evaluating it; no floating-point financial conversion.',
       CHAR(10),' AND NEW.points DIV'));
   IF SHA2(trigger_body,256)<>'29daff6466b5ad5dd7c5a05e55037cf88d049c4ae7dab678a7b2cea400a61f23' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_schema_loyalty_body';
   END IF;
  END IF;
  SET SESSION sql_mode=trigger_mode, character_set_client=trigger_client, collation_connection=trigger_collation;
  SET statement_sql=CONCAT('CREATE OR REPLACE DEFINER=',QUOTE(SUBSTRING_INDEX(trigger_definer,'@',1)),
     '@',QUOTE(SUBSTRING_INDEX(trigger_definer,'@',-1)),' TRIGGER `',name_to_recreate,'` ',trigger_timing,' ',trigger_event,
     ' ON `',trigger_table,'` FOR EACH ROW ',trigger_body);
  EXECUTE IMMEDIATE statement_sql;
  SET SESSION sql_mode=saved_mode, character_set_client=saved_client, collation_connection=saved_collation;
 END LOOP;
 CLOSE changes;
 IF historic_orders THEN
  SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(TRIGGER_NAME,EVENT_OBJECT_TABLE,ACTION_TIMING,
    EVENT_MANIPULATION,ACTION_STATEMENT),256) ORDER BY BINARY TRIGGER_NAME SEPARATOR ''),256),
   SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(TRIGGER_NAME,ACTION_ORDER),256) ORDER BY BINARY TRIGGER_NAME SEPARATOR ''),256)
   INTO canonical_digest,canonical_order FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() AND EVENT_OBJECT_TABLE='orders';
  SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(TRIGGER_NAME,EVENT_OBJECT_TABLE,ACTION_TIMING,
     EVENT_MANIPULATION,DEFINER,SQL_MODE,CHARACTER_SET_CLIENT,COLLATION_CONNECTION),256)
     ORDER BY BINARY TRIGGER_NAME SEPARATOR ''),256) INTO observed_context
   FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE()
     AND EVENT_OBJECT_TABLE IN ('orders','managed_payouts','seller_recovery_payout_retirements',
                                'notification_messages','loyalty_redemptions');
  IF NOT (canonical_digest <=> '46e5b6cdbcecfc27de4d9cfaa8ce97de3970521e5ac3d4eb239ea764f341b4d3')
    OR NOT (canonical_order <=> '90ebc50c83cd7dd200d0802801e5ce8177b89bc7bca2eaa1301933b89bbb74e8')
    OR NOT (expected_context <=> observed_context) THEN
   SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='retained_orders_trigger_postcondition';
  END IF;
 END IF;
 SET SESSION group_concat_max_len=saved_concat;
END$$
DELIMITER ;
