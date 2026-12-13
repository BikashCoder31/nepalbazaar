export function ProductReviewConfirmation({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return <div className="pb-1 text-sm">
    <label className="flex min-h-11 items-center gap-3 font-semibold">
      <input type="checkbox" className="size-5 shrink-0 accent-[#14213D]" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      I reviewed all product details
    </label>
    <p className="pl-8">The cover shows this product. I checked its photos, choices, stock and prices.</p>
  </div>;
}
