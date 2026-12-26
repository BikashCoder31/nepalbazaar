import { redirect } from 'next/navigation';

export default function ContactRedirectPage() {
  redirect('/contact-us');
}

export const metadata = { title: 'Contact us' };
