import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { Approval } from './live-company-policy';

type Confirmation = Extract<
  Approval,
  { reviewSource: 'super_admin_confirmation' }
>;

// Preserve the admin's actual statement, distinct from a file issued by the
// reviewer. A retry must reproduce the same bytes even on a different server.
export async function companyConfirmationReceipt(
  approval: Confirmation,
  sellerId: string,
) {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.setTitle('Super Admin confirmation of external review');
  pdf.setCreator('Hastabazaar Super Admin');
  pdf.setCreationDate(new Date(approval.confirmedAt));
  const page = pdf.addPage([595, 842]);
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const navy = rgb(0.08, 0.14, 0.25);
  const red = rgb(0.58, 0.12, 0.16);
  const line = (
    y: number,
    text: string,
    size = 11,
    font = normal,
    color = navy,
  ) => page.drawText(text, { x: 48, y, size, font, color });
  const divider = (y: number) =>
    page.drawLine({
      start: { x: 48, y },
      end: { x: 547, y },
      thickness: 0.7,
      color: rgb(0.76, 0.8, 0.84),
    });
  const date = (ms: number) =>
    new Date(ms).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';

  line(791, 'HASTABAZAAR    /    PRIVATE COMPANY RECORD', 10, bold, red);
  divider(775);
  line(735, 'Super Admin confirmation', 23, bold);
  line(
    705,
    'Hastabazaar keeps the original external review. No copy was uploaded.',
    12,
    bold,
  );
  line(
    682,
    'This receipt records a Super Admin decision. The external reviewer did not issue it.',
  );
  line(641, 'What the Super Admin confirmed', 14, bold);
  line(
    615,
    'The Super Admin checked the completed external review and which makers qualify.',
  );
  line(
    595,
    'The review covers makers who own the goods until purchase, the transfer of risk,',
  );
  line(
    575,
    'company sales and invoices, and the 12% company and 88% maker shares.',
  );
  divider(550);

  // The complete Unicode fields and eligibility terms stay in the private
  // decision. Never truncate a reference or substitute lookalike characters.
  function field(y: number, title: string, value: string) {
    line(y, title, 10, bold);
    const fits =
      /^[ -~]+$/.test(value) && normal.widthOfTextAtSize(value, 11) <= 499;
    line(
      y - 18,
      fits ? value : 'See the full entry in the private Super Admin record.',
    );
  }
  field(521, 'Company decision ID', approval.id);
  field(472, 'Super Admin account ID', approval.confirmedBy);
  field(423, 'Confirmed on', date(approval.confirmedAt));
  field(374, 'External review issuer', approval.issuer);
  field(325, 'External review reference', approval.externalReference);
  field(276, 'Issued on', date(approval.issuedAt));
  field(
    227,
    'Review period',
    date(approval.effectiveFrom) +
      (approval.validUntil === null
        ? '   /   No expiry recorded'
        : '   to   ' + date(approval.validUntil)),
  );
  field(178, 'Shop ID', sellerId);
  divider(124);
  line(
    96,
    'Check the current approval, eligibility rules and shop status in Super Admin before use.',
    10,
  );
  line(74, 'A separate shop decision is required to turn on orders.', 10, bold);
  const bytes = await pdf.save({ useObjectStreams: false });
  return new File([Uint8Array.from(bytes)], 'Super-Admin-confirmation.pdf', {
    type: 'application/pdf',
  });
}
