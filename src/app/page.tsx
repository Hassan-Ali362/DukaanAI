import { connection } from 'next/server';
import DashboardLoader from '@/components/DashboardLoader';

export default async function Page() {
  // Render per request so a per-request CSP nonce can be applied to Next's scripts.
  await connection();
  return <DashboardLoader />;
}
