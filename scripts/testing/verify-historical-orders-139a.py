"""Exercise migration 139a using repository metadata and a fictional order."""
import argparse
import json
from pathlib import Path
import re
import secrets
import subprocess
import time

ROOT = Path(__file__).resolve().parents[2]
DATABASE = 'hastabaz_marketplace'  # The historical trigger explicitly qualifies its destination.
TABLES = ('orders', 'delivery_assignments', 'notification_messages', 'return_requests',
          'managed_payouts', 'seller_recovery_payout_retirements', 'loyalty_redemptions')
PROMO = {'orders_promo_insert_guard', 'orders_promo_update_guard', 'orders_promo_original_immutable'}
LOCATION = 'clear_closed_delivery_location'
APP = 'hastabaz_marketapp'
INVENTORY = 'order_items_require_available_inventory'
STRICT = 'STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION'
INSERT_ORDER = ['first_cod_orders_insert', 'orders_promo_insert_guard']
UPDATE_ORDER = ['first_cod_orders_update', 'orders_promo_update_guard', 'orders_promo_original_immutable',
                'orders_preserve_customer_service_fee', 'manual_order_payment_source']
AFTER_ORDER = ['queue_order_email_update', LOCATION, 'close_cancelled_order_parcels', 'wallet_cancel_restore',
               'invalidate_delivery_otp_after_destination_change']


def column_sql(c):
    definition = f"`{c['COLUMN_NAME']}` {c['COLUMN_TYPE']}"
    if c['CHARACTER_SET_NAME']:
        definition += f" CHARACTER SET {c['CHARACTER_SET_NAME']} COLLATE {c['COLLATION_NAME']}"
    if c['GENERATION_EXPRESSION']:
        return definition + f" GENERATED ALWAYS AS ({c['GENERATION_EXPRESSION']}) VIRTUAL"
    if c['IS_NULLABLE'] == 'NO':
        definition += ' NOT NULL'
    if c['COLUMN_DEFAULT'] is not None:
        definition += ' DEFAULT ' + c['COLUMN_DEFAULT']
    return definition


def old_order(columns):
    names = [c['COLUMN_NAME'] for c in columns]
    # Positions 1–26 match canonical. The remaining blocks arrived in a different sequence.
    return names[:26] + names[30:32] + [names[47], names[46]] + names[32:37] + names[26:30] + names[37:46]


def fixture(sql):
    contracts = ROOT / 'lib/operations'
    checks = json.loads((contracts/'check-parity-contract.json').read_text())
    lengths = json.loads((contracts/'text-length-parity-contract.json').read_text())
    for table in TABLES:
        entry = checks['tables'].get(table) or lengths['tables'][table]
        columns = entry['columns']
        if table == 'orders':
            by_name = {c['COLUMN_NAME']: c for c in columns}
            columns = [by_name[n] for n in old_order(columns)]
        fields = ',\n'.join(column_sql(c) for c in columns)
        sql(f'CREATE TABLE `{table}` ({fields}) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE utf8mb4_unicode_ci;')

    sql("""CREATE TABLE order_items(product_id INT,order_id VARCHAR(191),offer_reservation_id INT,
                                    quantity INT,unit_price_paisa INT,sku_snapshot VARCHAR(191));""")
    sql("""INSERT INTO orders (id,order_number,customer_email,customer_phone,status,locale,policy_version,
        shipping_address_json,item_subtotal_paisa,delivery_charge_paisa,grand_total_paisa,payment_mode,
        payment_status,created_at,updated_at,delivery_rate_snapshot_json,cancellation_version,delivery_for,
        recipient_email,source_address_id,address_saved_for_future) VALUES ('fixture','fixture','qa@example.invalid',
        '000','placed','en','fixture','{}',12500,800,13300,'cod','pending',1,2,'{}',3,'other',
        'recipient@example.invalid','fixture-address',1);""")
    triggers = [r for r in lengths['triggers'] if r['EVENT_OBJECT_TABLE'] in TABLES or r['TRIGGER_NAME'] == INVENTORY]
    def position(r):
        name = r['TRIGGER_NAME']
        for group in (INSERT_ORDER, UPDATE_ORDER, AFTER_ORDER):
            if name in group:
                return group.index(name) + 1
        return r['ACTION_ORDER']

    def install(r, owner=None, body=None, placement=''):
        name = r['TRIGGER_NAME']
        if owner is None:
            owner = 'hastabaz' if name in AFTER_ORDER or name == 'queue_order_email_insert' else APP
        if body is None:
            body = r['ACTION_STATEMENT']
            if name == LOCATION:
                body = body.replace('UPDATE delivery_assignments SET', f'UPDATE {DATABASE}.delivery_assignments SET')
            if name in PROMO or name == LOCATION:
                body = body.replace('\n', '\r\n')
        mode = 'NO_AUTO_VALUE_ON_ZERO' if name == LOCATION else STRICT
        coll = 'utf8mb4_unicode_ci' if name == LOCATION else 'utf8mb4_general_ci'
        return (f"SET SESSION sql_mode='{mode}',character_set_client='utf8mb4',collation_connection='{coll}';\n"
                f"DELIMITER $$\nCREATE OR REPLACE DEFINER=`{owner}`@`localhost` TRIGGER `{name}` "
                f"{r['ACTION_TIMING']} {r['EVENT_MANIPULATION']} ON `{r['EVENT_OBJECT_TABLE']}` "
                f"FOR EACH ROW {placement}{body}$$\nDELIMITER ;\n")

    for user in ('hastabaz', 'hastabaz_marketapp', 'fixture_operator'):
        sql(f"CREATE USER '{user}'@'localhost'; GRANT ALL ON `hastabaz\\_marketplace`.* TO '{user}'@'localhost';")
    sql(''.join(install(r) for r in sorted(triggers, key=position)))
    def reinstall(name=LOCATION, **change):
        trigger = next(t for t in triggers if t['TRIGGER_NAME'] == name)
        placement = 'FOLLOWS queue_order_email_update ' if name == LOCATION else ''
        sql(install(trigger, placement=placement, **change))
    return reinstall


def run_checks(sql, app_upgrade):
    reinstall = fixture(sql)
    migration = (ROOT/'deployment/babal/mariadb-retained-schema-convergence.sql').read_bytes()
    def catalog():
        return sql("""SELECT COLUMN_NAME,ORDINAL_POSITION FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='orders' ORDER BY ORDINAL_POSITION;
            SELECT TRIGGER_NAME,DEFINER,SQL_MODE,COLLATION_CONNECTION,CHARACTER_SET_CLIENT,ACTION_ORDER,SHA2(ACTION_STATEMENT,256)
            FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() ORDER BY BINARY TRIGGER_NAME;""")
    def deny(message, user='root'):
        before = catalog()
        sql(migration, user=user, expect=message)
        assert catalog() == before, 'Failure changed the catalog'
    origin = catalog()
    sql('ALTER TABLE orders ADD COLUMN fixture_unknown INT;')
    deny('retained_schema_orders_columns')
    sql('ALTER TABLE orders DROP COLUMN fixture_unknown;')
    original_body = sql("SELECT HEX(ACTION_STATEMENT) FROM information_schema.TRIGGERS "
                        "WHERE TRIGGER_SCHEMA=DATABASE() AND TRIGGER_NAME='clear_closed_delivery_location';")
    body = bytes.fromhex(original_body.decode()).decode()
    assert body.count(' <> ') == 1
    reinstall(body=body.replace(' <> ', ' = '))
    deny('retained_schema_trigger_definitions')
    reinstall(owner='fixture_operator')
    deny('retained_orders_owner_context')
    reinstall()
    assert catalog() == origin
    deny('retained_schema_trigger_definer_privilege', user='fixture_operator')

    def owners():
        return sql("""SELECT TRIGGER_NAME,DEFINER,SQL_MODE,CHARACTER_SET_CLIENT,COLLATION_CONNECTION
                      FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() ORDER BY BINARY TRIGGER_NAME;""")
    fields = sql("""SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
                    AND TABLE_NAME='orders' ORDER BY BINARY COLUMN_NAME;""").decode().splitlines()
    assert len(fields) == 48 and all(re.fullmatch('[a-z_]+', f) for f in fields)
    row_query = 'SELECT JSON_ARRAY('+','.join('`'+f+'`' for f in fields)+') FROM orders ORDER BY id;'
    old_owners, old_rows = owners(), sql(row_query)
    assert len(old_rows.splitlines()) == 1
    if app_upgrade:
        deny('retained_app_owner_requires_empty_orders', user=APP)
        sql("DELETE FROM orders WHERE id='fixture';")
        assert sql(row_query) == b''
        for name in ('queue_order_email_insert', INVENTORY):
            reinstall(name, owner='fixture_operator')
            deny('retained_app_owner_definers', user=APP)
            reinstall(name)
        assert owners() == old_owners
        assert sql("SELECT COUNT(*) FROM information_schema.USER_PRIVILEGES "
                   "WHERE PRIVILEGE_TYPE IN ('SUPER','SET USER');", user=APP).strip() == b'0'
        sql(migration, user=APP)
        expected = []
        for line in old_owners.decode().splitlines():
            name, owner, context = line.split('\t', 2)
            if name in AFTER_ORDER:
                assert owner == 'hastabaz@localhost'
                owner = APP + '@localhost'
            expected.append('\t'.join((name, owner, context)))
        assert owners().decode().splitlines() == expected and sql(row_query) == b''
        canonical = catalog()
        sql(migration, user=APP)
        assert catalog() == canonical and sql(row_query) == b''
        reinstall('queue_order_email_insert', owner=APP)
        deny('retained_app_owner_definers', user=APP)
        reinstall('queue_order_email_insert')
        exercise_affected_triggers(sql)
        print('139a passed empty orders under the database-only app login, exact owners, rejection cases and replay.')
        return
    sql("GRANT SET USER ON *.* TO 'fixture_operator'@'localhost';")
    sql(migration, user='fixture_operator')
    assert owners() == old_owners and sql(row_query) == old_rows
    canonical = catalog()
    assert canonical != origin
    sql(migration, user='fixture_operator')
    assert catalog() == canonical and sql(row_query) == old_rows
    print('139a passed historical orders, owner preservation, row values, four rejection cases and canonical replay.')


def exercise_affected_triggers(sql):
    # Fictional related rows let the real migrated triggers run together.
    sql("""
    CREATE TABLE shipping_jobs(id INT PRIMARY KEY,order_id VARCHAR(191),direction TEXT,status TEXT,updated_at INT);
    CREATE TABLE rider_otp_challenges(shipping_job_id INT);
    CREATE TABLE order_email_jobs(id VARCHAR(191) PRIMARY KEY,order_id VARCHAR(191),order_status TEXT,created_at INT);
    CREATE TABLE wallet_entries(id VARCHAR(191) PRIMARY KEY,user_id VARCHAR(191),order_id VARCHAR(191),
                                amount_paisa INT,platform_amount_paisa INT,kind TEXT,created_at INT);
    CREATE TABLE first_cod_reviews(order_id VARCHAR(191),status TEXT);
    CREATE TABLE order_customer_service_fees(order_id VARCHAR(191),net_paisa INT);
    CREATE TABLE manual_payment_windows(order_id VARCHAR(191),paid_at INT,closed_at INT);
    CREATE TABLE promo_revisions(campaign_id VARCHAR(191),revision INT,label TEXT);
    CREATE TABLE promo_campaigns(id VARCHAR(191),code TEXT);
    CREATE TABLE products(id INT PRIMARY KEY,seller_id VARCHAR(191),status TEXT,inventory_quantity INT);
    CREATE TABLE seller_profiles(id VARCHAR(191),user_id INT,status TEXT);
    CREATE TABLE users(id INT,status TEXT);
    CREATE TABLE seller_participation_profiles(seller_id VARCHAR(191),participation_route TEXT,application_stage TEXT,
      commercial_model TEXT,legal_seller_reference TEXT,invoice_issuer_reference TEXT,payout_beneficiary_reference TEXT,
      managed_agreement_version TEXT,managed_agreement_accepted_at INT);
    CREATE TABLE product_deletions(product_id INT);
    CREATE TABLE seller_restrictions(seller_id VARCHAR(191),mode TEXT,suspended_until BIGINT);
    CREATE TABLE product_offer_heads(product_id INT,inventory_mapped INT);
    CREATE TABLE offer_stock_reservations(id INT,offer_id INT,state TEXT,quantity INT,customer_id VARCHAR(191),snapshot_json TEXT);
    CREATE TABLE product_offer_identities(id INT,product_id INT);
    """)
    sql((ROOT/'deployment/babal/mariadb-native-order-stock-governance.sql').read_bytes(), user=APP)
    assert sql("SELECT DEFINER FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() "
               "AND TRIGGER_NAME='order_items_require_available_inventory';").strip() == b'hastabaz_marketapp@localhost'
    sql("""
    INSERT INTO orders (id,order_number,customer_id,customer_email,customer_phone,status,locale,policy_version,
      shipping_address_json,item_subtotal_paisa,delivery_charge_paisa,grand_total_paisa,payment_mode,payment_status,
      created_at,updated_at,wallet_credit_paisa)
      VALUES ('qa','qa','buyer','qa@example.invalid','000','placed','en','test','{}',100,0,100,'cod','pending',1,1,100);
    INSERT INTO delivery_assignments(order_id,method,assigned_by,updated_at,latitude,longitude,accuracy,position_at)
      VALUES ('qa','rider','staff',1,1,2,3,4);
    INSERT INTO shipping_jobs VALUES(11,'qa','outbound','assigned',1),(12,'qa','return','assigned',1),(21,'other','outbound','assigned',1);
    INSERT INTO rider_otp_challenges VALUES(11),(12),(21);
    INSERT INTO wallet_entries VALUES('partial','buyer','qa',30,-30,'refund',1);
    INSERT INTO products VALUES(1,'seller','published',1),(2,'seller','published',3);
    INSERT INTO users VALUES(9,'active');
    INSERT INTO seller_profiles VALUES('seller',9,'approved');
    INSERT INTO product_offer_heads VALUES(1,0),(2,1);
    INSERT INTO product_offer_identities VALUES(50,2);
    INSERT INTO offer_stock_reservations VALUES(60,50,'reserved',1,'buyer','{"sellingPaisa":700,"sku":"QA"}');
    INSERT INTO order_items VALUES(1,'qa',NULL,1,700,'QA'),(2,'qa',60,1,700,'QA');
    """, user=APP)
    sql("INSERT INTO order_items VALUES(1,'qa',NULL,2,700,'QA');", user=APP, expect='product_unavailable')
    sql("INSERT INTO order_items VALUES(2,'qa',60,1,699,'QA');", user=APP, expect='exact_offer_reservation_required')
    sql("""UPDATE orders SET status='cancelled',shipping_address_json='{"ward":2}',updated_at=3 WHERE id='qa';
           UPDATE orders SET updated_at=4 WHERE id='qa';""", user=APP)
    assert sql("""SELECT order_id FROM delivery_assignments WHERE latitude IS NULL AND longitude IS NULL
                      AND accuracy IS NULL AND position_at IS NULL;
                  SELECT id FROM shipping_jobs WHERE status='cancelled' AND updated_at=3;
                  SELECT shipping_job_id FROM rider_otp_challenges;
                  SELECT id,created_at FROM order_email_jobs;
                  SELECT user_id,amount_paisa,platform_amount_paisa FROM wallet_entries WHERE kind='cancellation';
                  SELECT COUNT(*) FROM order_items;""", user=APP).splitlines() == [
        b'qa', b'11', b'21', b'qa:cancelled\t3', b'buyer\t70\t-70', b'2']


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--image-id', required=True)
    image = parser.parse_args().image_id
    if not re.fullmatch('sha256:[a-f0-9]{64}', image):
        parser.error('Supply the reviewed local image ID')
    for app_upgrade in (False, True):
        test_in_isolation(image, app_upgrade)


def test_in_isolation(image, app_upgrade, checks=run_checks):
    name = 'hb-139a-test-' + secrets.token_hex(8)
    cid = subprocess.check_output(['docker','run','--rm','--detach','--pull=never','--name',name,
        '--hostname',name,'--network','none','--tmpfs','/var/lib/mysql','--tmpfs','/run/mysqld',
        '--log-driver','none','--env','MARIADB_ALLOW_EMPTY_ROOT_PASSWORD=1',image,'--skip-networking',
        '--event-scheduler=OFF','--skip-log-bin'],text=True).strip()
    assert re.fullmatch('[a-f0-9]{64}',cid)
    try:
        info = json.loads(subprocess.check_output(['docker','inspect',cid]))[0]
        assert info['Image'] == image and info['HostConfig']['NetworkMode'] == 'none'
        assert not info['HostConfig']['Binds'] and not info['NetworkSettings']['Ports']
        assert set(info['HostConfig']['Tmpfs']) == {'/var/lib/mysql','/run/mysqld'}
        def sql(statement, user='root', expect=None, database=True):
            cli = ['docker','exec','-i',cid,'mariadb','--no-defaults','--protocol=SOCKET',
                   '--batch','--raw','--skip-column-names','--binary-mode','--comments','--skip-reconnect',
                   '--user='+user]+([DATABASE] if database else [])
            predicate = f"@@hostname='{name}' AND @@skip_networking=1 AND @@event_scheduler='OFF'"
            if database:
                predicate += f" AND DATABASE()='{DATABASE}'"
            guard = ("DELIMITER $$\nBEGIN NOT ATOMIC IF NOT ("+predicate+") THEN SIGNAL SQLSTATE '45000' "
                     "SET MESSAGE_TEXT='wrong_fixture_target'; END IF; END$$\nDELIMITER ;\n").encode()
            data = statement if isinstance(statement, bytes) else statement.encode()
            result = subprocess.run(cli,input=guard+data+b'\n',capture_output=True,timeout=45)
            if expect:
                assert result.returncode and expect.encode() in result.stderr.splitlines()[-1], result.stderr[-350:]
            elif result.returncode:
                raise RuntimeError(result.stderr[-450:].decode(errors='replace'))
            return result.stdout
        until = time.monotonic()+60
        while time.monotonic() < until:
            if subprocess.check_output(['docker','exec',cid,'cat','/proc/1/comm']).strip() == b'mariadbd':
                try:
                    if sql('SELECT 1;', database=False).strip() == b'1':
                        break
                except RuntimeError:
                    pass
            time.sleep(0.3)
        else:
            raise TimeoutError('MariaDB fixture did not start')
        sql(f'CREATE DATABASE {DATABASE} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;',database=False)
        checks(sql, app_upgrade)
    finally:
        subprocess.run(['docker','stop','--time=3',cid],check=True,stdout=subprocess.DEVNULL)


if __name__ == '__main__':
    main()
