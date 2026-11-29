import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { movedEnglishPages } from "../.vitepress/module-routes.mjs";

const docsRoot = fileURLToPath(new URL("..", import.meta.url));

export default {
  paths: () =>
    movedEnglishPages(docsRoot).map((page) => ({
      params: { page: page.slice(0, -".md".length) },
      content: readFileSync(path.join(docsRoot, page), "utf8"),
    })),
};
