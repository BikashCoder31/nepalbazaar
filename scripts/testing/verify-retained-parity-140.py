"""Build the historical step-140 mismatch from repository DDL and fictional data."""
import argparse
import json
from pathlib import Path
import re
import runpy
import subprocess
import tempfile

BASE = Path(__file__).resolve().parent
harness = runpy.run_path(str(BASE/'verify-historical-orders-139a.py'))
ROOT, APP, DB, MODE = (harness[k] for k in ('ROOT', 'APP', 'DATABASE', 'STRICT'))
DDL = ROOT/'deployment/babal'
FK_NAMES = set("""
managed_snapshots_order_item_fk managed_snapshots_seller_fk
managed_entitlements_seller_fk managed_entitlements_snapshot_fk
managed_settlement_entitlement_fk managed_settlement_refund_fk managed_invoice_order_fk
managed_payouts_approver_fk managed_payouts_preparer_fk managed_payouts_seller_fk
parcel_cash_records_rider_fk
""".split())
TRIGGERS = set("""
promo_campaigns_no_delete promo_campaign_update_guard
promo_revisions_no_delete promo_revisions_no_update promo_revision_limits
promo_redemptions_no_delete promo_redemptions_no_update promo_redemption_consume promo_redemption_guard
""".split())


def trigger(t, body, owner=APP):
    return (f"DELIMITER $$\nCREATE OR REPLACE DEFINER=`{owner}`@`localhost` TRIGGER "
            f"{t['TRIGGER_NAME']} {t['ACTION_TIMING']} {t['EVENT_MANIPULATION']} "
            f"ON {t['EVENT_OBJECT_TABLE']} FOR EACH ROW {body}$$\nDELIMITER ;\n")


def fixture(sql, _):
    contract = json.loads((ROOT/'lib/operations/check-parity-contract.json').read_text())
    fks = {f['CONSTRAINT_NAME']: (table, f) for table, m in contract['tables'].items()
           for f in m['fks'] if f['CONSTRAINT_NAME'] in FK_NAMES}
    promo = {t['TRIGGER_NAME']: t for t in contract['triggers'] if t['TRIGGER_NAME'] in TRIGGERS}
    assert set(fks) == FK_NAMES and set(promo) == TRIGGERS
    step = (DDL/'mariadb-check-parity.sql').read_bytes()
    with tempfile.TemporaryDirectory() as temp:
        subprocess.run(['node',str(ROOT/'scripts/generate-mariadb-schema.mjs'),
                        '--output-directory='+temp], check=True, stdout=subprocess.DEVNULL)
        schema = (Path(temp)/'mariadb-schema.sql').read_bytes()
    assert schema.count(step) == 1
    sql(f"CREATE USER '{APP}'@'localhost'; GRANT ALL ON `hastabaz\\_marketplace`.* TO '{APP}'@'localhost';")
    sql(schema.split(step)[0])
    context = f"SET NAMES utf8mb4 COLLATE utf8mb4_general_ci; SET SESSION sql_mode='{MODE}';\n"

    def fk(name, rule):
        table, f = fks[name]
        ref = f"{f['REFERENCED_TABLE_NAME']}({f['REFERENCED_COLUMN_NAME']})"
        sql(f"ALTER TABLE {table} DROP FOREIGN KEY {name};"
            f"ALTER TABLE {table} ADD CONSTRAINT {name} FOREIGN KEY ({f['COLUMN_NAME']}) "
            f"REFERENCES {ref} ON DELETE {rule} ON UPDATE RESTRICT;")

    def install(name, changed=False, owner=APP, legacy=True):
        t = promo[name]
        body = t['ACTION_STATEMENT'].replace('\n','\r\n')
        if changed:
            body = body.replace('BEGIN','BEGIN ',1)
        if legacy:
            sql(f"ALTER DATABASE {DB} DEFAULT CHARACTER SET latin1 COLLATE latin1_swedish_ci;")
        sql(context+trigger(t,body,owner))
        if legacy:
            sql(f"ALTER DATABASE {DB} DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;")

    for name in fks:
        fk(name, 'RESTRICT')
    for name in promo:
        install(name)
    def state():
        return sql("""SELECT TABLE_NAME, CONSTRAINT_NAME, UPDATE_RULE, DELETE_RULE
FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() ORDER BY 1,2;
SELECT TRIGGER_NAME, SHA2(ACTION_STATEMENT,256), DEFINER, ACTION_ORDER, SQL_MODE,
CHARACTER_SET_CLIENT, COLLATION_CONNECTION, DATABASE_COLLATION
FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() ORDER BY 1;
SELECT COUNT(*) FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE();""")
    def deny(user=APP, prefix=b''):
        original = state()
        sql(context.encode()+prefix+step,user=user,expect='check_parity_')
        assert state() == original, 'Refusal changed the catalog'

    for name in fks:
        fk(name,'NO ACTION')
        deny()
        fk(name,'RESTRICT')
    for name in promo:
        install(name,changed=True)
        deny()
        install(name)
    name = 'promo_revision_limits'
    install(name,owner='root')
    deny()
    install(name,legacy=False)
    deny()
    install(name)
    deny('root')
    deny(prefix=b"START TRANSACTION; INSERT INTO promo_campaigns(id,code,created_at,updated_at) VALUES('qa','TEST',1,1);\n")
    sql(context.encode()+step,user=APP)
    canonical = state()
    sql(context.encode()+step,user=APP)
    assert state() == canonical
    actual = {}
    for n,t in promo.items():
        raw = sql("SELECT HEX(ACTION_STATEMENT),DEFINER,ACTION_ORDER,SQL_MODE,CHARACTER_SET_CLIENT,"
                  "COLLATION_CONNECTION,DATABASE_COLLATION FROM information_schema.TRIGGERS "
                  f"WHERE TRIGGER_SCHEMA=DATABASE() AND TRIGGER_NAME='{n}';").decode().strip().split('\t')
        assert raw[1:] == [APP+'@localhost','1',MODE,'utf8mb4','utf8mb4_general_ci','utf8mb4_unicode_ci']
        actual[n] = bytes.fromhex(raw[0]).decode()
        assert actual[n] == t['ACTION_STATEMENT']
    for n in fks:
        assert sql("SELECT UPDATE_RULE,DELETE_RULE FROM information_schema.REFERENTIAL_CONSTRAINTS "
                   f"WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME='{n}';") == b'RESTRICT\tNO ACTION\n'
    behavior(sql, context, promo, actual)
    print('140 passed 20 item refusals, context and nonempty refusals, canonical replay and nine trigger behaviors.')


def behavior(sql, context, promo, actual):
    # Use the installed bodies with minimal fictional order dependencies. All constraints stay on.
    sql(f"CREATE DATABASE fictional CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
        f"GRANT ALL ON fictional.* TO '{APP}'@'localhost';")
    def test(s, expect=None):
        return sql(context+'USE fictional;\n'+s,user=APP,expect=expect)
    test("""
CREATE TABLE users(id VARCHAR(191) PRIMARY KEY,status TEXT);
CREATE TABLE user_roles(user_id VARCHAR(191),role TEXT);
CREATE TABLE orders(id VARCHAR(191) PRIMARY KEY,customer_id VARCHAR(191),promo_campaign_id VARCHAR(191),
 promo_revision BIGINT,promo_discount_paisa BIGINT,item_subtotal_paisa BIGINT);
CREATE TABLE order_items(order_id VARCHAR(191),promo_discount_paisa BIGINT);
INSERT INTO users VALUES('u','active'); INSERT INTO user_roles VALUES('u','customer');
INSERT INTO orders VALUES('o','u','p',1,20,100); INSERT INTO order_items VALUES('o',20);
""" + (DDL/'mariadb-promo-codes.sql').read_text().split('ALTER TABLE orders')[0])
    for n, t in promo.items():
        test(trigger(t,actual[n]))
    test("INSERT INTO promo_campaigns(id,code,created_at,updated_at) VALUES('p','QA1',1,1);")
    test("UPDATE promo_campaigns SET code='QA2';",'promo_campaign_changed')
    test("DELETE FROM promo_campaigns;",'promo_campaigns_retained')
    def revision(n,budget):
        return (f"INSERT INTO promo_revisions VALUES('p',{n},'परीक्षण','fixed',20,NULL,NULL,0,"
                f"1,100,2,2,{budget},'u','rev{n}','test','form',1);")
    test(revision(1,100))
    test("UPDATE promo_revisions SET label='other';",'promo_revisions_immutable')
    test("DELETE FROM promo_revisions;",'promo_revisions_immutable')
    test("UPDATE promo_campaigns SET current_revision=1,status='published';")
    redeem = "INSERT INTO promo_redemptions VALUES('r','p',1,'u','o','u','qa',REPEAT('a',64),'{}',20,100,%d);"
    test(redeem % 100,'promo_unavailable')
    test(redeem % 2)
    assert test("SELECT used_count,spent_paisa FROM promo_campaigns; SELECT used_count FROM promo_customer_usage;") == b'1\t20\n1\n'
    test(revision(2,10),'promo_limits_below_consumed')
    test("UPDATE promo_redemptions SET created_at=3;",'promo_redemptions_immutable')
    test("DELETE FROM promo_redemptions;",'promo_redemptions_immutable')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--image-id',required=True)
    image = parser.parse_args().image_id
    if not re.fullmatch('sha256:[a-f0-9]{64}',image):
        parser.error('Supply the reviewed local image ID')
    harness['test_in_isolation'](image,True,fixture)
