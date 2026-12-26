import { requireCustomerPage } from '@/lib/auth/customer';
import { PasswordForm } from '@/app/forgot-password/reset/page';
export const metadata = { title: 'Choose a new password' };

export default async function ChoosePasswordPage({searchParams}: {searchParams: Promise<{return_to?:string;error?:string}>}) {
  const customer = await requireCustomerPage('/choose-password');
  return <PasswordForm searchParams={searchParams} owner={customer.userId} />;
}
