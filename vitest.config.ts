import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // 所有包与黄金示例共用 npm test 门禁。
    // 项目模式不会把这里的上限可靠地下传到每个独立项目；长链路项目必须在自身配置中显式声明。
    testTimeout: 15_000,
    projects: [
      "packages/*",
      "packages/coremind-runtime/vitest.input-receipt-acceptance.config.ts",
      "packages/coremind-runtime/vitest.race-matrix.config.ts",
      "packages/coremind-tools/vitest.host-shell.config.ts",
      "examples/golden/vitest.config.ts",
      "examples/coding-evals/vitest.config.ts",
      "scripts/vitest.config.ts",
      "scripts/vitest.trusted-tool-fault-matrix.config.ts",
      "scripts/vitest.phase2-baseline.config.ts",
    ],
    coverage: {
      provider: "v8",
      // 覆盖率命令用文件排除基线测试，保留以仓库根目录匹配此范围。
      include: ["packages/*/src/**/*.{ts,tsx}"],
      exclude: ["**/*.test.*", "**/dist/**"],
      reporter: ["text", "json-summary"],
      reportOnFailure: true,
    },
  },
});
