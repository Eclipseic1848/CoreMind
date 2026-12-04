import { globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createMarkdownRenderer, disposeMdItInstance } from "vitepress";
import { afterAll, expect, it } from "vitest";
import { compileTemplate } from "vue/compiler-sfc";
import siteConfig from "../docs/.vitepress/config.mjs";

afterAll(() => disposeMdItInstance());

it.each([
  ["root", "/migrations/2.2-to-2.4.zh-CN", "/migrations/2.2-to-2.3.zh-CN"],
  ["en", "/en/migrations/2.2-to-2.4.en", "/en/migrations/2.2-to-2.3.en"],
] as const)("导航和指南优先提供最新升级说明 %s", (locale, current, historical) => {
  const theme = siteConfig.locales?.[locale].themeConfig;
  expect(theme?.nav).toContainEqual(expect.objectContaining({ link: current }));
  if (!theme?.sidebar || Array.isArray(theme.sidebar)) throw new Error("缺少分组侧栏");
  const guide = theme.sidebar[locale === "en" ? "/en/guide/" : "/guide/"];
  expect(guide).toEqual([
    expect.objectContaining({
      items: expect.arrayContaining([
        expect.objectContaining({ link: current }),
        expect.objectContaining({ link: historical }),
      ]),
    }),
  ]);
});

it("站点输入排除本地分析目录并保留公开页面", () => {
  const docs = mkdtempSync(path.join(tmpdir(), "coremind-docs-scope-"));
  try {
    for (const file of ["analysis/review.md", "analysis/private/notes.md", "guide/guide.md"]) {
      const destination = path.join(docs, file);
      mkdirSync(path.dirname(destination), { recursive: true });
      writeFileSync(destination, "# 正文\n", "utf8");
    }
    expect(globSync("**/*.md", { cwd: docs, exclude: siteConfig.srcExclude })).toEqual([
      path.join("guide", "guide.md"),
    ]);
  } finally {
    rmSync(docs, { recursive: true, force: true });
  }
});

it("独立知识示例的双语安装指令都沿用清单固定的 SDK", () => {
  const directory = path.resolve("examples/modules/manage-knowledge");
  const manifest = JSON.parse(
    readFileSync(path.join(directory, "direct-project/package.json"), "utf8"),
  );
  expect(manifest.dependencies["coremind-ai"]).toMatch(/^\d+\.\d+\.\d+$/u);
  for (const language of ["en", "zh-CN"]) {
    const guide = readFileSync(path.join(directory, `README.${language}.md`), "utf8");
    const install = guide.split("\n").find((line) => line.includes("direct-project/package.json"));
    expect(install).toContain("`npm install`");
    expect(install).not.toMatch(/npm install [^`]*coremind-ai/u);
  }
});

function compile(source: string) {
  return compileTemplate({
    ...siteConfig.vue?.template,
    source,
    filename: "documentation-rendering.vue",
    id: "documentation-rendering",
  });
}

it("文档配置保留主题标题的真实 Vue 插值", () => {
  const { code, errors } = compile("<a>{{ site.title }}</a>");
  expect(errors).toEqual([]);
  expect(code).toContain("_ctx.site.title");
  expect(code).not.toContain('"{{ site.title }}"');
});

it.each([
  ["正文提交占位符", "Commit: {{RELEASE_COMMIT}}", "{{RELEASE_COMMIT}}"],
  ["行内配置变量", "变量 `{{<saveAs>.text}}`", "{{<saveAs>.text}}"],
])("%s按字面保留，不作为 Vue 表达式", async (_name, markdown, literal) => {
  const renderer = await createMarkdownRenderer(path.resolve("docs"), siteConfig.markdown);
  const html = renderer.render(markdown, { relativePath: "release/notes/v1.1.0.md" });
  const { code, errors } = compile(`<main>${html}</main>`);
  expect(errors).toEqual([]);
  expect(code).toContain(literal);
  expect(code).not.toContain("_ctx.RELEASE_COMMIT");
  expect(code).not.toContain("_ctx.saveAs");
});

it("1.2 发布模板保留唯一提交占位符，并可编译双语正文", async () => {
  const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const markdown = readFileSync(path.join(repositoryRoot, "docs/release/notes/v1.2.0.md"), "utf8");
  const renderer = await createMarkdownRenderer(
    path.join(repositoryRoot, "docs"),
    siteConfig.markdown,
  );
  const html = renderer.render(markdown, { relativePath: "release/notes/v1.2.0.md" });
  const { code, errors } = compile(`<main>${html}</main>`);
  expect(errors).toEqual([]);
  expect(markdown.match(/\{\{RELEASE_COMMIT\}\}/gu)).toHaveLength(1);
  expect(code).toContain("{{RELEASE_COMMIT}}");
  expect(code).toContain("简体中文");
  expect(code).toContain("English");
  expect(code).not.toContain("_ctx.RELEASE_COMMIT");
});
