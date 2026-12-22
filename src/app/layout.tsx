import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'DukaanAI · Shop overview',
  description: 'DukaanAI business overview and shop management'
};
export const viewport: Viewport = { themeColor: '#f5f7f4' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
