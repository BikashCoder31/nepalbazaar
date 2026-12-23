'use client';

import { FileText, Upload } from 'lucide-react';
import { useEffect, useRef, type Ref } from 'react';

export type SavedReceipt = { id: string; name: string };
export type Receipt = SavedReceipt | File;

const button = 'relative inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#D6C3A6] bg-white px-3 text-sm font-semibold focus-within:outline-2 focus-within:outline-offset-2 disabled:opacity-60 has-disabled:opacity-60';
const link = 'inline-flex min-h-11 min-w-0 items-center gap-3 font-semibold underline underline-offset-4 [overflow-wrap:anywhere]';

function ReceiptPreview({ receipt }: { receipt: Receipt }) {
  const preview = useRef<HTMLAnchorElement>(null);
  const thumbnail = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if ('id' in receipt) return;
    const url = URL.createObjectURL(receipt);
    if (preview.current) preview.current.href = url;
    if (thumbnail.current) thumbnail.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [receipt]);

  if ('id' in receipt) {
    return <a className={link} href={`/api/account/payment-files/${encodeURIComponent(receipt.id)}`} target="_blank" rel="noreferrer">
      <FileText aria-hidden="true" className="size-5 shrink-0" />{receipt.name}
    </a>;
  }
  return <a className={link} ref={preview} href="#receipt-title" target="_blank" rel="noreferrer">
    {receipt.type === 'application/pdf' ? <FileText aria-hidden="true" className="size-6 shrink-0" /> :
      // oxlint-disable-next-line next/no-img-element -- Receipt previews stay on the customer's device.
      <img ref={thumbnail} data-media-mode="contain" width={80} height={80} className="size-20 shrink-0 rounded-lg border border-[#E3D6C3] object-contain" alt="" />}
    <span>{receipt.name}</span>
  </a>;
}

export function PaymentReceipts({ files, onChange, error, onError, pickerRef, updating }: {
  files: Receipt[];
  onChange: (files: Receipt[]) => void;
  error: string;
  onError: (message: string) => void;
  pickerRef: Ref<HTMLInputElement>;
  updating: boolean;
}) {
  function picker(index?: number) {
    const label = index !== undefined ? 'Change receipt' : files.length ? 'Add another receipt' : 'Add receipt';
    return <label className={button}>
      <Upload aria-hidden="true" className="size-4 shrink-0" />
      {label}
      <input type="file" aria-label={label} aria-describedby="payment-file-types payment-file-error"
        aria-invalid={!!error} accept="application/pdf,image/jpeg,image/png"
        ref={index === undefined ? pickerRef : undefined}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          if (!file.size) return onError('This file is empty. Choose another receipt.');
          if (file.size > 5 * 1024 * 1024) return onError('This file is too big. Choose a receipt up to 5 MB.');
          if (!['application/pdf', 'image/jpeg', 'image/png'].includes(file.type))
            return onError('Choose a PDF, JPG or PNG receipt.');
          onChange(index === undefined ? [...files, file] : files.map((item, i) => i === index ? file : item));
        }} />
    </label>;
  }

  return <fieldset className="min-w-0 space-y-2 text-sm sm:col-span-2">
    <legend id="receipt-title" className="font-semibold">Receipt or screenshot (required)</legend>
    <p id="payment-file-types" className="text-[#655848]">PDF, JPG or PNG, up to 5 MB each. Show the payment, amount and date.</p>
    {files.length > 0 && <ul className="space-y-2">
      {files.map((receipt, index) => (
        <li key={index} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E3D6C3] bg-white p-3">
          <ReceiptPreview receipt={receipt} />
          <fieldset className="flex min-w-0 flex-wrap gap-2" aria-label={receipt.name}>
            {picker(index)}
            <button type="button" className={button + ' text-[#A8232E]'} onClick={() => onChange(files.filter((_, i) => i !== index))}>Remove receipt</button>
          </fieldset>
        </li>
      ))}
    </ul>}
    {files.length < 5 ? picker() : <p>You can send up to 5 receipts. Change or remove one to add another.</p>}
    <p id="payment-file-error" role="alert" className="font-semibold text-[#A8232E] empty:hidden">{error}</p>
    {error && files.length > 0 && <button type="button" className={button} onClick={() => onError('')}>Keep the receipts shown above</button>}
    {updating && <p className="text-[#655848]">Send your update to change which receipts we check. We keep earlier receipts in your payment history.</p>}
  </fieldset>;
}
