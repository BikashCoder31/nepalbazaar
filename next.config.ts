import type { NextConfig } from 'next';

const nextConfig = {
  output: process.env.DEPLOY_TARGET === 'babal' ? 'standalone' : undefined,
  // A sitemap must sit at or above the pages it lists. Keep the existing handlers.
  async rewrites() {
    return [
      { source: '/sitemap-0.xml', destination: '/sitemaps/0.xml' },
      { source: '/sitemap-:page([1-9][0-9]{0,5}).xml', destination: '/sitemaps/:page.xml' },
    ];
  },
  experimental: {
    serverActions: {
      bodySizeLimit: '28mb',
    },
  },
} satisfies NextConfig;

export default nextConfig;
