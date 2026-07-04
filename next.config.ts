import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "api.nga.gov",
        pathname: "/iiif/**",
      },
    ],
  },
  // Keep the /api/search function under Vercel's 250MB limit: drop ONNX
  // runtime binaries for platforms other than linux-x64 and the browser
  // build of onnxruntime that transformers.js never uses server-side.
  outputFileTracingExcludes: {
    "/api/search": [
      "**/onnxruntime-node/bin/napi-v6/win32/**",
      "**/onnxruntime-node/bin/napi-v6/darwin/**",
      "**/onnxruntime-node/bin/napi-v6/linux/arm64/**",
      "**/onnxruntime-web/**",
    ],
  },
  // File tracing sees the .node binding but not the shared library it links
  // against at runtime; pull the whole linux-x64 bin dir in explicitly.
  // (Target the real pnpm store path, not the symlinked one, so the deploy
  // packager doesn't trip over symlinks.)
  outputFileTracingIncludes: {
    "/api/search": [
      "node_modules/.pnpm/onnxruntime-node@*/node_modules/onnxruntime-node/bin/napi-v6/linux/x64/**",
    ],
  },
}

export default nextConfig
