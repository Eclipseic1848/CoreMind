import { globSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { rewriteDocumentationLink } from "../../scripts/docs-link-policy.mjs";

export const englishEntryPages = [
  "providers/README.en.md",
  "release/RC-ACCEPTANCE.en.md",
  "migrations/2.1-to-2.2.en.md",
  "migrations/2.2-to-2.3.en.md",
  "migrations/2.2-to-2.4.en.md",
  "roadmap.en.md",
];
const englishModulePattern = /^modules\/[^?#]+\.en\.md$/u;
const isMovedEnglish = (page) =>
  englishEntryPages.includes(page) || englishModulePattern.test(page);
const sourcePath = (page) =>
  page.startsWith("en/") && isMovedEnglish(page.slice(3)) ? page.slice(3) : page;

export function movedEnglishPages(docsRoot) {
  const modules = globSync("modules/**/*.en.md", { cwd: docsRoot }).map((page) =>
    page.replaceAll("\\", "/"),
  );
  return [...englishEntryPages, ...modules].sort();
}

export function localizedDocumentationLink(href, page, repositoryRoot) {
  const source = sourcePath(page);
  const moved = source !== page;
  if (!href || /^[#?]|^[a-z][a-z\d+.-]*:|^\/\//iu.test(href)) return href;
  const [target] = href.split(/[?#]/u, 1);
  const suffix = href.slice(target.length);
  const repositoryPath = path.posix.normalize(
    path.posix.join("docs", path.posix.dirname(source), target),
  );
  const targetPath = target.startsWith("/")
    ? target.slice(1)
    : repositoryPath.replace(/^docs\//u, "");
  const markdownPath = targetPath.endsWith(".md")
    ? targetPath
    : `${targetPath.replace(/\.html$/u, "")}.md`;
  if (isMovedEnglish(markdownPath)) return `/en/${targetPath}${suffix}`;
  const rewritten =
    rewriteDocumentationLink(target, moved ? source : page, repositoryRoot) + suffix;
  if (!moved || rewritten !== href || target.startsWith("/")) return rewritten;
  if (targetPath.endsWith(".md")) return `/${targetPath}${suffix}`;
  // 清单等相邻文件由仓库提供，发布站点只构建 Markdown。
  return `https://github.com/Eclipseic1848/CoreMind/blob/main/docs/${targetPath}${suffix}`;
}

export function movedEnglishSearchSections(docsRoot, file) {
  const page = path.relative(docsRoot, file).replaceAll("\\", "/");
  const source = sourcePath(page);
  if (source === page) return undefined;
  // VitePress 1.6 的本地索引默认只读取物理 Markdown。动态英文路由直接读取同一份源文档。
  const markdown = readFileSync(path.join(docsRoot, source), "utf8");
  const title = /^#\s+(.+)$/mu.exec(markdown)?.[1] ?? path.posix.basename(source, ".en.md");
  return [{ titles: [title.trim()], text: markdown, anchor: "" }];
}

export async function writeMovedEnglishRedirects(docsRoot, output, base) {
  await Promise.all(
    movedEnglishPages(docsRoot).map(async (page) => {
      const file = path.join(output, page.replace(/\.md$/u, ".html"));
      const target = encodeURI(`${base}en/${page.replace(/\.md$/u, "")}`);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(
        file,
        `<!doctype html><html lang="en-US"><head><meta charset="utf-8">
<link rel="canonical" href="${target}"><meta http-equiv="refresh" content="0; url=${target}">
<title>CoreMind documentation</title><script>location.replace(${JSON.stringify(target)} + location.search + location.hash)</script></head>
<body><a href="${target}">Open the English documentation</a></body></html>\n`,
        "utf8",
      );
    }),
  );
}
