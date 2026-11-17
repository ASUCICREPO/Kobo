import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

// ADR: CSP allows 'unsafe-inline' scripts/styles | Next.js emits inline bootstrap scripts and the app styles via inline style props; nonce-based CSP needs middleware and dynamic rendering.
// connect-src covers Cognito (cognito-idp), S3 presigned uploads, and the API Gateway URL.
const apiOrigin = (() => {
  try {
    return process.env.NEXT_PUBLIC_API_URL ? new URL(process.env.NEXT_PUBLIC_API_URL).origin : "";
  } catch {
    return "";
  }
})();

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self' https://*.amazonaws.com ${apiOrigin}${isDev ? " ws:" : ""}`.trim(),
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

// Local testing only: set DEV_API_PROXY_TARGET to the API URL and point NEXT_PUBLIC_API_URL at
// http://localhost:3000/api-proxy. The deployed API only returns CORS headers for its Amplify URL,
// so a browser on localhost cannot read its responses directly. Unset in production, so no rewrite exists.
const devApiProxyTarget = process.env.DEV_API_PROXY_TARGET?.replace(/\/+$/, '');

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async rewrites() {
    return devApiProxyTarget
      ? [{ source: '/api-proxy/:path*', destination: `${devApiProxyTarget}/:path*` }]
      : [];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
