import type { NextConfig } from 'next';
import { securityHeaders } from './src/security';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  outputFileTracingIncludes: { '/api-docs': ['./docs/API.md'], '/api/docs': ['./docs/API.md'] }
};
export default nextConfig;
