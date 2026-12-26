import type { NextConfig } from 'next';
import path from 'path';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // OAuth callbacks contain a single-use authorization code in the query.
  logging: {
    incomingRequests: { ignore: [/^\/api\/studio\/oauth\//, /^\/api\/studio\/social-contact\/callback/] },
  },
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname, '../..'),
  eslint: {
    ignoreDuringBuilds: true,
  },
  images: {
    formats: ['image/avif', 'image/webp'],
  },
};

export default nextConfig;
