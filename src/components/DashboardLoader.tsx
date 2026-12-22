'use client';

import dynamic from 'next/dynamic';

// The dashboard reads sessionStorage and localStorage, so it renders only in the browser.
const Dashboard = dynamic(() => import('./Dashboard'), { ssr: false });

export default function DashboardLoader() {
  return <Dashboard />;
}
