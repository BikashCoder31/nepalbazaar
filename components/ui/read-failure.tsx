export function ReadFailure({ href, badLink = false }: { href: string; badLink?: boolean }) {
  return (
    <section role="alert" className="rounded-2xl border bg-card p-6">
      <h1 className="font-heading text-2xl">
        {badLink ? 'This link is incomplete. Open the first page.' : "We couldn't load this. Try again."}
      </h1>
      <a className="section-link mt-4 inline-flex min-h-12 items-center" href={href}>
        {badLink ? 'Open first page' : 'Try again'}
      </a>
    </section>
  );
}
