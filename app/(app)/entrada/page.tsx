import { authWithAdmin } from '@/auth';
import { redirect } from 'next/navigation';
export default async function Entrada() {
  const s = await authWithAdmin();
  if (s?.user?.role === 'admin') redirect('/admin');
  redirect(s?.user?.role === 'coach' ? '/coach' : '/dashboard');
}
