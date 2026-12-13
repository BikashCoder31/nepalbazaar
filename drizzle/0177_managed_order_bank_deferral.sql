-- Verified maker identity may establish entitlement before bank setup. Payout controls are unchanged.
DROP TRIGGER managed_live_clearance_original;
--> statement-breakpoint
CREATE TRIGGER managed_live_clearance_original BEFORE INSERT ON managed_live_clearances
WHEN NOT EXISTS(SELECT 1 FROM seller_profiles s JOIN seller_participation_profiles p ON p.seller_id=s.id JOIN seller_protected_revisions revision ON revision.seller_id=s.id LEFT JOIN seller_beneficiary_versions beneficiary ON beneficiary.seller_id=s.id AND s.payout_account_reference='BENEFICIARY:'||beneficiary.id LEFT JOIN seller_documents document ON document.id=beneficiary.document_id AND document.seller_id=s.id WHERE s.id=NEW.seller_id AND s.user_id=NEW.owner_id AND p.participation_route='managed_maker' AND p.application_stage IN('approved_for_activation','active') AND revision.identity_revision=json_extract(NEW.scope_json,'$.sources.identityRevision') AND revision.bank_revision=json_extract(NEW.scope_json,'$.sources.bankRevision') AND (
    (beneficiary.id=json_extract(NEW.scope_json,'$.sources.beneficiaryVersionId') AND beneficiary.identity_revision=revision.identity_revision AND beneficiary.verified_by<>s.user_id AND document.status='verified' AND (document.valid_until IS NULL OR document.valid_until>NEW.reviewed_at))
    OR (json_extract(NEW.scope_json,'$.sources.payeeSource')='seller_identity'
       AND json_type(NEW.scope_json,'$.sources.bankReference')='null'
       AND json_type(NEW.scope_json,'$.sources.beneficiaryVersionId')='null'
       AND trim(s.legal_name)<>''
       AND HEX(json_extract(NEW.scope_json,'$.material.beneficiaryIdentity.holder'))=HEX(s.legal_name)
       AND json_extract(NEW.scope_json,'$.material.beneficiaryIdentity.ownershipBasis')=CASE WHEN s.applicant_type='company' THEN 'same_legal_entity' ELSE 'same_person' END
       AND EXISTS (SELECT 1 FROM seller_documents proof WHERE proof.seller_id=s.id AND proof.kind='representative_identity'
           AND proof.status='verified' AND proof.reviewed_by<>s.user_id AND proof.reviewed_at<=NEW.reviewed_at
           AND (proof.valid_until IS NULL OR proof.valid_until>NEW.reviewed_at)
           AND NOT EXISTS (SELECT 1 FROM seller_documents newer WHERE newer.seller_id=s.id AND newer.kind=proof.kind
             AND newer.status='verified' AND (newer.uploaded_at>proof.uploaded_at OR (newer.uploaded_at=proof.uploaded_at AND newer.id>proof.id)))))
  ) AND json_extract(NEW.scope_json,'$.material.sellerId')=s.id AND json_extract(NEW.scope_json,'$.material.ownerId')=s.user_id)
BEGIN SELECT RAISE(ABORT,'managed_live_current_source_required'); END;
--> statement-breakpoint
DROP TRIGGER managed_live_activation_participation;
--> statement-breakpoint
CREATE TRIGGER managed_live_activation_participation BEFORE INSERT ON managed_live_activation_decisions
WHEN NOT EXISTS(SELECT 1 FROM seller_profiles s JOIN seller_participation_profiles p ON p.seller_id=s.id JOIN managed_maker_application_details accepted ON accepted.id=json_extract(NEW.source_json,'$.acceptedManagedDetailId') JOIN seller_protected_revisions revision ON revision.seller_id=s.id WHERE s.id=NEW.seller_id AND s.user_id=NEW.owner_id AND p.participation_route='managed_maker' AND p.application_stage='active' AND p.commercial_model=NEW.model AND (p.payout_beneficiary_reference=s.payout_account_reference
    OR (p.payout_beneficiary_reference IS NULL AND json_extract(NEW.source_json,'$.sources.payeeSource')='seller_identity'
       AND json_type(NEW.source_json,'$.sources.bankReference')='null'
       AND json_type(NEW.source_json,'$.sources.beneficiaryVersionId')='null')) AND p.legal_seller_reference=json_extract(accepted.agreement_snapshot_json,'$.companyAccount.entityReference') AND p.invoice_issuer_reference=p.legal_seller_reference AND accepted.seller_id=s.id AND accepted.agreement_accepted_by=s.user_id AND accepted.agreement_version=p.managed_agreement_version AND accepted.agreement_accepted_at=p.managed_agreement_accepted_at AND accepted.agreement_accepted_at<=NEW.created_at AND revision.identity_revision=json_extract(NEW.source_json,'$.sources.identityRevision') AND revision.bank_revision=json_extract(NEW.source_json,'$.sources.bankRevision'))
BEGIN SELECT RAISE(ABORT,'managed_live_current_source_required'); END;
--> statement-breakpoint
DROP TRIGGER order_items_require_eligible_seller;
--> statement-breakpoint
CREATE TRIGGER order_items_require_eligible_seller BEFORE INSERT ON order_items
WHEN NEW.product_id IS NOT NULL AND NOT EXISTS (
 SELECT 1
 FROM products p
 JOIN seller_profiles s ON s.id=p.seller_id
 JOIN users u ON u.id=s.user_id
 LEFT JOIN seller_participation_profiles participation ON participation.seller_id=s.id
 WHERE p.id=NEW.product_id
   AND p.status='published'
   AND u.status='active'
   AND (
     (s.status='approved' AND (participation.participation_route IS NULL OR participation.participation_route='registered_seller'))
     OR (
       participation.participation_route='managed_maker'
       AND participation.application_stage='active'
       AND participation.commercial_model IS NOT NULL
       AND participation.legal_seller_reference IS NOT NULL
       AND participation.invoice_issuer_reference IS NOT NULL
       AND (participation.payout_beneficiary_reference IS NOT NULL OR (
          participation.commercial_model='managed_sale_linked_percentage_v1' AND EXISTS (
            SELECT 1 FROM managed_live_activation_decisions a
            JOIN managed_live_clearances c ON c.id=a.clearance_id AND c.seller_id=a.seller_id AND c.owner_id=a.owner_id
            WHERE a.seller_id=s.id AND a.owner_id=s.user_id AND a.model=participation.commercial_model
              AND c.state='active' AND c.material_scope_digest=a.material_scope_digest
              AND NOT EXISTS(SELECT 1 FROM managed_live_activation_decisions newer WHERE newer.seller_id=s.id AND newer.revision>a.revision)
          )))
       AND participation.managed_agreement_version IS NOT NULL
       AND participation.managed_agreement_accepted_at IS NOT NULL
     )
   )
   AND NOT EXISTS (SELECT 1 FROM product_deletions d WHERE d.product_id=p.id)
   AND NOT EXISTS (
     SELECT 1 FROM seller_restrictions restriction
     WHERE restriction.seller_id=s.id AND (
       restriction.mode='disabled'
       OR (restriction.mode='suspended' AND restriction.suspended_until>CAST(strftime('%s','now') AS INTEGER)*1000)
     )
   )
)
BEGIN SELECT RAISE(ABORT, 'product_unavailable'); END;
