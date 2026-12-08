import type { NextConfig } from 'next';
import path from 'node:path';
const dev = process.env.NODE_ENV === 'development';
const config: NextConfig = {
  poweredByHeader: false,
  // Runtime data is provisioned on private volumes, never copied from this workstation.
  outputFileTracingExcludes:{'/*':['./.data/**/*','../../.data/**/*']},
  logging: { incomingRequests: false, serverFunctions: false, browserToTerminal: false },
  turbopack: { root: path.resolve(process.cwd(), '../..') },
  serverExternalPackages: ['pdfjs-dist', 'mammoth', 'read-excel-file'],
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: `default-src 'self'; script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'${dev ? ' ws://127.0.0.1:3004 ws://localhost:3004' : ''}; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`,
          },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'Cache-Control', value: 'private, no-store' },
        ],
      },
    ];
  },
};
export default config;
