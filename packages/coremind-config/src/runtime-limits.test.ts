import { expect, it } from "vitest";
import { validateConfig } from "./validate.js";

it.each(["runTimeoutMs", "stepTimeoutMs"] as const)("%s 遵循运行时定时器范围", (field) => {
  const config = { schemaVersion: 2, name: "时间边界", agents: { main: {} } };
  for (const ms of [0, 60_000, 2_147_483_647]) {
    expect(validateConfig({ ...config, runtime: { [field]: ms } }).runtime?.[field]).toBe(ms);
  }
  expect(() => validateConfig({ ...config, runtime: { [field]: 2_147_483_648 } })).toThrow(
    new RegExp(`${field}.*2147483647`),
  );
});
