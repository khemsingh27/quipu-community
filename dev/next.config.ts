import type { NextConfig } from "next";
import path from "node:path";

const config: NextConfig = {
  outputFileTracingRoot: path.join(__dirname, ".."),
  serverExternalPackages: ["ssh2", "better-sqlite3", "pg", "mysql2"],
  devIndicators: false,
  poweredByHeader: false,
  experimental: { cpus: 2 },
};
export default config;
