import type { NextConfig } from "next";

const config: NextConfig = {
  outputFileTracingExcludes: {
    "/*": ["./data/**/*", "./.env*"],
  },
};

export default config;
