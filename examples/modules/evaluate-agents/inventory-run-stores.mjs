import { parseArgs } from "node:util";
import { inventoryLogStores } from "./historical-capabilities.mjs";

const usage = "用法：node inventory-run-stores.mjs --store <日志目录> [--store <另一日志目录>]";
try {
  const { values } = parseArgs({
    options: { store: { type: "string", multiple: true }, help: { type: "boolean" } },
  });
  if (values.help) {
    console.log(usage);
  } else if (!values.store?.length) {
    console.error(usage);
    process.exitCode = 2;
  } else {
    console.log(JSON.stringify(await inventoryLogStores(values.store), null, 2));
  }
} catch (error) {
  console.error(`历史盘点失败（${error.code ?? "未知错误"}）`);
  process.exitCode = 1;
}
