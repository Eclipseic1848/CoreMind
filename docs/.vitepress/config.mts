import { fileURLToPath } from "node:url";
import { type DefaultTheme, defineConfig } from "vitepress";
import { localDocsDirectory } from "../../scripts/documentation-scope.mjs";
import {
  englishEntryPages,
  localizedDocumentationLink,
  movedEnglishSearchSections,
  writeMovedEnglishRedirects,
} from "./module-routes.mjs";

const repository = "https://github.com/Eclipseic1848/CoreMind";
const repositoryRoot = fileURLToPath(new URL("../..", import.meta.url));
const docsRoot = fileURLToPath(new URL("..", import.meta.url));

export default defineConfig({
  title: "CoreMind",
  description: "配置驱动、质量内建的智能体开发框架",
  base: "/CoreMind/",
  cleanUrls: true,
  lastUpdated: true,
  srcExclude: [`${localDocsDirectory}/**`, "modules/**/*.en.md", ...englishEntryPages],
  buildEnd: ({ outDir, site }) => writeMovedEnglishRedirects(docsRoot, outDir, site.base),
  ignoreDeadLinks: [/^\.\.\//],
  markdown: {
    config(markdown) {
      // 只保护 Markdown 配置占位符，主题组件继续使用正常 Vue 插值。
      for (const rule of ["text", "code_inline"]) {
        const render = markdown.renderer.rules[rule]!;
        markdown.renderer.rules[rule] = (...args) =>
          render(...args).replaceAll("{{", "&#123;&#123;");
      }
      const originalLinkOpen = markdown.renderer.rules.link_open;
      markdown.renderer.rules.link_open = (tokens, index, options, environment, self) => {
        const token = tokens[index]!;
        const hrefIndex = token.attrIndex("href");
        if (hrefIndex >= 0) {
          const href = token.attrs?.[hrefIndex]?.[1] ?? "";
          token.attrSet(
            "href",
            localizedDocumentationLink(href, environment.relativePath ?? "", repositoryRoot),
          );
        }
        return originalLinkOpen
          ? originalLinkOpen(tokens, index, options, environment, self)
          : self.renderToken(tokens, index, options);
      };
    },
  },
  locales: {
    root: { label: "简体中文", lang: "zh-CN", themeConfig: zhTheme() },
    en: { label: "English", lang: "en-US", link: "/en/", themeConfig: enTheme() },
  },
  themeConfig: {
    logo: "/logo.svg",
    socialLinks: [{ icon: "github", link: repository }],
    search: {
      provider: "local",
      options: {
        miniSearch: { _splitIntoSections: (file) => movedEnglishSearchSections(docsRoot, file) },
      },
    },
    footer: {
      message: "Released under the MIT License.",
      copyright: "Copyright © CoreMind Contributors",
    },
  },
});

function zhTheme(): DefaultTheme.Config {
  return {
    nav: [
      { text: "快速开始", link: "/guide/01-quickstart" },
      { text: "开发指南", link: "/guide/02-configuration" },
      { text: "功能模块", link: "/modules/README.zh-CN" },
      { text: "供应商", link: "/providers/README.zh-CN" },
      { text: "发布验收", link: "/release/RC-ACCEPTANCE.zh-CN" },
      { text: "升级至 2.4", link: "/migrations/2.2-to-2.4.zh-CN" },
      { text: "路线图", link: "/roadmap.zh-CN" },
    ],
    sidebar: {
      "/guide/": [
        {
          text: "入门",
          items: [
            { text: "快速开始", link: "/guide/01-quickstart" },
            { text: "配置", link: "/guide/02-configuration" },
            { text: "Skills", link: "/guide/03-skills" },
            { text: "质量保障", link: "/guide/04-quality" },
            { text: "CLI 使用", link: "/guide/05-cli-usage" },
            { text: "五域建设与验收", link: "/guide/06-capability-construction" },
            { text: "2.2 → 2.4 升级", link: "/migrations/2.2-to-2.4.zh-CN" },
            { text: "2.4.0 发布说明", link: "/release/notes/v2.4.0" },
            { text: "2.2 → 2.3 升级", link: "/migrations/2.2-to-2.3.zh-CN" },
            { text: "2.3.0 发布说明", link: "/release/notes/v2.3.0" },
            { text: "2.1 → 2.2 升级", link: "/migrations/2.1-to-2.2.zh-CN" },
            { text: "1.4→2.0 升级", link: "/migrations/1.4-to-2.0.zh-CN" },
            { text: "2.0 发布说明", link: "/release/notes/v2.0.0" },
            { text: "历史：1.0.1→1.2 升级", link: "/migrations/1.0-to-1.2.zh-CN" },
            { text: "历史：1.2 发布说明", link: "/release/notes/v1.2.0" },
          ],
        },
      ],
    },
    outline: { label: "本页目录", level: [2, 3] },
    docFooter: { prev: "上一页", next: "下一页" },
  };
}

function enTheme(): DefaultTheme.Config {
  return {
    nav: [
      { text: "Quick Start", link: "/en/guide/01-quickstart" },
      { text: "Guides", link: "/en/guide/02-configuration" },
      { text: "Modules", link: "/en/modules/README.en" },
      { text: "Providers", link: "/en/providers/README.en" },
      { text: "Release acceptance", link: "/en/release/RC-ACCEPTANCE.en" },
      { text: "Upgrade to 2.4", link: "/en/migrations/2.2-to-2.4.en" },
      { text: "Roadmap", link: "/en/roadmap.en" },
    ],
    sidebar: {
      "/en/guide/": [
        {
          text: "Get started",
          items: [
            { text: "Quick Start", link: "/en/guide/01-quickstart" },
            { text: "Configuration", link: "/en/guide/02-configuration" },
            { text: "Skills", link: "/en/guide/03-skills" },
            { text: "Quality", link: "/en/guide/04-quality" },
            { text: "CLI", link: "/en/guide/05-cli-usage" },
            { text: "Build from the capability map", link: "/en/guide/06-capability-construction" },
            { text: "Upgrade from 2.2 to 2.4", link: "/en/migrations/2.2-to-2.4.en" },
            { text: "2.4.0 release notes", link: "/release/notes/v2.4.0" },
            { text: "Upgrade from 2.2 to 2.3", link: "/en/migrations/2.2-to-2.3.en" },
            { text: "2.3.0 release notes", link: "/release/notes/v2.3.0" },
            { text: "Upgrade from 2.1 to 2.2", link: "/en/migrations/2.1-to-2.2.en" },
            { text: "1.4→2.0 upgrade", link: "/migrations/1.4-to-2.0.en" },
            { text: "2.0 release notes", link: "/release/notes/v2.0.0" },
            { text: "Historical: 1.0.1→1.2 upgrade", link: "/migrations/1.0-to-1.2.en" },
            { text: "Historical: 1.2 release notes", link: "/release/notes/v1.2.0" },
          ],
        },
      ],
    },
    outline: { label: "On this page", level: [2, 3] },
    docFooter: { prev: "Previous", next: "Next" },
  };
}
