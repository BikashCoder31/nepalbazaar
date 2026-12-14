-- Optional upgrade after the six pricing migrations. Pause writers first.
-- Refuse to replace a missing or unrecognized guard.
DELIMITER $$
BEGIN NOT ATOMIC
  IF NOT EXISTS (SELECT 1 FROM information_schema.TRIGGERS
    WHERE TRIGGER_SCHEMA=DATABASE() AND BINARY TRIGGER_NAME='order_item_pricing_snapshot_insert'
    AND SHA2(JSON_ARRAY(TRIGGER_NAME,EVENT_OBJECT_TABLE,EVENT_MANIPULATION,ACTION_TIMING,ACTION_ORDER,
      REPLACE(ACTION_STATEMENT,CONCAT(CHAR(13),CHAR(10)),CHAR(10))),256)
    IN ('f66207ad8ebb1e558a902969ea70a41db91245f01cb6ecb3179a10bca43b62d0','358c55cdf17a4e0e190e2a61f6bb516fda185e4e90d4fd689a481e6c988dd8da')) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='unknown_pricing_insert_guard';
  END IF;
END$$
CREATE OR REPLACE TRIGGER order_item_pricing_snapshot_insert BEFORE INSERT ON order_item_pricing_snapshots FOR EACH ROW PRECEDES priced_order_acceptance_snapshot_insert
BEGIN
  DECLARE addition, customer_unit, customer_subtotal, customer_total, credit_applied, cash_payable DECIMAL(25,0);
  IF EXISTS(SELECT 1 FROM order_item_pricing_snapshots WHERE order_item_id=NEW.order_item_id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='order_item_pricing_immutable';
  END IF;
  IF NOT JSON_VALID(NEW.snapshot_json) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='order_item_pricing_mismatch';
  END IF;
  SET addition=JSON_VALUE(NEW.snapshot_json,'$.additionPaisa'),
      customer_unit=JSON_VALUE(NEW.snapshot_json,'$.customerUnitPaisa'),
      customer_subtotal=JSON_VALUE(NEW.snapshot_json,'$.customerSubtotalPaisa'),
      customer_total=JSON_VALUE(NEW.snapshot_json,'$.customerTotalPaisa'),
      credit_applied=JSON_VALUE(NEW.snapshot_json,'$.creditAppliedPaisa'),
      cash_payable=JSON_VALUE(NEW.snapshot_json,'$.cashPayablePaisa');
  IF NOT EXISTS(
    SELECT 1
    FROM order_items AS item
    JOIN orders AS purchase ON purchase.id=item.order_id
    JOIN order_item_offer_snapshots AS offer ON offer.order_item_id=item.id
      AND offer.reservation_id=item.offer_reservation_id AND offer.legacy_mapping=0
    LEFT JOIN managed_commercial_snapshots AS managed ON managed.order_item_id=item.id
    LEFT JOIN business_setting_versions AS policy ON policy.setting_key='price_addition_policy'
      AND policy.status='published' AND policy.version=(
        SELECT MAX(latest.version) FROM business_setting_versions latest
        WHERE latest.setting_key='price_addition_policy' AND latest.status='published')
    WHERE ((policy.id IS NULL AND JSON_VALUE(NEW.snapshot_json,'$.policyVersion') IS NULL) OR (
        policy.version>0 AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.policyVersion'))='INTEGER' AND JSON_VALUE(NEW.snapshot_json,'$.policyVersion')=policy.version
        AND JSON_TYPE(JSON_EXTRACT(policy.value_json,'$.enabled'))='BOOLEAN' AND JSON_VALUE(policy.value_json,'$.enabled')=1
        AND JSON_TYPE(JSON_EXTRACT(policy.value_json,'$.thresholdPaisa'))='INTEGER' AND CAST(JSON_VALUE(policy.value_json,'$.thresholdPaisa') AS DECIMAL(25,0)) BETWEEN 100 AND 100000000
        AND JSON_TYPE(JSON_EXTRACT(policy.value_json,'$.lowAdditionPaisa'))='INTEGER' AND CAST(JSON_VALUE(policy.value_json,'$.lowAdditionPaisa') AS DECIMAL(25,0)) BETWEEN 0 AND 100000000
        AND JSON_TYPE(JSON_EXTRACT(policy.value_json,'$.highAdditionPaisa'))='INTEGER' AND CAST(JSON_VALUE(policy.value_json,'$.highAdditionPaisa') AS DECIMAL(25,0)) BETWEEN 0 AND 100000000
        AND JSON_TYPE(JSON_EXTRACT(policy.value_json,'$.nonReturnableBps'))='INTEGER' AND CAST(JSON_VALUE(policy.value_json,'$.nonReturnableBps') AS DECIMAL(25,0)) BETWEEN 0 AND 10000
        AND CAST(JSON_VALUE(policy.value_json,'$.thresholdPaisa') AS DECIMAL(25,0)) % 100=0 AND CAST(JSON_VALUE(policy.value_json,'$.lowAdditionPaisa') AS DECIMAL(25,0)) % 100=0 AND CAST(JSON_VALUE(policy.value_json,'$.highAdditionPaisa') AS DECIMAL(25,0)) % 100=0))
      AND item.id=NEW.order_item_id AND BINARY item.id=BINARY NEW.order_item_id
      AND BINARY item.order_id=BINARY NEW.order_id AND item.created_at=NEW.created_at
      AND BINARY JSON_VALUE(NEW.snapshot_json,'$.ruleVersion')='variant-price-addition-v1'
      AND BINARY JSON_VALUE(NEW.snapshot_json,'$.offerId')=BINARY offer.offer_id
      AND BINARY JSON_VALUE(NEW.snapshot_json,'$.offerVersionId')=BINARY offer.version_id
      AND BINARY JSON_VALUE(NEW.snapshot_json,'$.publicVersionId')=BINARY JSON_VALUE(offer.snapshot_json,'$.publicVersionId')
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.publicVersionId'))='STRING'
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.returnEligible'))='BOOLEAN'
      AND (JSON_UNQUOTE(JSON_EXTRACT(NEW.snapshot_json,'$.returnEligible'))='true')=item.return_eligible_snapshot
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.quantity'))='INTEGER'
      AND JSON_VALUE(NEW.snapshot_json,'$.quantity')=item.quantity
      AND item.quantity BETWEEN 1 AND 1000
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.sellerBasePaisa'))='INTEGER'
      AND JSON_VALUE(NEW.snapshot_json,'$.sellerBasePaisa')=item.unit_price_paisa
      AND JSON_VALUE(offer.snapshot_json,'$.sellingPaisa')=item.unit_price_paisa
      AND item.unit_price_paisa BETWEEN 1 AND 9007199254740991
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.additionPaisa'))='INTEGER'
      AND addition BETWEEN 0 AND 9007199254740991
      AND addition=CASE
        WHEN policy.id IS NOT NULL THEN CASE
            WHEN item.return_eligible_snapshot=1 THEN CASE WHEN item.unit_price_paisa<CAST(JSON_VALUE(policy.value_json,'$.thresholdPaisa') AS DECIMAL(25,0))
              THEN CAST(JSON_VALUE(policy.value_json,'$.lowAdditionPaisa') AS DECIMAL(25,0)) ELSE CAST(JSON_VALUE(policy.value_json,'$.highAdditionPaisa') AS DECIMAL(25,0)) END
            ELSE 100 * ((item.unit_price_paisa DIV 1000000) * CAST(JSON_VALUE(policy.value_json,'$.nonReturnableBps') AS DECIMAL(25,0))
              + (((item.unit_price_paisa % 1000000) * CAST(JSON_VALUE(policy.value_json,'$.nonReturnableBps') AS DECIMAL(25,0)) + 500000) DIV 1000000))
          END
          WHEN item.return_eligible_snapshot=1 THEN CASE WHEN item.unit_price_paisa<40000 THEN 4000 ELSE 8000 END
        ELSE 100 * ((item.unit_price_paisa DIV 2000)
          + CASE WHEN item.unit_price_paisa % 2000 >= 1000 THEN 1 ELSE 0 END)
      END
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.customerUnitPaisa'))='INTEGER'
      AND customer_unit BETWEEN 1 AND 9007199254740991
      AND customer_unit=item.unit_price_paisa+addition
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.discounts.sellerFundedPaisa'))='INTEGER'
      AND JSON_VALUE(NEW.snapshot_json,'$.discounts.sellerFundedPaisa')=item.seller_discount_paisa
      AND item.seller_discount_paisa>=0
      AND item.line_total_paisa=item.unit_price_paisa*item.quantity-item.seller_discount_paisa
      AND item.line_total_paisa BETWEEN 0 AND 9007199254740991
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.discounts.platformPromoPaisa'))='INTEGER'
      AND JSON_VALUE(NEW.snapshot_json,'$.discounts.platformPromoPaisa')=item.promo_discount_paisa
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.discounts.platformReferralPaisa'))='INTEGER'
      AND JSON_VALUE(NEW.snapshot_json,'$.discounts.platformReferralPaisa')=item.referral_discount_paisa
      AND item.platform_discount_paisa=item.promo_discount_paisa+item.referral_discount_paisa
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.discounts.promoCampaignId')) IN ('STRING','NULL')
      AND (BINARY JSON_VALUE(NEW.snapshot_json,'$.discounts.promoCampaignId') <=> BINARY purchase.promo_campaign_id)
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.discounts.promoVersion')) IN ('INTEGER','NULL')
      AND (JSON_VALUE(NEW.snapshot_json,'$.discounts.promoVersion') <=> purchase.promo_revision)
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.taxPaisa'))='INTEGER'
      AND JSON_VALUE(NEW.snapshot_json,'$.taxPaisa')=item.tax_paisa AND item.tax_paisa>=0
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.customerSubtotalPaisa'))='INTEGER'
      AND customer_subtotal BETWEEN 1 AND 9007199254740991
      AND customer_subtotal=customer_unit*item.quantity
      AND item.seller_discount_paisa+item.platform_discount_paisa<=customer_subtotal
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.customerTotalPaisa'))='INTEGER'
      AND customer_total BETWEEN 0 AND 9007199254740991
      AND customer_total=customer_subtotal-item.seller_discount_paisa-item.platform_discount_paisa+item.tax_paisa
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.creditAppliedPaisa'))='INTEGER'
      AND credit_applied BETWEEN 0 AND purchase.wallet_credit_paisa
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.cashPayablePaisa'))='INTEGER'
      AND cash_payable BETWEEN 0 AND 9007199254740991
      AND cash_payable=customer_total-credit_applied
      AND BINARY JSON_VALUE(NEW.snapshot_json,'$.commission.ruleVersion')=BINARY item.commission_rule_version
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.commission.settingVersionId')) IN ('STRING','NULL')
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.commission.acceptanceId')) IN ('STRING','NULL')
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.commission.bps'))='INTEGER'
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.commission.basePaisa'))='INTEGER'
      AND JSON_VALUE(NEW.snapshot_json,'$.commission.basePaisa')=item.line_total_paisa
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.commission.amountPaisa'))='INTEGER'
      AND CAST(JSON_VALUE(NEW.snapshot_json,'$.commission.amountPaisa') AS DECIMAL(25,0)) BETWEEN 0 AND item.line_total_paisa
      AND (
        (BINARY JSON_VALUE(NEW.snapshot_json,'$.commission.kind')='registered'
          AND managed.order_item_id IS NULL
          AND BINARY JSON_VALUE(NEW.snapshot_json,'$.commission.agreementVersion')=BINARY item.seller_agreement_version
          AND JSON_VALUE(NEW.snapshot_json,'$.commission.bps')=item.commission_bps
          AND JSON_VALUE(NEW.snapshot_json,'$.commission.basePaisa')=item.commission_base_paisa
          AND JSON_VALUE(NEW.snapshot_json,'$.commission.amountPaisa')=item.commission_paisa
        ) OR
        (BINARY JSON_VALUE(NEW.snapshot_json,'$.commission.kind')='managed_sale_linked'
          AND managed.record_kind='live' AND managed.commercial_model='managed_sale_linked_percentage_v1'
          AND managed.seller_id=item.seller_id
          AND managed.product_value_paisa=item.unit_price_paisa*item.quantity
          AND managed.maker_funded_discount_paisa=item.seller_discount_paisa
          AND managed.platform_funded_discount_paisa=item.platform_discount_paisa
          AND BINARY JSON_VALUE(NEW.snapshot_json,'$.commission.agreementVersion')=BINARY managed.agreement_version
          AND (BINARY JSON_VALUE(NEW.snapshot_json,'$.commission.settingVersionId') <=> BINARY managed.terms_setting_version_id)
          AND (BINARY JSON_VALUE(NEW.snapshot_json,'$.commission.acceptanceId') <=> BINARY managed.accepted_managed_detail_id)
          AND JSON_VALUE(NEW.snapshot_json,'$.commission.bps')=managed.platform_retention_bps
          AND JSON_VALUE(NEW.snapshot_json,'$.commission.basePaisa')=managed.eligible_base_paisa
          AND JSON_VALUE(NEW.snapshot_json,'$.commission.amountPaisa')=managed.platform_retained_paisa
        )
      )
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='order_item_pricing_mismatch';
  END IF;
END$$
DELIMITER ;
