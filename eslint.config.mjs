import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Electron 主进程 / preload 必须是 CommonJS（sandbox 下 preload 不支持 ESM），
    // 与 Next 的 ESM 规则冲突，故整体排除；该目录由 `npm run desktop:smoke` 做行为验证。
    "desktop/**",
    // 本地工具产物
    ".tmp/**",
  ]),
]);

export default eslintConfig;
