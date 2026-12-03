// 固定来源的私有 Linux 安全后端；由构建脚本生成，请勿手工修改。

// node_modules/@anthropic-ai/sandbox-runtime/dist/utils/shell-quote.js
function quote(args) {
  return args.map((arg) => {
    if (arg === "") {
      return "''";
    }
    if (/^[A-Za-z0-9_./:@+,-][A-Za-z0-9_./:=@+,-]*$/.test(arg)) {
      return arg;
    }
    return "'" + arg.replace(/'/g, `'"'"'`) + "'";
  }).join(" ");
}

// node_modules/@anthropic-ai/sandbox-runtime/dist/utils/debug.js
function logForDebugging(message, options) {
  if (!process.env.SRT_DEBUG) {
    return;
  }
  const level = options?.level || "info";
  const prefix = "[SandboxDebug]";
  switch (level) {
    case "error":
      console.error(`${prefix} ${message}`);
      break;
    case "warn":
      console.warn(`${prefix} ${message}`);
      break;
    default:
      console.error(`${prefix} ${message}`);
  }
}

// node_modules/@anthropic-ai/sandbox-runtime/dist/utils/real-path.js
import * as fs from "node:fs";
import * as path from "node:path";
var MAX_LINKS = 40;
function textOf(ask, at) {
  const text2 = ask(at);
  if (text2.includes("\uFFFD") && !ask(at, "buffer").equals(Buffer.from(text2))) {
    throw Object.assign(new Error(`EILSEQ: illegal byte sequence, '${at}'`), {
      code: "EILSEQ"
    });
  }
  return text2;
}
function realPathOf(p) {
  if (process.platform === "win32")
    return fs.realpathSync(p);
  const from = path.isAbsolute(p) ? "" : process.cwd();
  const folded = path.resolve(from, p);
  if (!(from + p).includes("\\"))
    return textOf(fs.realpathSync.native, folded);
  const { real, notThere } = wayTo(folded);
  if (notThere !== void 0)
    throw notThere;
  return real || "/";
}
function wayTo(folded) {
  let real = "";
  let links = 0;
  const rest = folded.split("/");
  for (let name = rest.shift(); name !== void 0; name = rest.shift()) {
    if (name === "" || name === "." || name === "..") {
      try {
        fs.lstatSync(`${real}/.`);
      } catch (notThere) {
        if (notThere.code !== "EACCES") {
          throw notThere;
        }
        return { real, rest: [name, ...rest], notThere };
      }
      if (name === "..")
        real = real.slice(0, real.lastIndexOf("/"));
      continue;
    }
    const next = `${real}/${name}`;
    let isLink;
    try {
      isLink = fs.lstatSync(next).isSymbolicLink();
    } catch (notThere) {
      const { code } = notThere;
      if (code !== "ENOENT" && code !== "ENOTDIR" && code !== "EACCES") {
        throw notThere;
      }
      return { real, rest: [name, ...rest], notThere };
    }
    if (!isLink) {
      real = next;
      continue;
    }
    if (++links > MAX_LINKS) {
      throw Object.assign(new Error(`ELOOP: too many symbolic links encountered, realpath '${folded}'`), { code: "ELOOP", syscall: "realpath", path: folded });
    }
    const target = textOf(fs.readlinkSync, next);
    if (target.startsWith("/"))
      real = "";
    rest.unshift(...target.split("/"));
  }
  return { real, rest };
}

// node_modules/@anthropic-ai/sandbox-runtime/dist/utils/which.js
import { spawnSync } from "node:child_process";
function whichSync(bin) {
  if (typeof globalThis.Bun !== "undefined") {
    return globalThis.Bun.which(bin);
  }
  const result = spawnSync("which", [bin], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 1e3
  });
  if (result.status === 0 && result.stdout) {
    return result.stdout.trim();
  }
  return null;
}

// node_modules/@anthropic-ai/sandbox-runtime/dist/sandbox/linux-sandbox-utils.js
import * as fs4 from "fs";
import { spawn as spawn2, spawnSync as spawnSync2 } from "node:child_process";
import { endianness, tmpdir } from "node:os";
import path4, { join as join4 } from "node:path";

// node_modules/@anthropic-ai/sandbox-runtime/dist/utils/ripgrep.js
import { spawn } from "child_process";
import { text } from "node:stream/consumers";
async function ripGrep(args, target, abortSignal, config = { command: "rg" }) {
  const { command, args: commandArgs = [], argv0 } = config;
  const child = spawn(command, [...commandArgs, ...args, target], {
    argv0,
    signal: abortSignal,
    timeout: 1e4,
    windowsHide: true
  });
  const [stdout, stderr, code] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    new Promise((resolve4, reject) => {
      child.on("close", resolve4);
      child.on("error", reject);
    })
  ]);
  if (code === 0) {
    return stdout.trim().split("\n").filter(Boolean);
  }
  if (code === 1) {
    return [];
  }
  throw new RipgrepError(`ripgrep failed with exit code ${code}: ${stderr}`, stdout.split("\n").slice(0, -1).filter(Boolean), stderr);
}
var RipgrepError = class extends Error {
  constructor(message, listed, stderr) {
    super(message);
    this.listed = listed;
    this.stderr = stderr;
    this.name = "RipgrepError";
  }
};

// node_modules/@anthropic-ai/sandbox-runtime/dist/sandbox/java-proxy-agent.js
import { dirname as dirname2, join as join2 } from "node:path";

// node_modules/@anthropic-ai/sandbox-runtime/dist/sandbox/generate-seccomp-filter.js
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as fs2 from "node:fs";
import { exec, execSync } from "node:child_process";
import { homedir } from "node:os";
var applySeccompPathCache = /* @__PURE__ */ new Map();
var cachedGlobalNpmPaths = null;
var NPM_ROOT_COMMAND = "npm root -g";
var NPM_ROOT_TIMEOUT_MS = 5e3;
function getGlobalNpmPaths() {
  if (cachedGlobalNpmPaths)
    return cachedGlobalNpmPaths;
  let npmRoot;
  try {
    npmRoot = execSync(NPM_ROOT_COMMAND, {
      encoding: "utf8",
      timeout: NPM_ROOT_TIMEOUT_MS,
      stdio: ["pipe", "pipe", "ignore"]
    });
  } catch {
  }
  cachedGlobalNpmPaths = buildGlobalNpmPaths(npmRoot);
  return cachedGlobalNpmPaths;
}
function buildGlobalNpmPaths(npmRootOutput) {
  const paths = [];
  const npmRoot = npmRootOutput?.trim();
  if (npmRoot) {
    paths.push(join(npmRoot, "@anthropic-ai", "sandbox-runtime"));
  }
  const home = homedir();
  paths.push(
    // npm global (Linux/macOS)
    join("/usr", "lib", "node_modules", "@anthropic-ai", "sandbox-runtime"),
    join("/usr", "local", "lib", "node_modules", "@anthropic-ai", "sandbox-runtime"),
    // npm global with prefix (common on macOS with homebrew)
    join("/opt", "homebrew", "lib", "node_modules", "@anthropic-ai", "sandbox-runtime"),
    // User-local npm global
    join(home, ".npm", "lib", "node_modules", "@anthropic-ai", "sandbox-runtime"),
    join(home, ".npm-global", "lib", "node_modules", "@anthropic-ai", "sandbox-runtime")
  );
  return paths;
}
function getVendorArchitecture() {
  const arch = process.arch;
  switch (arch) {
    case "x64":
      return "x64";
    case "arm64":
      return "arm64";
    case "ia32":
      logForDebugging(`[SeccompFilter] 32-bit x86 (ia32) is not currently supported due to missing socketcall() syscall blocking. The current seccomp filter only blocks socket(AF_UNIX, ...), but on 32-bit x86, socketcall() can be used to bypass this.`, { level: "error" });
      return null;
    default:
      logForDebugging(`[SeccompFilter] Unsupported architecture: ${arch}. Only x64 and arm64 are supported.`);
      return null;
  }
}
function getLocalSeccompPaths(filename) {
  const arch = getVendorArchitecture();
  if (!arch)
    return [];
  const baseDir = dirname(fileURLToPath(import.meta.url));
  const relativePath = join("vendor", "seccomp", arch, filename);
  return [
    join(baseDir, relativePath),
    // bundled: same directory as bundle (e.g., when bundled into claude-cli)
    join(baseDir, "..", "..", relativePath),
    // package root: vendor/seccomp/...
    join(baseDir, "..", relativePath)
    // dist: dist/vendor/seccomp/...
  ];
}
function getApplySeccompBinaryPath(seccompBinaryPath) {
  const cacheKey = seccompBinaryPath ?? "";
  if (applySeccompPathCache.has(cacheKey)) {
    return applySeccompPathCache.get(cacheKey);
  }
  const local = findLocalApplySeccompPath(seccompBinaryPath);
  const result = local !== void 0 ? local : findGlobalApplySeccompPath(getGlobalNpmPaths());
  applySeccompPathCache.set(cacheKey, result);
  return result;
}
function findLocalApplySeccompPath(seccompBinaryPath) {
  if (seccompBinaryPath) {
    if (fs2.existsSync(seccompBinaryPath)) {
      logForDebugging(`[SeccompFilter] Using apply-seccomp binary from explicit path: ${seccompBinaryPath}`);
      return seccompBinaryPath;
    }
    logForDebugging(`[SeccompFilter] Explicit path provided but file not found: ${seccompBinaryPath}`);
  }
  const arch = getVendorArchitecture();
  if (!arch) {
    logForDebugging(`[SeccompFilter] Cannot find apply-seccomp binary: unsupported architecture ${process.arch}`);
    return null;
  }
  logForDebugging(`[SeccompFilter] Looking for apply-seccomp binary for architecture: ${arch}`);
  for (const binaryPath of getLocalSeccompPaths("apply-seccomp")) {
    if (fs2.existsSync(binaryPath)) {
      logForDebugging(`[SeccompFilter] Found apply-seccomp binary: ${binaryPath} (${arch})`);
      return binaryPath;
    }
  }
  return void 0;
}
function findGlobalApplySeccompPath(globalBases) {
  const arch = getVendorArchitecture();
  if (!arch)
    return null;
  for (const globalBase of globalBases) {
    const binaryPath = join(globalBase, "vendor", "seccomp", arch, "apply-seccomp");
    if (fs2.existsSync(binaryPath)) {
      logForDebugging(`[SeccompFilter] Found apply-seccomp binary in global install: ${binaryPath} (${arch})`);
      return binaryPath;
    }
  }
  logForDebugging(`[SeccompFilter] apply-seccomp binary not found in any expected location (${arch})`);
  return null;
}

// node_modules/@anthropic-ai/sandbox-runtime/dist/sandbox/java-proxy-agent.js
var JAVA_PROXY_AGENT_JAR_NAME = "srt-proxy-agent.jar";
var JAR_REL_PATH = join2("vendor", "java-proxy-agent", JAVA_PROXY_AGENT_JAR_NAME);
function buildJavaToolOptions(opts) {
  const denied = (opts.unsetEnvVars ?? []).includes("JAVA_TOOL_OPTIONS");
  const inherited = denied ? "" : opts.inherited ?? "";
  const parts = [];
  if (opts.agentJarPath) {
    parts.push(javaAgentFlag(opts.agentJarPath));
  }
  if (inherited)
    parts.push(inherited);
  for (const flag of opts.flags ?? []) {
    if (!inherited.includes(flag) && !parts.includes(flag))
      parts.push(flag);
  }
  return parts.length > 0 ? parts.join(" ") : void 0;
}
function javaAgentFlag(jarPath) {
  const flag = `-javaagent:${jarPath}`;
  return /\s/.test(jarPath) ? `"${flag}"` : flag;
}

// node_modules/@anthropic-ai/sandbox-runtime/dist/sandbox/path-entries.js
import * as fs3 from "node:fs";
import * as path3 from "node:path";

// node_modules/@anthropic-ai/sandbox-runtime/dist/utils/platform.js
function getPlatform() {
  switch (process.platform) {
    case "darwin":
      return "macos";
    case "linux":
      return "linux";
    case "win32":
      return "windows";
    default:
      return "unknown";
  }
}

// node_modules/@anthropic-ai/sandbox-runtime/dist/sandbox/sandbox-utils.js
import { homedir as homedir2 } from "os";
import * as path2 from "path";

// node_modules/@anthropic-ai/sandbox-runtime/dist/sandbox/glob-pattern.js
var GlobTokenKind;
(function(GlobTokenKind2) {
  GlobTokenKind2["Text"] = "text";
  GlobTokenKind2["Separator"] = "separator";
  GlobTokenKind2["AnyChar"] = "anyChar";
  GlobTokenKind2["Star"] = "star";
  GlobTokenKind2["Globstar"] = "globstar";
  GlobTokenKind2["GlobstarSlash"] = "globstarSlash";
  GlobTokenKind2["Set"] = "set";
})(GlobTokenKind || (GlobTokenKind = {}));
function setRanges(members) {
  if (members === "")
    return void 0;
  const ranges = [];
  for (let i = 0; i < members.length; i++) {
    const isRange = members[i + 1] === "-" && i + 2 < members.length;
    const from = members.charCodeAt(i);
    if (isRange)
      i += 2;
    const to = members.charCodeAt(i);
    if (to < from)
      return void 0;
    ranges.push([from, to]);
  }
  return ranges;
}
var SEPARATOR = "/".charCodeAt(0);
function parseGlob(pattern) {
  const tokens = [];
  let textStart = 0;
  const endText = (at) => {
    if (textStart < at) {
      const text2 = pattern.slice(textStart, at);
      tokens.push({ kind: GlobTokenKind.Text, text: text2 });
    }
  };
  const addWildcard = (kind) => {
    const { Star, Globstar, GlobstarSlash } = GlobTokenKind;
    const kindAt = (fromEnd) => tokens[tokens.length - fromEnd]?.kind;
    if (kindAt(1) === Globstar || kindAt(1) === kind)
      return;
    const isGlobstar = kind === Globstar || kindAt(2) === kind && (kindAt(1) === Star || kindAt(1) === GlobstarSlash);
    if (!isGlobstar) {
      tokens.push({ kind });
      return;
    }
    while (kindAt(1) === Star || kindAt(1) === GlobstarSlash)
      tokens.pop();
    tokens.push({ kind: Globstar });
  };
  let bracketsAreTextUntil = 0;
  const noSets = [];
  let i = 0;
  while (i < pattern.length) {
    switch (pattern[i]) {
      case "/":
        endText(i);
        tokens.push({ kind: GlobTokenKind.Separator });
        textStart = ++i;
        break;
      case "?":
        endText(i);
        tokens.push({ kind: GlobTokenKind.AnyChar });
        textStart = ++i;
        break;
      case "*": {
        endText(i);
        const start = i;
        while (pattern[i] === "*")
          i++;
        const withSeparator = i - start >= 2 && pattern[i] === "/";
        const rest = i - start - (withSeparator ? 2 : 0);
        if (rest >= 2)
          addWildcard(GlobTokenKind.Globstar);
        if (rest === 1)
          addWildcard(GlobTokenKind.Star);
        if (withSeparator)
          addWildcard(GlobTokenKind.GlobstarSlash);
        textStart = withSeparator ? ++i : i;
        break;
      }
      case "[": {
        if (i < bracketsAreTextUntil) {
          i++;
          break;
        }
        const close = pattern.indexOf("]", i + 1);
        if (close === -1) {
          noSets.push(pattern.slice(i));
          bracketsAreTextUntil = pattern.length;
          i++;
          break;
        }
        const members = pattern.slice(i + 1, close);
        const ranges = setRanges(members);
        if (ranges === void 0) {
          noSets.push(`[${members}]`);
          bracketsAreTextUntil = close + 1;
          i++;
          break;
        }
        endText(i);
        tokens.push({
          kind: GlobTokenKind.Set,
          members,
          matchesSeparator: ranges.some(([from, to]) => from <= SEPARATOR && SEPARATOR <= to)
        });
        textStart = i = close + 1;
        break;
      }
      default:
        i++;
    }
  }
  endText(i);
  if (noSets.length > 0) {
    logForDebugging(`[Sandbox] The brackets in ${noSets.join(", ")} spell no set of characters, so they are read as text: ${pattern}`, { level: "warn" });
  }
  return tokens;
}
function escapeRegexLiteral(text2) {
  return text2.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function globTokenToRegex(token) {
  switch (token.kind) {
    case GlobTokenKind.Text:
      return escapeRegexLiteral(token.text);
    case GlobTokenKind.Separator:
      return "/";
    case GlobTokenKind.AnyChar:
      return "[^/]";
    case GlobTokenKind.Star:
      return "[^/]*";
    case GlobTokenKind.Globstar:
      return ".*";
    case GlobTokenKind.GlobstarSlash:
      return "(.*/)?";
    case GlobTokenKind.Set:
      return `[${token.members.replace(/[.^$+{}()|\\]/g, "\\$&")}]`;
  }
}
function globToRegex(globPattern) {
  return `^${parseGlob(globPattern).map(globTokenToRegex).join("")}$`;
}
function denyGlobRegex(normalizedGlob) {
  return globToRegex(normalizedGlob).slice(0, -1) + "(/.*)?$";
}

// node_modules/@anthropic-ai/sandbox-runtime/dist/sandbox/sandbox-utils.js
var DANGEROUS_FILES = [
  ".gitconfig",
  ".gitmodules",
  ".bashrc",
  ".bash_profile",
  ".zshrc",
  ".zprofile",
  ".profile",
  ".ripgreprc",
  ".mcp.json"
];
var DANGEROUS_DIRECTORIES = [".git", ".vscode", ".idea"];
function getDangerousDirectories() {
  return [
    ...DANGEROUS_DIRECTORIES.filter((d) => d !== ".git"),
    ".claude/commands",
    ".claude/agents"
  ];
}
function normalizeCaseForComparison(pathStr) {
  return pathStr.toLowerCase();
}
function isAtOrUnder(p, dir) {
  return p === dir || p.startsWith(dir === "/" ? "/" : dir + "/");
}
function isStrictlyUnder(p, dir) {
  return p !== dir && isAtOrUnder(p, dir);
}
function* properAncestors(absolutePath) {
  for (let slash = absolutePath.lastIndexOf("/"); slash > 0; slash = absolutePath.lastIndexOf("/", slash - 1)) {
    yield absolutePath.slice(0, slash);
  }
  if (absolutePath !== "/")
    yield "/";
}
function nameLocation(p, canonicalOf) {
  if (p === "/")
    return p;
  const parent = canonicalOf(path2.dirname(p));
  return `${parent === "/" ? "" : parent}/${path2.basename(p)}`;
}
function workingDirectory() {
  try {
    return process.cwd();
  } catch {
    return void 0;
  }
}
function isAbsenceErrno(err) {
  const code = err?.code;
  return code === "ENOENT" || code === "ENOTDIR" || code === "ELOOP" || code === "ENAMETOOLONG";
}
function containsGlobChars(pathPattern) {
  return pathPattern.includes("*") || pathPattern.includes("?") || pathPattern.includes("[") || pathPattern.includes("]");
}
function containsGlobCharsWin(p) {
  return p.includes("*") || p.includes("?");
}
function containsGlobCharsForPlatform(p) {
  return getPlatform() === "windows" ? containsGlobCharsWin(p) : containsGlobChars(p);
}
function markedLiteralPath(entry) {
  const candidate = entry;
  if (candidate === null || typeof candidate !== "object" || typeof candidate.path !== "string" || candidate.path === "" || candidate.literal !== true) {
    throw new TypeError(`A filesystem path entry must be a path, or { path, literal: true }; got ${JSON.stringify(entry) ?? String(entry)}`);
  }
  return candidate.path;
}
function stripExtendedPathPrefix(p) {
  if (/^\\\\\?\\unc\\/i.test(p))
    return "\\\\" + p.slice(8);
  if (p.startsWith("\\\\?\\"))
    return p.slice(4);
  return p;
}
function isUncPath(p) {
  const ns = path2.win32.toNamespacedPath(p);
  return /^[\\/]{2}[?.][\\/]unc[\\/]/i.test(ns);
}
function removeTrailingGlobSuffix(pathPattern) {
  const stripped = pathPattern.replace(/\/\*\*$/, "");
  return stripped || "/";
}
function isSymlinkOutsideBoundary(originalPath, resolvedPath) {
  const normalizedOriginal = path2.normalize(originalPath);
  const normalizedResolved = path2.normalize(resolvedPath);
  if (normalizedResolved === normalizedOriginal) {
    return false;
  }
  if (normalizedOriginal.startsWith("/tmp/") && normalizedResolved === "/private" + normalizedOriginal) {
    return false;
  }
  if (normalizedOriginal.startsWith("/var/") && normalizedResolved === "/private" + normalizedOriginal) {
    return false;
  }
  if (normalizedResolved === "/") {
    return true;
  }
  const resolvedParts = normalizedResolved.split("/").filter(Boolean);
  if (resolvedParts.length <= 1) {
    return true;
  }
  if (normalizedOriginal.startsWith(normalizedResolved + "/")) {
    return true;
  }
  let canonicalOriginal = normalizedOriginal;
  if (normalizedOriginal.startsWith("/tmp/")) {
    canonicalOriginal = "/private" + normalizedOriginal;
  } else if (normalizedOriginal.startsWith("/var/")) {
    canonicalOriginal = "/private" + normalizedOriginal;
  }
  if (canonicalOriginal !== normalizedOriginal && canonicalOriginal.startsWith(normalizedResolved + "/")) {
    return true;
  }
  const resolvedStartsWithOriginal = normalizedResolved.startsWith(normalizedOriginal + "/");
  const resolvedStartsWithCanonical = canonicalOriginal !== normalizedOriginal && normalizedResolved.startsWith(canonicalOriginal + "/");
  const resolvedIsCanonical = canonicalOriginal !== normalizedOriginal && normalizedResolved === canonicalOriginal;
  if (!resolvedIsCanonical && !resolvedStartsWithOriginal && !resolvedStartsWithCanonical) {
    return true;
  }
  return false;
}
function expandTilde(p) {
  if (p === "~")
    return homedir2();
  if (p.startsWith("~/") || process.platform === "win32" && p.startsWith("~\\")) {
    return homedir2() + p.slice(1);
  }
  return p;
}
function expandWindowsEnvRefs(p) {
  const home = homedir2();
  const drive = /^[A-Za-z]:/.test(home) ? home.slice(0, 2) : "";
  const homePath = drive ? home.slice(2) : home;
  return p.replace(/%USERPROFILE%/gi, home).replace(/%HOMEDRIVE%/gi, drive).replace(/%HOMEPATH%/gi, homePath);
}
function collapseInteriorSpellings(pathPattern) {
  return pathPattern.replace(/\/{2,}/g, "/").replace(/\/\.(?=\/)/g, "");
}
function warnIfParentRefUnfolded(normalizedPath) {
  if (getPlatform() !== "windows" && /(?:^|\/)\.\.(?:\/|$)/.test(normalizedPath)) {
    logForDebugging(`[Sandbox] "${normalizedPath}" could not be resolved and still contains a ".." component, so a rule spelled this way may not match.`, { level: "warn" });
  }
  return normalizedPath;
}
function normalizePathForSandbox(pathPattern, opts) {
  const isGlobSpelling = (p) => !opts?.literal && containsGlobCharsForPlatform(p);
  if (getPlatform() === "windows") {
    pathPattern = stripExtendedPathPrefix(expandWindowsEnvRefs(pathPattern));
    if (/^[a-z]:/.test(pathPattern)) {
      pathPattern = pathPattern[0].toUpperCase() + pathPattern.slice(1);
    }
    if (isUncPath(pathPattern) && !isGlobSpelling(pathPattern)) {
      return path2.win32.normalize(pathPattern);
    }
  }
  if (getPlatform() !== "windows" && pathPattern.endsWith("/") && !isGlobSpelling(pathPattern)) {
    pathPattern = pathPattern.replace(/\/+$/, "") || "/";
  }
  let normalizedPath = expandTilde(pathPattern);
  if (normalizedPath === pathPattern && !path2.isAbsolute(pathPattern)) {
    normalizedPath = path2.resolve(process.cwd(), pathPattern);
  }
  if (getPlatform() !== "windows") {
    normalizedPath = collapseInteriorSpellings(normalizedPath);
  }
  if (isGlobSpelling(normalizedPath)) {
    const splitRe = getPlatform() === "windows" ? /[*?]/ : /[*?[\]]/;
    const staticPrefix = normalizedPath.split(splitRe)[0];
    if (staticPrefix && staticPrefix !== "/") {
      const baseDir = staticPrefix.endsWith("/") ? staticPrefix.slice(0, -1) : path2.dirname(staticPrefix);
      try {
        const resolvedBaseDir = realPathOf(baseDir);
        if (!isSymlinkOutsideBoundary(baseDir, resolvedBaseDir)) {
          const patternSuffix = normalizedPath.slice(baseDir.length);
          return warnIfParentRefUnfolded(resolvedBaseDir + patternSuffix);
        }
      } catch {
      }
    }
    return warnIfParentRefUnfolded(normalizedPath);
  }
  if (getPlatform() !== "windows" && normalizedPath !== "") {
    normalizedPath = normalizedPath.replace(/\/\.$/, "").replace(/\/+$/, "") || "/";
  }
  try {
    const resolvedPath = realPathOf(normalizedPath);
    if (!isSymlinkOutsideBoundary(normalizedPath, resolvedPath)) {
      normalizedPath = resolvedPath;
    }
  } catch {
  }
  return warnIfParentRefUnfolded(normalizedPath);
}
var SANDBOX_OWN_WRITE_PATHS = [
  "/dev/stdout",
  "/dev/stderr",
  "/dev/null",
  "/dev/tty",
  "/dev/dtracehelper",
  "/dev/autofs_nowait",
  "/tmp/claude",
  "/private/tmp/claude"
];
var HOME_CONVENIENCE_WRITE_DIRS = [
  ".npm/_logs",
  ".claude/debug"
];
function getDefaultWritePaths(readRules) {
  const home = homedir2();
  const keptDirs = !readRules || readRules.denyRead.length === 0 ? HOME_CONVENIENCE_WRITE_DIRS : homeDirsNotReadDenied(home, readRules.denyRead, readRules.allowRead);
  return [
    ...SANDBOX_OWN_WRITE_PATHS,
    ...keptDirs.map((rel) => path2.join(home, rel))
  ];
}
function homeDirsNotReadDenied(home, denyRead, allowRead = []) {
  const homes = [
    .../* @__PURE__ */ new Set([home, normalizePathForSandbox(home, { literal: true })])
  ];
  const denies = denyRead.map((entry) => readRuleCovers(entry));
  const reopened = allowRead.flatMap((entry) => {
    if (typeof entry !== "string")
      return [markedLiteralPath(entry)];
    const stripped = removeTrailingGlobSuffix(entry);
    return containsGlobCharsForPlatform(stripped) ? [] : [stripped];
  }).map((entry) => normalizePathForSandbox(entry, { literal: true }));
  return HOME_CONVENIENCE_WRITE_DIRS.filter((rel) => {
    const spellings = homes.map((h) => path2.join(h, rel));
    return !denies.some((denyCovers) => spellings.some(denyCovers) && !reopened.some((allow) => denyCovers(allow) && spellings.some((s) => isAtOrUnder(s, allow))));
  });
}
function readRuleCovers(entry) {
  if (typeof entry !== "string") {
    const rule2 = normalizePathForSandbox(markedLiteralPath(entry), {
      literal: true
    });
    return (p) => isAtOrUnder(p, rule2);
  }
  const stripped = removeTrailingGlobSuffix(entry);
  if (containsGlobCharsForPlatform(stripped)) {
    const regex = compiledDenyGlob(normalizePathForSandbox(stripped));
    return regex === null ? () => true : (p) => regex.test(p);
  }
  const rule = normalizePathForSandbox(stripped, { literal: true });
  return (p) => isAtOrUnder(p, rule);
}
function compiledDenyGlob(normalizedGlob) {
  let regex = compiledDenyGlobs.get(normalizedGlob);
  if (regex === void 0) {
    try {
      regex = new RegExp(denyGlobRegex(normalizedGlob));
      regex.test("");
    } catch {
      regex = null;
    }
    compiledDenyGlobChars += normalizedGlob.length;
    if (compiledDenyGlobChars > MAX_COMPILED_DENY_GLOB_CHARS) {
      compiledDenyGlobs.clear();
      compiledDenyGlobChars = normalizedGlob.length;
    }
    compiledDenyGlobs.set(normalizedGlob, regex);
  }
  return regex;
}
var compiledDenyGlobs = /* @__PURE__ */ new Map();
var compiledDenyGlobChars = 0;
var MAX_COMPILED_DENY_GLOB_CHARS = 1 << 20;
var CA_TRUST_VARS = [
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "CURL_CA_BUNDLE",
  "REQUESTS_CA_BUNDLE",
  "PIP_CERT",
  "GIT_SSL_CAINFO",
  "AWS_CA_BUNDLE",
  "CARGO_HTTP_CAINFO",
  "DENO_CERT",
  // gcloud ignores SSL_CERT_FILE/REQUESTS_CA_BUNDLE; this is its dedicated
  // override (maps to core/custom_ca_certs_file).
  "CLOUDSDK_CORE_CUSTOM_CA_CERTS_FILE",
  // Nix-built binaries are patched to read this instead of SSL_CERT_FILE, and
  // it's typically pre-set to the Nix system bundle in the parent env, so we
  // must override it explicitly.
  "NIX_SSL_CERT_FILE"
];
function generateProxyEnvVars(httpProxyPort, socksProxyPort, caCertPath, proxyAuthToken, skipTmpdir, encodedCommand) {
  const userRaw = proxyUsernameFor(encodedCommand);
  const userPct = userRaw === PROXY_AUTH_USER ? userRaw : encodeURIComponent(userRaw);
  const auth = proxyAuthToken ? `${userPct}:${proxyAuthToken}@` : "";
  const envVars = [`SANDBOX_RUNTIME=1`];
  if (!skipTmpdir) {
    const tmpdir2 = process.env.CLAUDE_CODE_TMPDIR || process.env.CLAUDE_TMPDIR || "/tmp/claude";
    envVars.push(`TMPDIR=${tmpdir2}`);
  }
  if (caCertPath) {
    for (const v of CA_TRUST_VARS) {
      envVars.push(`${v}=${caCertPath}`);
    }
  }
  if (!httpProxyPort && !socksProxyPort) {
    return envVars;
  }
  const noProxyAddresses = [
    "localhost",
    "127.0.0.1",
    "::1",
    "169.254.0.0/16",
    // Link-local
    "10.0.0.0/8",
    // Private network
    "172.16.0.0/12",
    // Private network
    "192.168.0.0/16"
    // Private network
  ].join(",");
  envVars.push(`NO_PROXY=${noProxyAddresses}`);
  envVars.push(`no_proxy=${noProxyAddresses}`);
  if (httpProxyPort) {
    envVars.push(`HTTP_PROXY=http://${auth}localhost:${httpProxyPort}`);
    envVars.push(`HTTPS_PROXY=http://${auth}localhost:${httpProxyPort}`);
    envVars.push(`http_proxy=http://${auth}localhost:${httpProxyPort}`);
    envVars.push(`https_proxy=http://${auth}localhost:${httpProxyPort}`);
    if (proxyAuthToken) {
      envVars.push(`GIT_CONFIG_PARAMETERS='http.proxyAuthMethod=basic'`);
    }
  }
  const connectProxyUrl = httpProxyPort ? `http://${auth}localhost:${httpProxyPort}` : `socks5h://${auth}localhost:${socksProxyPort}`;
  envVars.push(`ALL_PROXY=${connectProxyUrl}`);
  envVars.push(`all_proxy=${connectProxyUrl}`);
  envVars.push(`GRPC_PROXY=${connectProxyUrl}`);
  envVars.push(`grpc_proxy=${connectProxyUrl}`);
  if (socksProxyPort) {
    const sshMuxOverride = "-o ControlMaster=no -o ControlPath=none";
    const platform = getPlatform();
    if (platform === "macos" && proxyAuthToken && httpProxyPort === socksProxyPort) {
      const basic = Buffer.from(`${userRaw}:${proxyAuthToken}`);
      envVars.push(`SRT_SSH_PROXY_COMMAND=${sshConnectScript(socksProxyPort, basic.toString("base64"))}`, `GIT_SSH_COMMAND=ssh ${sshMuxOverride} -o ProxyCommand="/bin/sh -c 'eval \\"\\\${SRT_SSH_PROXY_COMMAND:?unset, but GIT_SSH_COMMAND needs it}\\"' sh '%h' %p"`);
    } else if (platform === "macos") {
      envVars.push(`GIT_SSH_COMMAND=ssh ${sshMuxOverride} -o ProxyCommand='nc -X 5 -x localhost:${socksProxyPort} %h %p'`);
    } else if (platform === "linux" && httpProxyPort) {
      const socatAuth = proxyAuthToken ? `,proxyauth=${userRaw}:${proxyAuthToken}` : "";
      envVars.push(`GIT_SSH_COMMAND=ssh ${sshMuxOverride} -o ProxyCommand='socat - PROXY:localhost:%h:%p,proxyport=${httpProxyPort}${socatAuth}'`);
    }
    envVars.push(`FTP_PROXY=socks5h://${auth}localhost:${socksProxyPort}`);
    envVars.push(`ftp_proxy=socks5h://${auth}localhost:${socksProxyPort}`);
    envVars.push(`RSYNC_PROXY=localhost:${socksProxyPort}`);
    envVars.push(`DOCKER_HTTP_PROXY=http://${auth}localhost:${httpProxyPort || socksProxyPort}`);
    envVars.push(`DOCKER_HTTPS_PROXY=http://${auth}localhost:${httpProxyPort || socksProxyPort}`);
    if (httpProxyPort) {
      envVars.push(`CLOUDSDK_PROXY_TYPE=http`);
      envVars.push(`CLOUDSDK_PROXY_ADDRESS=localhost`);
      envVars.push(`CLOUDSDK_PROXY_PORT=${httpProxyPort}`);
      if (proxyAuthToken) {
        envVars.push(`CLOUDSDK_PROXY_USERNAME=${userRaw}`);
        envVars.push(`CLOUDSDK_PROXY_PASSWORD=${proxyAuthToken}`);
      }
    }
  }
  return envVars;
}
function sshConnectScript(proxyPort, basic, nc = "/usr/bin/nc") {
  return `LC_ALL=C; no() { printf "sandbox proxy: %s\\n" "$*" >&2; exit 1; }; case $1 in ""|*[!A-Za-z0-9._:-]*) no bad host;; *:*) set -- "[$1]" "$2";; esac; case $2 in ""|*[!0-9]*) no bad port;; esac; exec 3<&0; { printf "CONNECT %s HTTP/1.1\\r\\nHost: %s\\r\\nProxy-Authorization: Basic ${basic}\\r\\n\\r\\n" "$1:$2" "$1:$2"; exec /bin/cat <&3; } | ${nc} 127.0.0.1 ${proxyPort} | { read -r v why; while read -r v; do case $v in ""|?) break;; esac; done; case $why in "200 "*) exec /bin/cat;; esac; why=\${why%?}; no "$1:$2: \${why:-no answer}"; } & exec >&-; wait $!`;
}
var SAFE_DIRECTORY_WILDCARD_THRESHOLD = 8;
function buildGitConfigEnv(opts) {
  if (opts.baseEnv?.GIT_CONFIG_COUNT === "0")
    return {};
  const parsed = Number.parseInt(opts.baseEnv?.GIT_CONFIG_COUNT ?? "", 10);
  const start = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  let n = start;
  const out = {};
  const emit = (key, value) => {
    out[`GIT_CONFIG_KEY_${n}`] = key;
    out[`GIT_CONFIG_VALUE_${n}`] = value;
    n++;
  };
  const dirs = [
    ...new Set(opts.safeDirs.filter((d) => !!d).map((d) => {
      const fwd = d.replace(/\\/g, "/");
      const stripped = fwd.replace(/\/+$/, "");
      if (stripped === "" || /^[A-Za-z]:$/.test(stripped)) {
        return `${stripped}/`;
      }
      return stripped;
    }))
  ];
  if (dirs.length > SAFE_DIRECTORY_WILDCARD_THRESHOLD) {
    emit("safe.directory", "*");
  } else {
    for (const d of dirs) {
      emit("safe.directory", d);
      emit("safe.directory", d.endsWith("/") ? `${d}*` : `${d}/*`);
    }
  }
  if (opts.schannelCa) {
    emit("http.schannelUseSSLCAInfo", "true");
    emit("http.schannelCheckRevoke", "false");
  }
  if (opts.opensslBackend) {
    emit("http.sslBackend", "openssl");
  }
  if (n === start)
    return {};
  out.GIT_CONFIG_COUNT = String(n);
  return out;
}
function buildPosixGitSafeDirEnv(opts) {
  const baseEnv = {
    GIT_CONFIG_COUNT: process.env.GIT_CONFIG_COUNT
  };
  for (const k of opts.unsetEnvVars ?? [])
    delete baseEnv[k];
  Object.assign(baseEnv, opts.setEnvVars ?? {});
  return buildGitConfigEnv({ safeDirs: opts.safeDirs, baseEnv });
}
var SANDBOXED_COMMAND_KEY_LENGTH = 100;
function attributionKeyFor(command, commandId) {
  return !commandId ? command : commandId;
}
function encodeSandboxedCommand(command) {
  const truncatedCommand = command.slice(0, SANDBOXED_COMMAND_KEY_LENGTH);
  return Buffer.from(truncatedCommand).toString("base64");
}
var PROXY_AUTH_USER = "srt";
var MAX_PROXY_USERNAME_BYTES = 255;
var MAX_ENCODED_COMMAND_BYTES = MAX_PROXY_USERNAME_BYTES - Buffer.byteLength(`${PROXY_AUTH_USER}.`);
function proxyUsernameFor(encodedCommand) {
  if (!encodedCommand)
    return PROXY_AUTH_USER;
  const user = `${PROXY_AUTH_USER}.${encodedCommand}`;
  return Buffer.byteLength(user) <= MAX_PROXY_USERNAME_BYTES ? user : PROXY_AUTH_USER;
}
function toForwardSlashes(s) {
  return process.platform === "win32" ? s.replace(/\\/g, "/") : s;
}

// node_modules/@anthropic-ai/sandbox-runtime/dist/sandbox/path-entries.js
function spelledAbsolute(spelling) {
  const onWindows = getPlatform() === "windows";
  let spelled = spelling;
  if (onWindows) {
    spelled = stripExtendedPathPrefix(expandWindowsEnvRefs(spelled));
    if (isUncPath(spelled))
      return void 0;
  }
  const expanded = expandTilde(spelled);
  const absolute = expanded === spelled && !path3.isAbsolute(spelled) ? path3.resolve(process.cwd(), spelled) : expanded;
  return onWindows ? toForwardSlashes(absolute) : collapseInteriorSpellings(absolute);
}
function mayBeThere(p) {
  try {
    fs3.lstatSync(p);
    return true;
  } catch (err) {
    return !isAbsenceErrno(err);
  }
}
function isThereUnlinked(p) {
  try {
    return !fs3.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}
function isDirectoryFor(kind, p) {
  try {
    return kind === "allow" ? fs3.lstatSync(p).isDirectory() : fs3.statSync(p).isDirectory();
  } catch (err) {
    return kind === "deny" && !isAbsenceErrno(err);
  }
}
function literalReadings(spelling, kind, opts = {}) {
  const isPattern = opts.isPattern ?? containsGlobCharsForPlatform;
  let stripped = removeTrailingGlobSuffix(spelling);
  if (!isPattern(stripped)) {
    if (stripped === spelling || !containsGlobChars(stripped))
      return [];
    stripped = spelling;
  }
  const spelled = spelledAbsolute(stripped);
  if (spelled === void 0)
    return [];
  const parts = spelled.split("/");
  const globAt = parts.flatMap((part, i) => containsGlobChars(part) ? [i] : []);
  const first = globAt[0];
  const last = globAt[globAt.length - 1];
  if (first === void 0 || last === void 0)
    return [];
  const prefix = (i) => parts.slice(0, i + 1).join("/") || "/";
  const isThere = kind === "deny" ? mayBeThere : isThereUnlinked;
  let reach = first - 1;
  while (reach < last && isThere(prefix(reach + 1)))
    reach++;
  if (reach < first)
    return [];
  const readings = [];
  if (reach === last && (kind === "deny" || restIsUnlinked(last, parts.length - 1, prefix))) {
    readings.push({
      glob: false,
      path: normalizePathForSandbox(stripped, { literal: true })
    });
  }
  const setAside = stripped === spelling ? "" : "/**";
  for (let n = globAt.length - 2; n >= 0; n--) {
    const at = globAt[n];
    if (at > reach)
      continue;
    const next = globAt[n + 1];
    let end = Math.min(next - 1, reach);
    while (end >= at && !isDirectoryFor(kind, prefix(end)))
      end--;
    if (end < at)
      continue;
    if (kind === "allow" && !restIsUnlinked(end, next - 1, prefix))
      continue;
    const anchor = normalizePathForSandbox(prefix(end), { literal: true });
    readings.push({
      glob: true,
      anchor,
      path: anchor + spelled.slice(prefix(end).length) + setAside
    });
  }
  return readings;
}
function restIsUnlinked(from, to, prefix) {
  for (let i = from + 1; i <= to; i++) {
    try {
      if (fs3.lstatSync(prefix(i)).isSymbolicLink())
        return false;
    } catch (err) {
      return isAbsenceErrno(err);
    }
  }
  return true;
}
function hasNameReading(spelling, kind) {
  return literalReadings(spelling, kind).some((reading) => !reading.glob);
}
function writeRootsOf(config) {
  return [...config.allowOnly || [], ...config.literalAllowOnly ?? []];
}
function readNamesOf(config) {
  if (!config)
    return config;
  const { literalDenyOnly, literalAllowWithinDeny, ...rest } = config;
  return {
    ...rest,
    denyOnly: [...config.denyOnly || [], ...literalDenyOnly ?? []],
    ...config.allowWithinDeny || literalAllowWithinDeny ? {
      allowWithinDeny: [
        ...config.allowWithinDeny ?? [],
        ...literalAllowWithinDeny ?? []
      ]
    } : {}
  };
}
function writeNamesOf(config) {
  if (!config)
    return config;
  const { literalAllowOnly, literalDenyWithinAllow, ...rest } = config;
  return {
    ...rest,
    allowOnly: writeRootsOf({
      allowOnly: (config.allowOnly || []).filter((p) => !containsGlobChars(p) || hasNameReading(p, "allow")),
      literalAllowOnly
    }),
    denyWithinAllow: [
      ...config.denyWithinAllow || [],
      ...literalDenyWithinAllow ?? []
    ]
  };
}

// node_modules/@anthropic-ai/sandbox-runtime/dist/sandbox/linux-sandbox-utils.js
var DEFAULT_MANDATORY_DENY_SEARCH_DEPTH = 3;
function findSymlinkInPath(targetPath, allowedWritePaths) {
  const parts = targetPath.split(path4.sep);
  let currentPath = "";
  for (const part of parts) {
    if (!part)
      continue;
    const nextPath = currentPath + path4.sep + part;
    try {
      const stats = fs4.lstatSync(nextPath);
      if (stats.isSymbolicLink()) {
        const isWithinAllowedPath = allowedWritePaths.some((allowedPath) => isAtOrUnder(nextPath, allowedPath));
        if (isWithinAllowedPath) {
          return nextPath;
        }
      }
    } catch {
      break;
    }
    currentPath = nextPath;
  }
  return null;
}
var MAX_MISSING_NAMES_PASSED = 40;
function resolveSymlinkedDenyPath(targetPath, alsoDenied) {
  try {
    return realPathOf(targetPath);
  } catch {
  }
  let ancestor = targetPath;
  const remainder = [];
  let resolvedAncestor = null;
  while (resolvedAncestor === null) {
    const parent = path4.dirname(ancestor);
    if (parent === ancestor) {
      return null;
    }
    remainder.unshift(path4.basename(ancestor));
    ancestor = parent;
    try {
      resolvedAncestor = realPathOf(ancestor);
    } catch {
    }
  }
  const rejoined = path4.join(resolvedAncestor, ...remainder);
  try {
    fs4.readlinkSync(path4.join(resolvedAncestor, remainder[0]));
  } catch {
    return rejoined;
  }
  let why = "it goes up from too many names that are not there";
  try {
    let onward = rejoined;
    for (let i = 0; i < MAX_MISSING_NAMES_PASSED; i++) {
      const { real, rest, notThere } = wayTo(onward);
      if (notThere?.code === "EACCES") {
        return real || "/";
      }
      const names = rest.filter((name) => name !== "" && name !== ".");
      if (names[1] !== "..") {
        return [real, ...names.slice(0, 2)].join("/") || "/";
      }
      alsoDenied?.push(`${real}/${names[0]}`);
      onward = [real, ...names.slice(2)].join("/");
    }
  } catch (err) {
    why = err;
  }
  if (alsoDenied === void 0) {
    logForDebugging(`[Sandbox Linux] Where a write to ${targetPath} would land cannot be settled: ${why}. The link on the way is masked instead, which can keep the sandbox from starting.`, { level: "warn" });
  }
  return null;
}
function fileOnTheWay(targetPath) {
  const parts = targetPath.split(path4.sep);
  let currentPath = "";
  for (const part of parts) {
    if (!part)
      continue;
    const nextPath = currentPath + path4.sep + part;
    try {
      if (!fs4.statSync(nextPath).isDirectory())
        return nextPath;
    } catch {
      break;
    }
    currentPath = nextPath;
  }
  return void 0;
}
function findFirstNonExistentComponent(targetPath) {
  const parts = targetPath.split(path4.sep);
  let currentPath = "";
  for (const part of parts) {
    if (!part)
      continue;
    const nextPath = currentPath + path4.sep + part;
    if (!fs4.existsSync(nextPath)) {
      return nextPath;
    }
    currentPath = nextPath;
  }
  return targetPath;
}
var MountPointKind;
(function(MountPointKind2) {
  MountPointKind2["File"] = "file";
  MountPointKind2["Directory"] = "directory";
  MountPointKind2["Held"] = "held";
  MountPointKind2["Unmakeable"] = "unmakeable";
})(MountPointKind || (MountPointKind = {}));
var O_PATH = 2097152;
var V9FS_MAGIC = 16914839;
function makeableMountPoint(dest, wanted) {
  const refusalOf = (attempt) => {
    try {
      attempt();
      return void 0;
    } catch (err) {
      const code = err.code;
      if (code === "EACCES" || code === "EPERM" || code === "EROFS")
        return code;
      throw err;
    }
  };
  let fd;
  try {
    fd = fs4.openSync(path4.dirname(dest), O_PATH | fs4.constants.O_NOFOLLOW | fs4.constants.O_DIRECTORY);
    const parent = `/proc/self/fd/${fd}`;
    if (fs4.readlinkSync(parent) !== path4.dirname(dest))
      return wanted;
    const { uid, mode } = fs4.fstatSync(fd);
    const refusal = refusalOf(() => fs4.accessSync(parent, fs4.constants.W_OK | fs4.constants.X_OK));
    if (fs4.statfsSync(parent).type !== V9FS_MAGIC) {
      return refusal === void 0 || refusal === "EACCES" && uid === process.geteuid?.() ? wanted : MountPointKind.Unmakeable;
    }
    if (refusal === void 0) {
      const entry = `${parent}/${path4.basename(dest)}`;
      if (wanted === MountPointKind.File && refusalOf(() => fs4.closeSync(fs4.openSync(entry, "wx", 292))) === void 0) {
        return MountPointKind.File;
      }
      if (refusalOf(() => fs4.mkdirSync(entry)) === void 0) {
        return MountPointKind.Directory;
      }
    }
    return refusalOf(() => fs4.chmodSync(parent, mode & 4095)) === void 0 ? wanted : MountPointKind.Unmakeable;
  } catch {
    return wanted;
  } finally {
    if (fd !== void 0)
      fs4.closeSync(fd);
  }
}
var DotGitKind;
(function(DotGitKind2) {
  DotGitKind2["Directory"] = "directory";
  DotGitKind2["File"] = "file";
  DotGitKind2["Absent"] = "absent";
})(DotGitKind || (DotGitKind = {}));
function dotGitKindAt(dotGitPath) {
  try {
    return fs4.statSync(dotGitPath).isDirectory() ? DotGitKind.Directory : DotGitKind.File;
  } catch {
    return DotGitKind.Absent;
  }
}
function linuxGetCwdMandatoryDenyPaths(allowGitConfig = false) {
  const cwd = process.cwd();
  const denyPaths = [
    // Dangerous files in CWD
    ...DANGEROUS_FILES.map((f) => path4.resolve(cwd, f)),
    // Dangerous directories in CWD
    ...getDangerousDirectories().map((d) => path4.resolve(cwd, d))
  ];
  const dotGitPath = path4.resolve(cwd, ".git");
  const dotGit = dotGitKindAt(dotGitPath);
  if (dotGit === DotGitKind.File) {
    denyPaths.push(dotGitPath);
  }
  if (dotGit === DotGitKind.Directory) {
    denyPaths.push(path4.resolve(cwd, ".git/hooks"));
    if (!allowGitConfig) {
      denyPaths.push(path4.resolve(cwd, ".git/config"));
    }
  }
  return denyPaths;
}
function unreadableDirectories(stderr, cwd, maxDepth) {
  const found = [];
  const tried = /* @__PURE__ */ new Set();
  for (const line of stderr.split("\n")) {
    const said = line.startsWith("rg: ") ? line.slice(4) : line;
    for (let cut = said.indexOf(": "); cut !== -1; cut = said.indexOf(": ", cut + 1)) {
      for (let dir = path4.resolve(cwd, said.slice(0, cut)); dir.startsWith(cwd + path4.sep) && !tried.has(dir); dir = path4.dirname(dir)) {
        tried.add(dir);
        try {
          const stat = fs4.lstatSync(dir);
          if (!stat.isDirectory() || stat.uid !== process.getuid?.() || realPathOf(dir) !== dir) {
            break;
          }
        } catch (error) {
          if (error.code === "EACCES")
            continue;
          break;
        }
        try {
          fs4.accessSync(dir, fs4.constants.R_OK | fs4.constants.X_OK);
        } catch {
          if (path4.relative(cwd, dir).split(path4.sep).length <= maxDepth) {
            found.push(dir);
          }
        }
        break;
      }
    }
  }
  return found;
}
async function linuxGetMandatoryDenyPaths(ripgrepConfig = { command: "rg" }, maxDepth = DEFAULT_MANDATORY_DENY_SEARCH_DEPTH, allowGitConfig = false, abortSignal) {
  const cwd = process.cwd();
  const fallbackController = new AbortController();
  const signal = abortSignal ?? fallbackController.signal;
  const dangerousDirectories = getDangerousDirectories();
  const denyPaths = linuxGetCwdMandatoryDenyPaths(allowGitConfig);
  const iglobArgs = [];
  for (const fileName of DANGEROUS_FILES) {
    iglobArgs.push("--iglob", fileName);
  }
  for (const dirName of dangerousDirectories) {
    iglobArgs.push("--iglob", `**/${dirName}/**`);
  }
  iglobArgs.push("--iglob", "**/.git/hooks/**", "--iglob", "**/.git/HEAD");
  if (!allowGitConfig) {
    iglobArgs.push("--iglob", "**/.git/config");
  }
  let matches = [];
  try {
    matches = await ripGrep([
      "--files",
      "--hidden",
      // INVARIANT: no file decides what is listed. An ignore file that names
      // a directory hides all beneath it, and a configuration file can add
      // any flag; both are files in or above the tree.
      "--no-ignore",
      "--no-config",
      // Into a pipe ripgrep writes by the block, and killed it drops the
      // block: it would have listed nothing.
      "--line-buffered",
      "--max-depth",
      String(maxDepth + 1),
      ...iglobArgs,
      "-g",
      "!**/node_modules/**"
    ], cwd, signal, ripgrepConfig);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof RipgrepError) {
      matches = error.listed;
      denyPaths.push(...unreadableDirectories(error.stderr, cwd, maxDepth));
    }
    logForDebugging(`[Sandbox] ripgrep scan failed: ${error}`, {
      level: "warn"
    });
  }
  const directoryNames = [
    ...dangerousDirectories,
    ".git/hooks",
    ".git/config",
    ".git/HEAD"
  ].map((name) => normalizeCaseForComparison(name).split("/"));
  for (const match of matches) {
    const segments = path4.relative(cwd, path4.resolve(cwd, match)).split(path4.sep);
    const lower = segments.map(normalizeCaseForComparison);
    let at = segments.length - 1;
    let length = 1;
    let deepest = maxDepth - 1;
    search: for (let i = 0; i < lower.length; i++) {
      for (const name of directoryNames) {
        if (name.every((component, k) => lower[i + k] === component)) {
          at = i;
          length = name.length;
          deepest = maxDepth - 2;
          break search;
        }
      }
    }
    if (at > deepest)
      continue;
    const found = segments.slice(0, at + length);
    if (lower[at] === ".git" && lower[at + 1] === "head")
      found[at + 1] = "hooks";
    denyPaths.push(path4.join(cwd, ...found));
  }
  return [...new Set(denyPaths)];
}
var bwrapMountPoints = /* @__PURE__ */ new Set();
var emptyMountSourceDir;
function ensureEmptyMountSourceDir() {
  if (emptyMountSourceDir !== void 0) {
    try {
      const stat = fs4.lstatSync(emptyMountSourceDir);
      if (stat.isDirectory() && stat.uid === process.getuid?.() && (stat.mode & 63) === 0 && fs4.readdirSync(emptyMountSourceDir).length === 0) {
        return emptyMountSourceDir;
      }
    } catch {
    }
    logForDebugging(`[Sandbox Linux] Not reusing the empty-directory mount source, it is gone or no longer our own empty directory: ${emptyMountSourceDir}`);
  }
  emptyMountSourceDir = fs4.mkdtempSync(path4.join(tmpdir(), "claude-empty-"));
  fs4.chmodSync(emptyMountSourceDir, 448);
  return emptyMountSourceDir;
}
var CAP_SETFCAP = 31;
var boundingCapabilities;
var capabilityReadFailureLogged = false;
function processHasBoundingCapability(cap) {
  let bits = boundingCapabilities;
  if (bits === void 0) {
    let failure = "has no CapBnd or CapInh line";
    try {
      bits = boundingCapabilitiesFromStatus(fs4.readFileSync("/proc/self/status", "utf8"));
      boundingCapabilities = bits;
    } catch (e) {
      failure = `could not be read (${String(e)})`;
    }
    if (bits === void 0) {
      if (!capabilityReadFailureLogged) {
        capabilityReadFailureLogged = true;
        logForDebugging(`[Sandbox Linux] /proc/self/status ${failure} - assuming this process holds no capabilities`, { level: "warn" });
      }
      return false;
    }
  }
  return (bits >> BigInt(cap) & 1n) === 1n;
}
function boundingCapabilitiesFromStatus(status) {
  const bounding = status.match(/^CapBnd:\s*([0-9a-fA-F]+)\s*$/m);
  const inheritable = status.match(/^CapInh:\s*([0-9a-fA-F]+)\s*$/m);
  return bounding && inheritable ? BigInt("0x" + bounding[1]) | BigInt("0x" + inheritable[1]) : void 0;
}
var CAP_SETFCAP_MISSING_MESSAGE = `running as uid 0 without CAP_SETFCAP in this process's capability bounding set - on kernels that enforce the CAP_SETFCAP requirement for mapping uid 0 into a user namespace (Linux 5.12 and distribution backports) every sandboxed command fails while writing a uid map ("Operation not permitted"). Grant CAP_SETFCAP to this process, or run as a non-root user`;
var linuxMaxArgStrlen;
function maxArgStrlen() {
  if (linuxMaxArgStrlen === void 0) {
    const AT_PAGESZ = 6;
    let pageSize = 4096;
    try {
      const auxv = fs4.readFileSync("/proc/self/auxv");
      const wordBytes = /64|s390x/.test(process.arch) ? 8 : 4;
      const low = Math.min(wordBytes, 6);
      const word = (at) => endianness() === "BE" ? auxv.readUIntBE(at + wordBytes - low, low) : auxv.readUIntLE(at, low);
      for (let at = 0; at + 2 * wordBytes <= auxv.length; at += 2 * wordBytes) {
        if (word(at) === AT_PAGESZ) {
          pageSize = word(at + wordBytes);
          break;
        }
      }
    } catch {
    }
    linuxMaxArgStrlen = 32 * pageSize;
  }
  return linuxMaxArgStrlen;
}
var ARG_HEADROOM_BYTES = 4096;
var BWRAP_MAX_ARGS = 9e3;
var BWRAP_ARGS_FD = 9;
var O_TMPFILE = 4194304 | fs4.constants.O_DIRECTORY;
var bwrapArgsFds = /* @__PURE__ */ new Set();
function bwrapArgsProfilePath(fd) {
  return `/proc/${process.pid}/fd/${fd}`;
}
function openBwrapArgsProfile(mountWords) {
  const contents = mountWords.map((word) => word + "\0").join("");
  const failures = [];
  for (const dir of /* @__PURE__ */ new Set([tmpdir(), "/dev/shm"])) {
    let fd;
    try {
      fd = fs4.openSync(dir, O_TMPFILE | fs4.constants.O_RDWR, 384);
    } catch (error) {
      failures.push(`${dir}: ${errorText(error)}`);
      continue;
    }
    try {
      fs4.writeFileSync(fd, contents);
      fs4.fchmodSync(fd, 256);
      fs4.closeSync(fs4.openSync(bwrapArgsProfilePath(fd), fs4.constants.O_RDONLY));
    } catch (error) {
      failures.push(`${dir}: ${errorText(error)}`);
      fs4.closeSync(fd);
      continue;
    }
    bwrapArgsFds.add(fd);
    return fd;
  }
  throw new Error(`no unnamed file could be opened for it (${failures.join("; ")})`);
}
function closeBwrapArgsProfile(fd) {
  bwrapArgsFds.delete(fd);
  try {
    fs4.closeSync(fd);
  } catch {
  }
}
function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}
var LinuxSandboxProfileError = class extends Error {
  constructor(code, message, cause) {
    super(message);
    this.name = "LinuxSandboxProfileError";
    this.code = code;
    if (cause !== void 0) {
      Object.defineProperty(this, "cause", {
        value: cause,
        writable: true,
        configurable: true,
        enumerable: false
      });
    }
  }
};
var WorkingDirectoryChanged = class extends Error {
  constructor() {
    super("The working directory changed while the command was being wrapped");
    this.name = "WorkingDirectoryChanged";
  }
};
function renderBwrapInvocation(bwrapBinary, bwrapArgs, mounts) {
  const shares = () => `${mounts.mandatoryDenyArgs} of its arguments are built-in write protection, in no list of the configuration: shell and tool settings and each git repository's hooks and config, in and below the working directory, and the directories holding them. For fewer, run from a directory with fewer repositories in it, or allow writing to fewer of them; a lower mandatoryDenySearchDepth leaves the deeper ones unprotected. The other ${bwrapArgs.length - mounts.mandatoryDenyArgs} are what the configuration expands to: each path takes about three arguments, each environment variable two`;
  if (bwrapArgs.length > BWRAP_MAX_ARGS) {
    throw new LinuxSandboxProfileError("too_many_arguments", `Sandbox profile has ${bwrapArgs.length} bwrap arguments and bwrap accepts at most ${BWRAP_MAX_ARGS} (about ${BWRAP_MAX_ARGS / 3} mounts). ${shares()}`);
  }
  const mountWords = bwrapArgs.slice(mounts.start, mounts.end);
  if (mountWords.some((word) => word.includes("\0"))) {
    throw new LinuxSandboxProfileError("nul_in_path", "Sandbox profile contains a path with a NUL byte, which neither a command line nor a file of bwrap arguments can carry");
  }
  const inline = quote([bwrapBinary, ...bwrapArgs]);
  const inlineBytes = Buffer.byteLength(inline, "utf8");
  const limit = maxArgStrlen() - 1;
  if (inlineBytes <= limit - ARG_HEADROOM_BYTES) {
    return inline;
  }
  const tooLong = `Sandbox profile is too long for the command line (${inlineBytes} bytes; past ${limit - ARG_HEADROOM_BYTES} it goes through a file)`;
  if (bwrapArgs.length + 2 > BWRAP_MAX_ARGS) {
    throw new LinuxSandboxProfileError("too_many_arguments", `${tooLong} and, passed through a file, would exceed the ${BWRAP_MAX_ARGS} arguments bwrap accepts. ${shares()}`);
  }
  let argsFd;
  try {
    argsFd = openBwrapArgsProfile(mountWords);
  } catch (error) {
    throw new LinuxSandboxProfileError("args_file_unavailable", `${tooLong} and cannot be passed through a file: ${errorText(error)}`, error);
  }
  const viaArgsFile = quote([
    "/bin/sh",
    "-c",
    `exec ${BWRAP_ARGS_FD}<"$1" && shift && exec "$@"`,
    "srt-args",
    bwrapArgsProfilePath(argsFd),
    bwrapBinary,
    ...bwrapArgs.slice(0, mounts.start),
    "--args",
    String(BWRAP_ARGS_FD),
    ...bwrapArgs.slice(mounts.end)
  ]);
  const viaArgsFileBytes = Buffer.byteLength(viaArgsFile, "utf8");
  if (viaArgsFileBytes > limit) {
    closeBwrapArgsProfile(argsFd);
    throw new LinuxSandboxProfileError("command_too_long", `Sandboxed command is too long for one shell argument even with the mounts passed through a file (${viaArgsFileBytes} bytes; the limit here is ${limit})`);
  }
  logForDebugging(`[Sandbox Linux] bwrap mounts moved to an unnamed file, read through ${bwrapArgsProfilePath(argsFd)} on bwrap's fd ${BWRAP_ARGS_FD}: the command line would be ${inlineBytes} bytes as one argument`);
  return viaArgsFile;
}
var activeSandboxCount = 0;
var forcedCleanups = 0;
var exitHandlerRegistered = false;
function registerExitCleanupHandler() {
  if (exitHandlerRegistered) {
    return;
  }
  process.on("exit", () => {
    cleanupBwrapMountPoints({ force: true });
  });
  exitHandlerRegistered = true;
}
function cleanupBwrapMountPoints(opts) {
  if (!opts?.force) {
    if (activeSandboxCount > 0) {
      activeSandboxCount--;
    }
    if (activeSandboxCount > 0) {
      logForDebugging(`[Sandbox Linux] Deferring mount point cleanup \u2014 ${activeSandboxCount} sandbox(es) still active`);
      return;
    }
  } else {
    activeSandboxCount = 0;
    forcedCleanups++;
  }
  const deepestFirst = [...bwrapMountPoints].sort((a, b) => b.length - a.length);
  for (const mountPoint of deepestFirst) {
    try {
      const stat = fs4.statSync(mountPoint);
      if (stat.isFile() && stat.size === 0) {
        fs4.unlinkSync(mountPoint);
        logForDebugging(`[Sandbox Linux] Cleaned up bwrap mount point (file): ${mountPoint}`);
      } else if (stat.isDirectory()) {
        const entries = fs4.readdirSync(mountPoint);
        if (entries.length === 0) {
          fs4.rmdirSync(mountPoint);
          logForDebugging(`[Sandbox Linux] Cleaned up bwrap mount point (dir): ${mountPoint}`);
        }
      }
    } catch {
    }
  }
  bwrapMountPoints.clear();
  if (emptyMountSourceDir !== void 0) {
    try {
      fs4.rmdirSync(emptyMountSourceDir);
      logForDebugging(`[Sandbox Linux] Cleaned up the empty-directory mount source: ${emptyMountSourceDir}`);
      emptyMountSourceDir = void 0;
    } catch (err) {
      const code = err.code;
      if (code === "ENOTEMPTY") {
        logForDebugging(`[Sandbox Linux] Left the empty-directory mount source behind, something has written into it: ${emptyMountSourceDir}`);
      }
      if (code === "ENOENT" || code === "ENOTDIR") {
        emptyMountSourceDir = void 0;
      }
    }
  }
  for (const argsFd of [...bwrapArgsFds]) {
    closeBwrapArgsProfile(argsFd);
  }
}
function isExecutable(p) {
  try {
    fs4.accessSync(p, fs4.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
function checkLinuxDependencies(opts) {
  const { seccompConfig, bwrapPath, socatPath } = opts ?? {};
  const errors = [];
  const warnings = [];
  let usableBwrap = null;
  if (bwrapPath) {
    if (isExecutable(bwrapPath))
      usableBwrap = bwrapPath;
    else
      errors.push(`bubblewrap (bwrap) not executable at ${bwrapPath}`);
  } else {
    usableBwrap = whichSync("bwrap");
    if (usableBwrap === null)
      errors.push("bubblewrap (bwrap) not installed");
  }
  if (socatPath) {
    if (!isExecutable(socatPath))
      errors.push(`socat not executable at ${socatPath}`);
  } else if (whichSync("socat") === null) {
    errors.push("socat not installed");
  }
  if (!seccompConfig?.argv0 && getApplySeccompBinaryPath(seccompConfig?.applyPath) === null) {
    warnings.push("seccomp not available - unix socket access not restricted");
  }
  const uid0Error = uid0SandboxError({
    euid: process.geteuid?.(),
    hasSetfcap: processHasBoundingCapability(CAP_SETFCAP),
    bwrap: usableBwrap
  });
  if (uid0Error !== null)
    errors.push(uid0Error);
  const outdated = outdatedBwrapWarning(usableBwrap);
  if (outdated !== null)
    warnings.push(outdated);
  return { warnings, errors };
}
var OLDEST_FULLY_SUPPORTED_BWRAP_VERSION = "0.5.0";
var bwrapVersions = /* @__PURE__ */ new Map();
function probeBwrapVersion(bwrap) {
  const cached = bwrapVersions.get(bwrap);
  if (cached !== void 0)
    return cached;
  const probe = spawnSync2(bwrap, ["--version"], {
    timeout: 5e3,
    stdio: ["ignore", "pipe", "ignore"],
    encoding: "utf8"
  });
  const version = probe.error === void 0 && probe.status === 0 ? /\d+(?:\.\d+)*/.exec(probe.stdout ?? "")?.[0] ?? null : null;
  bwrapVersions.set(bwrap, version);
  return version;
}
function compareVersions(a, b) {
  const partsOf = (version) => version.split(".").map((part) => {
    const parsed = Number.parseInt(part, 10);
    return Number.isNaN(parsed) ? 0 : parsed;
  });
  const left = partsOf(a);
  const right = partsOf(b);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0);
    if (difference !== 0)
      return difference;
  }
  return 0;
}
function outdatedBwrapWarning(bwrap) {
  if (bwrap === null)
    return null;
  const version = probeBwrapVersion(bwrap);
  if (version === null || compareVersions(version, OLDEST_FULLY_SUPPORTED_BWRAP_VERSION) >= 0) {
    return null;
  }
  return `bubblewrap ${version} at ${bwrap} is older than ${OLDEST_FULLY_SUPPORTED_BWRAP_VERSION}: a denyRead entry or credential mask naming a path that is not a regular file (a fifo, socket or device node) cannot be applied on it. Everything else is unaffected`;
}
function uid0SandboxError({ euid, hasSetfcap, bwrap }) {
  if (euid !== 0 || hasSetfcap || bwrap === null)
    return null;
  const refusal = probeUid0UserNamespace(bwrap);
  if (refusal === null)
    return null;
  return refusal === "" ? CAP_SETFCAP_MISSING_MESSAGE : `${CAP_SETFCAP_MISSING_MESSAGE} (bubblewrap: ${refusal})`;
}
var uid0UserNamespaceProbes = /* @__PURE__ */ new Map();
function probeUid0UserNamespace(bwrap) {
  const cached = uid0UserNamespaceProbes.get(bwrap);
  if (cached !== void 0)
    return cached;
  const probe = spawnSync2(bwrap, ["--unshare-user", "--dev-bind", "/", "/", "true"], {
    timeout: 5e3,
    stdio: ["ignore", "ignore", "pipe"],
    encoding: "utf8"
  });
  const refusal = probe.error === void 0 && probe.status === 0 ? null : (probe.stderr ?? "").split("\n").map((line) => line.trim()).find((line) => line.length > 0)?.slice(0, 200) ?? "";
  uid0UserNamespaceProbes.set(bwrap, refusal);
  return refusal;
}
var NESTED_USERNS_ENV = "SRT_ALLOW_NESTED_USERNS";
function helperEnvironmentPrefix(allowNestedUserNamespaces) {
  return `${NESTED_USERNS_ENV}=${allowNestedUserNamespaces ? "1" : "0"} `;
}
function resolveApplySeccompPrefix(applyPath, argv0) {
  if (argv0) {
    if (!applyPath) {
      throw new Error("seccompConfig.argv0 requires seccompConfig.applyPath");
    }
    return `ARGV0=${quote([argv0])} ${quote([applyPath])} `;
  }
  const binary = getApplySeccompBinaryPath(applyPath);
  return binary ? `${quote([binary])} ` : void 0;
}
function isTransientErrno(err) {
  const code = err?.code;
  return code === "EIO" || code === "ESTALE" || code === "EMFILE" || code === "ENFILE" || code === "EAGAIN";
}
function retryingTransient(attempt) {
  try {
    return attempt();
  } catch (err) {
    if (!isTransientErrno(err))
      throw err;
  }
  return attempt();
}
var KERNEL_TOP_LEVEL_DIRS = ["/proc", "/dev", "/sys"];
function ancestorPinArgs(seeds, writeRoots) {
  const { rootIsWriteRoot } = writeRoots;
  const pinDirs = /* @__PURE__ */ new Set();
  const coverDirs = /* @__PURE__ */ new Set();
  const visited = /* @__PURE__ */ new Set();
  for (const seed of seeds) {
    if (rootIsWriteRoot && KERNEL_TOP_LEVEL_DIRS.some((dir) => isAtOrUnder(seed, dir))) {
      continue;
    }
    for (let dir = path4.dirname(seed); dir !== "/" && !visited.has(dir) && writeRoots.isWithinAllowedWrite(dir); dir = path4.dirname(dir)) {
      visited.add(dir);
      if (rootIsWriteRoot) {
        if (path4.dirname(dir) === "/") {
          coverDirs.add(dir);
          continue;
        }
      } else if (writeRoots.isAllowedWriteRoot(dir)) {
        continue;
      }
      try {
        fs4.statSync(dir);
      } catch (err) {
        if (isAbsenceErrno(err))
          continue;
      }
      pinDirs.add(dir);
    }
  }
  const covers = [...coverDirs];
  if (covers.length > 0) {
    logForDebugging(`[Sandbox Linux] Covering the pinned ancestors under: ${covers.join(", ")}`);
  }
  return [
    ...[...pinDirs].sort((a, b) => a.split("/").length - b.split("/").length).flatMap((dir) => ["--ro-bind", dir, dir]),
    ...covers.flatMap((dir) => ["--bind", dir, dir])
  ];
}
function pushReadDenyDirMounts(args, unit) {
  const { landing, allowedWritePaths, readAllowPaths } = unit;
  args.push("--tmpfs", landing);
  const restorePlacementOf = (p) => {
    const dest = unit.nameLocation(p);
    if (!isAtOrUnder(dest, landing))
      return void 0;
    const { canonical: source, resolved } = unit.resolve(p);
    if (!resolved) {
      logForDebugging(`[Sandbox Linux] Not restoring ${p} over denyRead tmpfs ${landing}: nothing there resolves (absent, dangling or unreadable), so the only source available is the name itself`, { level: "warn" });
      return void 0;
    }
    if (!isAtOrUnder(source, landing)) {
      logForDebugging(`[Sandbox Linux] Not restoring ${p} over denyRead tmpfs ${landing}: it resolves outside it, to ${source}`, { level: "warn" });
      return void 0;
    }
    if (source !== dest) {
      const denied = unit.readDenialAround(source);
      if (denied !== void 0) {
        logForDebugging(`[Sandbox Linux] Not restoring ${p} over denyRead tmpfs ${landing}: it resolves to ${source}, and the read section denies or masks ${denied}`, { level: "warn" });
        return void 0;
      }
    }
    return { source, dest };
  };
  const restoredWrites = [];
  for (const writePath of allowedWritePaths) {
    const placement = restorePlacementOf(writePath);
    if (placement === void 0)
      continue;
    args.push("--bind", placement.source, placement.dest);
    restoredWrites.push(placement);
    logForDebugging(`[Sandbox Linux] Re-bound write path wiped by denyRead tmpfs: ${writePath}`);
  }
  const restoredReads = [];
  for (const allowPath of readAllowPaths) {
    const placement = restorePlacementOf(allowPath);
    if (placement === void 0)
      continue;
    if (restoredWrites.some((w) => isAtOrUnder(placement.dest, w.dest)))
      continue;
    args.push("--ro-bind", placement.source, placement.dest);
    restoredReads.push(placement);
    logForDebugging(`[Sandbox Linux] Re-allowed read access within denied region: ${allowPath}`);
  }
  return { restoredWrites, restoredReads };
}
async function generateFilesystemArgs(readConfig, writeConfig, maskedFileBinds, maskedFileStoreDir, ripgrepConfig = { command: "rg" }, mandatoryDenySearchDepth = DEFAULT_MANDATORY_DENY_SEARCH_DEPTH, allowGitConfig = false, abortSignal) {
  const args = [];
  const startedIn = workingDirectory();
  const allowedWritePaths = [];
  const denyWriteArgs = [];
  let mandatoryDenyArgsStart = Infinity;
  const readOnlyDenyDirSpellings = /* @__PURE__ */ new Map();
  const symlinkedDenySpellingDests = /* @__PURE__ */ new Set();
  const denyWriteRawDests = /* @__PURE__ */ new Map();
  const unmakeableDenyDests = /* @__PURE__ */ new Set();
  let emptySource;
  const canonicalFormCache = /* @__PURE__ */ new Map();
  const canonicalFormGuesses = /* @__PURE__ */ new Set();
  const canonicalFormUnresolved = /* @__PURE__ */ new Set();
  const canonicalForm = (p) => {
    let canonical = canonicalFormCache.get(p);
    if (canonical === void 0) {
      try {
        canonical = retryingTransient(() => realPathOf(p));
      } catch (err) {
        canonical = p;
        canonicalFormUnresolved.add(p);
        if (!isAbsenceErrno(err)) {
          canonicalFormGuesses.add(p);
          logForDebugging(`[Sandbox Linux] Where ${p} really is cannot be told, so what is mounted for it is mounted on this spelling, which bubblewrap may refuse: ${err}`, { level: "warn" });
        }
      }
      canonicalFormCache.set(p, canonical);
    }
    return canonical;
  };
  const canonicalLocationOf = (p) => ({
    canonical: canonicalForm(p),
    resolved: !canonicalFormUnresolved.has(p)
  });
  const mountForms = (p) => {
    const canonical = canonicalForm(p);
    return canonical === p ? [p] : [p, canonical];
  };
  const nameLocationOf = (p) => nameLocation(p, canonicalForm);
  const isWithinAnyAllowedWritePath = (candidatePath) => allowedWritePaths.some((allowedPath) => isAtOrUnder(candidatePath, allowedPath));
  const meetsAnyAllowedWritePath = (candidatePath) => isWithinAnyAllowedWritePath(candidatePath) || allowedWritePaths.some((allowedPath) => isStrictlyUnder(allowedPath, candidatePath));
  const isAllowedWriteRoot = (candidatePath) => allowedWritePaths.includes(candidatePath);
  let readAllowPathsMemo;
  const readAllowPaths = () => readAllowPathsMemo ?? (readAllowPathsMemo = (readConfig?.allowWithinDeny || []).map((p) => normalizePathForSandbox(p, { literal: true })));
  let ownReadAllowPathsMemo;
  const ownReadAllowPaths = () => ownReadAllowPathsMemo ?? (ownReadAllowPathsMemo = (readConfig?.ownAllowWithinDeny ?? []).map((p) => normalizePathForSandbox(p, { literal: true })));
  const credentialDenies = new Set(readConfig?.credentialDenyOnly);
  const readExceptionsTo = (isCredential) => isCredential ? ownReadAllowPaths() : readAllowPaths();
  const readDenyTargetOf = (entry) => {
    for (let candidate = entry; ; candidate = path4.dirname(candidate)) {
      if (candidate === "/" && candidate !== entry)
        return void 0;
      try {
        const stats = retryingTransient(() => fs4.statSync(candidate));
        return {
          path: candidate,
          isDirectory: stats.isDirectory(),
          isStandIn: candidate !== entry
        };
      } catch (err) {
        if (isAbsenceErrno(err) || candidate === "/")
          return void 0;
      }
    }
  };
  const readDenyMountOf = (entry) => {
    const target = readDenyTargetOf(entry);
    if (target === void 0)
      return void 0;
    const landing = canonicalForm(target.path);
    if (landing !== "/") {
      return {
        landing,
        named: target.path,
        isDirectory: target.isDirectory,
        isStandIn: target.isStandIn
      };
    }
    const holder = canonicalForm(path4.dirname(target.path));
    if (holder === "/")
      return void 0;
    return {
      landing: holder,
      named: target.path,
      isDirectory: true,
      isStandIn: true
    };
  };
  let readDenyEntriesMemo;
  const readDenyEntries = () => {
    if (readDenyEntriesMemo !== void 0)
      return readDenyEntriesMemo;
    if (!readConfig)
      return [];
    const entries = [];
    for (const p of readConfig.denyOnly || []) {
      if (normalizePathForSandbox(p, { literal: true }) !== "/") {
        entries.push(p);
        continue;
      }
      const children = retryingTransient(() => fs4.readdirSync("/"));
      const isCredential = credentialDenies.has(p);
      for (const child of children) {
        if (KERNEL_TOP_LEVEL_DIRS.includes(`/${child}`))
          continue;
        const childLocation = canonicalForm("/" + child);
        const covered = readExceptionsTo(isCredential).some((allowPath) => isAtOrUnder(childLocation, nameLocationOf(allowPath)));
        if (covered) {
          logForDebugging(`[Sandbox Linux] Root deny expansion skips /${child}: covered by allowRead`);
          continue;
        }
        entries.push("/" + child);
        if (isCredential)
          credentialDenies.add("/" + child);
      }
    }
    if (fs4.existsSync("/etc/ssh/ssh_config.d")) {
      entries.push("/etc/ssh/ssh_config.d");
    }
    readDenyEntriesMemo = entries;
    return entries;
  };
  const canonicalDepth = (p) => canonicalForm(p).split("/").length;
  let readDenyPlanMemo;
  const readDenyPlan = () => readDenyPlanMemo ?? (readDenyPlanMemo = readDenyEntries().map((p) => ({
    normalizedPath: normalizePathForSandbox(p, { literal: true }),
    isCredential: credentialDenies.has(p)
  })).sort((a, b) => canonicalDepth(a.normalizedPath) - canonicalDepth(b.normalizedPath)).map(({ normalizedPath, isCredential }) => {
    const mount = readDenyMountOf(normalizedPath);
    return {
      normalizedPath,
      mount,
      isCredential,
      liftedFile: mount !== void 0 && !mount.isDirectory && readExceptionsTo(isCredential).some((allowPath) => nameLocationOf(allowPath) === mount.landing)
    };
  }));
  let ancestorPinInsertAt;
  if (writeConfig) {
    args.push("--ro-bind", "/", "/");
    const beneathAllowBinds = args.length;
    for (const pathPattern of writeConfig.allowOnly || []) {
      const normalized = normalizePathForSandbox(pathPattern, { literal: true });
      const normalizedPath = normalized === "" ? "" : normalized.replace(/\/+$/, "") || "/";
      logForDebugging(`[Sandbox Linux] Processing write path: ${pathPattern} -> ${normalizedPath}`);
      if (normalizedPath.startsWith("/dev/")) {
        logForDebugging(`[Sandbox Linux] Skipping /dev path: ${normalizedPath}`);
        continue;
      }
      if (!fs4.existsSync(normalizedPath)) {
        logForDebugging(`[Sandbox Linux] Skipping non-existent write path: ${normalizedPath}`);
        continue;
      }
      try {
        const resolvedPath = realPathOf(normalizedPath);
        const normalizedForComparison = normalizedPath.replace(/\/+$/, "");
        if (resolvedPath !== normalizedForComparison && isSymlinkOutsideBoundary(normalizedPath, resolvedPath)) {
          logForDebugging(`[Sandbox Linux] Skipping symlink write path pointing outside expected location: ${pathPattern} -> ${resolvedPath}`);
          continue;
        }
      } catch {
        logForDebugging(`[Sandbox Linux] Skipping write path that could not be resolved: ${normalizedPath}`);
        continue;
      }
      args.push("--bind", normalizedPath, normalizedPath);
      allowedWritePaths.push(normalizedPath);
    }
    ancestorPinInsertAt = isAllowedWriteRoot("/") ? args.length : beneathAllowBinds;
    let stubSkipVetoInputs;
    const getStubSkipVetoInputs = () => {
      if (stubSkipVetoInputs !== void 0) {
        return stubSkipVetoInputs;
      }
      const unusable = (cause) => {
        logForDebugging(`[Sandbox Linux] Read-deny prediction unusable (${cause}); keeping every deny placeholder, which refuses to start wherever a covering deny directory is read-only: bubblewrap cannot create a placeholder's mount point there`, { level: "warn" });
        return { usable: false };
      };
      try {
        const allowedWritePathsBothForms = allowedWritePaths.flatMap(mountForms);
        const prospectiveReadDenyTmpfsDirsBothForms = readDenyPlan().flatMap(({ mount }) => {
          if (!mount?.isDirectory)
            return [];
          return [
            .../* @__PURE__ */ new Set([...mountForms(mount.named), mount.landing])
          ].filter((form) => form !== "/");
        });
        stubSkipVetoInputs = canonicalFormGuesses.size > 0 ? unusable(`no canonical location for ${[...canonicalFormGuesses].join(", ")}`) : {
          usable: true,
          allowedWritePathsBothForms,
          prospectiveReadDenyTmpfsDirsBothForms
        };
      } catch (err) {
        stubSkipVetoInputs = unusable(`deriving it threw: ${err}`);
      }
      return stubSkipVetoInputs;
    };
    const configuredDenyPaths = writeConfig.denyWithinAllow || [];
    const denyPaths = [
      ...configuredDenyPaths,
      ...await linuxGetMandatoryDenyPaths(ripgrepConfig, mandatoryDenySearchDepth, allowGitConfig, abortSignal)
    ];
    if (workingDirectory() !== startedIn)
      throw new WorkingDirectoryChanged();
    const seenDenyWrite = /* @__PURE__ */ new Set();
    const denyPathAncestors = /* @__PURE__ */ new Set();
    for (const pathPattern of denyPaths) {
      const rawPath = normalizePathForSandbox(pathPattern, { literal: true });
      if (rawPath.startsWith("/dev/")) {
        continue;
      }
      const resolvedPath = resolveSymlinkedDenyPath(rawPath, denyPaths);
      if (resolvedPath === null || resolvedPath.startsWith("/dev/")) {
        continue;
      }
      for (const above of properAncestors(resolvedPath)) {
        denyPathAncestors.add(above);
      }
      if (findSymlinkInPath(resolvedPath, allowedWritePaths)) {
        continue;
      }
      if (resolvedPath !== rawPath) {
        symlinkedDenySpellingDests.add(resolvedPath);
      }
      let isDirectory = false;
      try {
        isDirectory = fs4.statSync(resolvedPath).isDirectory();
      } catch {
        continue;
      }
      if (!isDirectory) {
        continue;
      }
      if (meetsAnyAllowedWritePath(resolvedPath)) {
        let spellings = readOnlyDenyDirSpellings.get(resolvedPath);
        if (spellings === void 0) {
          spellings = /* @__PURE__ */ new Set();
          readOnlyDenyDirSpellings.set(resolvedPath, spellings);
        }
        spellings.add(rawPath);
      }
    }
    const coveringDirUnsafeVerdicts = /* @__PURE__ */ new Map();
    const coveringDirIsUnsafe = (denyDir) => {
      const cached = coveringDirUnsafeVerdicts.get(denyDir);
      if (cached !== void 0) {
        return cached;
      }
      const vetoInputs = getStubSkipVetoInputs();
      const unsafe = (
        // (0) the prediction of what the denyRead loop will mount is
        //     unusable, so no veto below can be trusted to fire. Veto
        //     everything rather than nothing: a prediction that failed is no
        //     evidence that this directory is reliably read-only.
        !vetoInputs.usable || // (i) an allowed write path both strictly beneath the dir and at or
        //     under a prospective read-deny tmpfs. Re-applying that tmpfs
        //     after the dir's read-only bind is the one pass that mounts
        //     anything inside such a path at all, and it restores read-only,
        //     so this names no live re-opening route today and no
        //     configuration is known that needs it. It is the only veto that
        //     speaks about a writable path under the dir: should a pass after
        //     the deny binds ever restore one writable again, the skip fails
        //     closed here.
        vetoInputs.allowedWritePathsBothForms.some((writePath) => isStrictlyUnder(writePath, denyDir) && vetoInputs.prospectiveReadDenyTmpfsDirsBothForms.some((tmpfsDir) => isAtOrUnder(writePath, tmpfsDir))) || // (ii) a read-deny tmpfs CONTAINING the dir: its own --ro-bind is
        //     dropped as hidden-by-the-tmpfs at emission, and a tmpfs above
        //     it restores allowed paths around it — either way the dir's own
        //     bind is not the last word on that subtree. A tmpfs containing
        //     only a raw spelling it was reached through counts too; that
        //     over-predicts, which only keeps a stub.
        vetoInputs.prospectiveReadDenyTmpfsDirsBothForms.some((tmpfsDir) => [denyDir, ...readOnlyDenyDirSpellings.get(denyDir) ?? []].some((spelling) => isAtOrUnder(spelling, tmpfsDir)))
      );
      coveringDirUnsafeVerdicts.set(denyDir, unsafe);
      return unsafe;
    };
    const readOnlyDenyDirs = [...readOnlyDenyDirSpellings.keys()];
    const uncoveredWritePaths = allowedWritePaths.filter((allowedPath) => !readOnlyDenyDirs.some((denyDir) => isStrictlyUnder(allowedPath, denyDir)));
    const coveredBySafeReadOnlyDenyDir = (candidate) => {
      let covered = false;
      for (const denyDir of readOnlyDenyDirs) {
        if (!isStrictlyUnder(candidate, denyDir))
          continue;
        if (coveringDirIsUnsafe(denyDir)) {
          if (denyDir === "/") {
            const vetoInputs = getStubSkipVetoInputs();
            if (vetoInputs.usable && !vetoInputs.prospectiveReadDenyTmpfsDirsBothForms.some((tmpfsDir) => isAtOrUnder(candidate, tmpfsDir))) {
              covered = true;
            }
            continue;
          }
          return false;
        }
        covered = true;
      }
      return covered;
    };
    const decidedMountPoints = /* @__PURE__ */ new Set();
    const decidedMountPointOver = (p) => [p, ...properAncestors(p)].find((at) => decidedMountPoints.has(at));
    const mountPointFor = (absentPath) => {
      const none = (why) => {
        logForDebugging(`[Sandbox Linux] No placeholder for non-existent deny path ${absentPath}: ${why}`);
        return void 0;
      };
      const decided = decidedMountPointOver(absentPath);
      if (decided !== void 0)
        return none(`decided with ${decided}`);
      if (!uncoveredWritePaths.some((allowedPath) => isAtOrUnder(absentPath, allowedPath)) || coveredBySafeReadOnlyDenyDir(absentPath)) {
        return none("it is read-only there");
      }
      const file = fileOnTheWay(path4.dirname(absentPath));
      if (file !== void 0) {
        if (seenDenyWrite.has(file))
          return none(`${file} is denied itself`);
        if (!uncoveredWritePaths.some((allowedPath) => isAtOrUnder(path4.dirname(file), allowedPath))) {
          return none(`${file} is a file, in a directory that is read-only`);
        }
        seenDenyWrite.add(file);
        decidedMountPoints.add(file);
        return { dest: file, kind: MountPointKind.Held };
      }
      const dest = findFirstNonExistentComponent(absentPath);
      decidedMountPoints.add(dest);
      const kind = makeableMountPoint(dest, denyPathAncestors.has(dest) ? MountPointKind.Directory : MountPointKind.File);
      if (kind === MountPointKind.Unmakeable) {
        unmakeableDenyDests.add(dest);
      } else {
        bwrapMountPoints.add(dest);
        registerExitCleanupHandler();
      }
      return { dest, kind };
    };
    const mountSourceFor = ({ dest, kind }) => {
      switch (kind) {
        case MountPointKind.Held:
          return dest;
        case MountPointKind.Directory:
          return emptySource ?? (emptySource = ensureEmptyMountSourceDir());
        case MountPointKind.File:
          return "/dev/null";
        case MountPointKind.Unmakeable:
          return "/dev/null";
      }
    };
    for (const [index, pathPattern] of denyPaths.entries()) {
      if (index === configuredDenyPaths.length) {
        mandatoryDenyArgsStart = denyWriteArgs.length;
      }
      const rawPath = normalizePathForSandbox(pathPattern, { literal: true });
      if (rawPath.startsWith("/dev/")) {
        continue;
      }
      const normalizedPath = resolveSymlinkedDenyPath(rawPath);
      if (normalizedPath === null) {
        const unresolvableSymlink = findSymlinkInPath(rawPath, allowedWritePaths);
        if (unresolvableSymlink && !seenDenyWrite.has(unresolvableSymlink)) {
          seenDenyWrite.add(unresolvableSymlink);
          denyWriteArgs.push("--ro-bind", "/dev/null", unresolvableSymlink);
          denyWriteRawDests.set(unresolvableSymlink, rawPath);
        }
        logForDebugging(`[Sandbox Linux] Deny path could not be resolved through symlinks, failing closed: ${rawPath}`);
        continue;
      }
      if (normalizedPath !== rawPath) {
        logForDebugging(`[Sandbox Linux] Resolved symlinked deny path: ${rawPath} -> ${normalizedPath}`);
      }
      if (normalizedPath.startsWith("/dev/")) {
        continue;
      }
      if (seenDenyWrite.has(normalizedPath))
        continue;
      seenDenyWrite.add(normalizedPath);
      const symlinkInPath = findSymlinkInPath(normalizedPath, allowedWritePaths);
      if (symlinkInPath) {
        if (!seenDenyWrite.has(symlinkInPath)) {
          seenDenyWrite.add(symlinkInPath);
          denyWriteArgs.push("--ro-bind", "/dev/null", symlinkInPath);
          denyWriteRawDests.set(symlinkInPath, rawPath);
        }
        logForDebugging(`[Sandbox Linux] Mounted /dev/null at symlink ${symlinkInPath} to prevent symlink replacement attack`);
        continue;
      }
      if (decidedMountPointOver(normalizedPath) !== void 0 || !fs4.existsSync(normalizedPath)) {
        const placeholder = mountPointFor(normalizedPath);
        if (placeholder !== void 0) {
          const { dest, kind } = placeholder;
          const source = mountSourceFor(placeholder);
          denyWriteArgs.push("--ro-bind", source, dest);
          denyWriteRawDests.set(dest, rawPath);
          logForDebugging(kind === MountPointKind.Unmakeable ? `[Sandbox Linux] No mount point at ${dest}, which neither bubblewrap nor the command can create, for ${normalizedPath}` : `[Sandbox Linux] Mounted ${source} at ${dest} to block creation of ${normalizedPath}`);
        }
        continue;
      }
      if (meetsAnyAllowedWritePath(normalizedPath)) {
        if (!symlinkedDenySpellingDests.has(normalizedPath) && coveredBySafeReadOnlyDenyDir(normalizedPath)) {
          logForDebugging(`[Sandbox Linux] Skipping deny path already under read-only denied directory: ${normalizedPath}`);
          continue;
        }
        for (const buried of allowedWritePaths) {
          if (isStrictlyUnder(buried, normalizedPath)) {
            logForDebugging(`[Sandbox Linux] Write deny ${normalizedPath} covers allowed write path ${buried}; ${buried} will be read-only`, { level: "warn" });
          }
        }
        denyWriteArgs.push("--ro-bind", normalizedPath, normalizedPath);
        denyWriteRawDests.set(normalizedPath, rawPath);
      } else {
        logForDebugging(`[Sandbox Linux] Skipping deny path not within allowed paths: ${normalizedPath}`);
      }
    }
  } else {
    args.push("--bind", "/", "/");
    allowedWritePaths.push("/");
    ancestorPinInsertAt = args.length;
  }
  const readDenyTmpfsUnits = [];
  const fileMasks = [];
  const isHiddenByTmpfs = (location, broughtBackBy) => {
    const broughtBack = (restored) => restored.some((r) => isAtOrUnder(location, r.dest));
    let hidden = false;
    for (const unit of readDenyTmpfsUnits) {
      if (isAtOrUnder(location, unit.landing)) {
        hidden = true;
      }
      if (broughtBack(unit.restoredWrites) || broughtBackBy === "writes and reads" && broughtBack(unit.restoredReads)) {
        hidden = false;
      }
    }
    return hidden;
  };
  const unlistableDenyDirs = new Set(readConfig?.unlistableDenyDirs ?? []);
  const credentialMaskFakes = /* @__PURE__ */ new Map();
  for (const { realPath, fakePath } of maskedFileBinds ?? []) {
    credentialMaskFakes.set(canonicalForm(realPath), fakePath);
  }
  const fileMaskLandings = new Set(credentialMaskFakes.keys());
  const readDeniedLocations = [
    ...readDenyPlan().flatMap(({ mount, liftedFile }) => mount === void 0 || liftedFile ? [] : [mount.landing]),
    ...credentialMaskFakes.keys()
  ];
  const readDenialAround = (target, landing) => readDeniedLocations.find((denied) => !isAtOrUnder(landing, denied) && (isAtOrUnder(denied, target) || isAtOrUnder(target, denied)));
  const credentialLandings = readDenyPlan().flatMap(({ mount, isCredential }) => mount !== void 0 && isCredential ? [mount.landing] : []);
  const leftOut = /* @__PURE__ */ new Set();
  const outsideCredentials = (p) => {
    const landing = credentialLandings.find((at) => isAtOrUnder(nameLocationOf(p), at));
    if (landing !== void 0 && !leftOut.has(p)) {
      leftOut.add(p);
      logForDebugging(`[Sandbox Linux] ${p} is at or beneath the credential deny ${landing}: not bound back`, { level: "warn" });
    }
    return landing === void 0;
  };
  const restorableReadPaths = readAllowPaths().filter((p) => ownReadAllowPaths().includes(p) || outsideCredentials(p));
  const restorableWritePaths = allowedWritePaths.filter(outsideCredentials);
  for (const { normalizedPath, mount, liftedFile } of readDenyPlan()) {
    if (mount === void 0) {
      logForDebugging(`[Sandbox Linux] Read deny path mounts nothing this wrap can place (absent, or uninspectable, or a link to '/' with nothing but '/' holding it): ${normalizedPath}`);
      continue;
    }
    const { landing, isDirectory, isStandIn } = mount;
    if (isHiddenByTmpfs(landing, "writes and reads")) {
      logForDebugging(`[Sandbox Linux] Skipping read deny already hidden by a denyRead tmpfs: ${landing}`);
      continue;
    }
    if (isDirectory) {
      if (isStandIn) {
        logForDebugging(`[Sandbox Linux] Read deny path ${normalizedPath} cannot be mounted where it names; hiding ${landing} instead`, { level: "warn" });
      }
      const unlistable = unlistableDenyDirs.has(normalizedPath) || unlistableDenyDirs.has(landing);
      if (unlistable) {
        logForDebugging(`[Sandbox Linux] Read-denied directory could not be listed when the glob was expanded; restoring nothing beneath it: ${landing}`, { level: "warn" });
      }
      const restoresNothing = isStandIn || unlistable;
      const restored = pushReadDenyDirMounts(args, {
        landing,
        allowedWritePaths: restoresNothing ? [] : restorableWritePaths,
        readAllowPaths: restoresNothing ? [] : restorableReadPaths,
        resolve: canonicalLocationOf,
        readDenialAround: (restoreTarget) => readDenialAround(restoreTarget, landing),
        nameLocation: nameLocationOf
      });
      readDenyTmpfsUnits.push({ landing, ...restored });
    } else {
      if (liftedFile) {
        logForDebugging(`[Sandbox Linux] Skipping read deny for re-allowed path: ${normalizedPath}`);
        continue;
      }
      if (fileMaskLandings.has(landing)) {
        logForDebugging(`[Sandbox Linux] Skipping read deny at a destination a file mask already covers: ${normalizedPath} -> ${landing}`);
        continue;
      }
      fileMaskLandings.add(landing);
      args.push("--ro-bind", "/dev/null", landing);
      fileMasks.push({ source: "/dev/null", landing });
    }
  }
  for (const [landing, fakePath] of credentialMaskFakes) {
    args.push("--ro-bind", fakePath, landing);
    fileMasks.push({ source: fakePath, landing });
  }
  const pinArgs = ancestorPinArgs([
    ...denyWriteRawDests.keys(),
    ...fileMasks.map((mask) => mask.landing),
    ...readDenyTmpfsUnits.map((unit) => unit.landing)
  ], {
    rootIsWriteRoot: isAllowedWriteRoot("/"),
    isWithinAllowedWrite: isWithinAnyAllowedWritePath,
    isAllowedWriteRoot
  });
  args.splice(ancestorPinInsertAt, 0, ...pinArgs);
  const pinned = new Set(pinArgs);
  const mandatoryDenyPins = /* @__PURE__ */ new Set();
  for (let i = mandatoryDenyArgsStart; i < denyWriteArgs.length; i += 3) {
    for (let dir = path4.dirname(denyWriteArgs[i + 2]); dir !== "/" && !mandatoryDenyPins.has(dir); dir = path4.dirname(dir)) {
      if (pinned.has(dir))
        mandatoryDenyPins.add(dir);
    }
  }
  let mandatoryDenyArgs = 3 * mandatoryDenyPins.size;
  const emittedDenyWriteDests = [];
  const restoredReadOnlyWritePaths = /* @__PURE__ */ new Set();
  for (let i = 0; i < denyWriteArgs.length; i += 3) {
    const dest = denyWriteArgs[i + 2];
    if (unmakeableDenyDests.has(dest))
      continue;
    const rawDest = denyWriteRawDests.get(dest) ?? dest;
    if (fileMasks.some((mask) => mask.landing === dest))
      continue;
    if (isHiddenByTmpfs(dest, "writes")) {
      logForDebugging(`[Sandbox Linux] Skipping denyWrite bind already hidden by denyRead tmpfs: ${dest}`);
      for (const unit of readDenyTmpfsUnits) {
        for (const writeMount of unit.restoredWrites) {
          const writePath = writeMount.dest;
          if (!isAtOrUnder(writePath, dest) && !isAtOrUnder(writePath, rawDest)) {
            continue;
          }
          if (fileMasks.some((mask) => mask.landing === writePath)) {
            logForDebugging(`[Sandbox Linux] Leaving a masked file to its mask inside dropped denyWrite bind ${dest}: ${writePath}`);
            continue;
          }
          if (restoredReadOnlyWritePaths.has(writePath))
            continue;
          restoredReadOnlyWritePaths.add(writePath);
          args.push("--ro-bind", writeMount.source, writePath);
          emittedDenyWriteDests.push(writePath);
          logForDebugging(`[Sandbox Linux] Restoring write path read-only inside dropped denyWrite bind ${dest}: ${writePath}`);
        }
      }
      continue;
    }
    args.push(denyWriteArgs[i], denyWriteArgs[i + 1], dest);
    if (i >= mandatoryDenyArgsStart)
      mandatoryDenyArgs += 3;
    emittedDenyWriteDests.push(dest);
    if (rawDest !== dest)
      emittedDenyWriteDests.push(rawDest);
  }
  for (const unit of readDenyTmpfsUnits) {
    const reExposingDest = emittedDenyWriteDests.find((dest) => isStrictlyUnder(unit.landing, dest));
    if (reExposingDest !== void 0) {
      logForDebugging(`[Sandbox Linux] Re-applying denyRead tmpfs re-exposed by denyWrite bind: ${unit.landing}`);
      if (unit.restoredWrites.length > 0) {
        logForDebugging(`[Sandbox Linux] Restoring write paths read-only inside denyWrite bind ${reExposingDest}: ${unit.restoredWrites.map((w) => w.dest).join(", ")}`);
      }
      args.push("--tmpfs", unit.landing);
      for (const restored of [...unit.restoredWrites, ...unit.restoredReads]) {
        args.push("--ro-bind", restored.source, restored.dest);
      }
    }
  }
  for (const mask of fileMasks) {
    if (emittedDenyWriteDests.some((dest) => isAtOrUnder(mask.landing, dest))) {
      logForDebugging(`[Sandbox Linux] Re-applying file mask re-exposed by denyWrite bind: ${mask.landing}`);
      args.push("--ro-bind", mask.source, mask.landing);
    }
  }
  if (maskedFileStoreDir !== void 0) {
    args.push("--ro-bind", maskedFileStoreDir, maskedFileStoreDir);
  }
  if (emptySource !== void 0) {
    args.push("--ro-bind", emptySource, emptySource);
  }
  return { args, mandatoryDenyArgs };
}
async function wrapCommandWithSandboxLinux(params) {
  const { command, commandId, needsNetworkRestriction, httpSocketPath, socksSocketPath, httpProxyPort, socksProxyPort, proxyAuthToken, caCertPath, javaAgentJarPath, unsetEnvVars, setEnvVars, maskedFileBinds, maskedFileStoreDir, enableWeakerNestedSandbox, allowNestedUserNamespaces, allowAllUnixSockets, binShell, ripgrepConfig = { command: "rg" }, mandatoryDenySearchDepth = DEFAULT_MANDATORY_DENY_SEARCH_DEPTH, allowGitConfig = false, gitSafeDirectories, seccompConfig, bwrapPath, socatPath, observeSocketPath, abortSignal } = params;
  const readConfig = readNamesOf(params.readConfig);
  const writeConfig = writeNamesOf(params.writeConfig);
  if (needsNetworkRestriction !== true || writeConfig === void 0 || enableWeakerNestedSandbox !== false || allowAllUnixSockets !== false || httpSocketPath !== void 0 || socksSocketPath !== void 0 || httpProxyPort !== void 0 || socksProxyPort !== void 0 || proxyAuthToken !== void 0 || caCertPath !== void 0 || socatPath !== void 0 || observeSocketPath !== void 0 || bwrapPath !== void 0 || !path4.isAbsolute(seccompConfig?.applyPath ?? "")) {
    throw new Error("Linux \u540E\u7AEF\u4EC5\u652F\u6301\u4E25\u683C\u65AD\u7F51\u4E0E\u56FA\u5B9A seccomp helper");
  }
  const hasReadRestrictions = readConfig && readConfig.denyOnly.length > 0 || maskedFileBinds !== void 0 && maskedFileBinds.length > 0;
  const hasWriteRestrictions = writeConfig !== void 0;
  const hasEnvRestrictions = unsetEnvVars !== void 0 && unsetEnvVars.length > 0 || setEnvVars !== void 0 && Object.keys(setEnvVars).length > 0;
  const hasGitConfig = (gitSafeDirectories?.length ?? 0) > 0;
  if (!needsNetworkRestriction && !hasReadRestrictions && !hasWriteRestrictions && !hasEnvRestrictions && !hasGitConfig) {
    return command;
  }
  activeSandboxCount++;
  const countedAfter = forcedCleanups;
  const attributionKey = encodeSandboxedCommand(attributionKeyFor(command, commandId));
  const bwrapArgs = ["--new-session", "--die-with-parent"];
  let applySeccompPrefix;
  try {
    if (!allowAllUnixSockets) {
      applySeccompPrefix = resolveApplySeccompPrefix(seccompConfig?.applyPath, seccompConfig?.argv0);
      if (!applySeccompPrefix) {
        logForDebugging("[Sandbox Linux] apply-seccomp binary not available - unix socket blocking disabled. Install @anthropic-ai/sandbox-runtime globally for full protection.", { level: "warn" });
      } else {
        applySeccompPrefix = helperEnvironmentPrefix(allowNestedUserNamespaces === true) + applySeccompPrefix;
        logForDebugging("[Sandbox Linux] Applying seccomp filter for Unix socket blocking");
      }
    } else {
      logForDebugging("[Sandbox Linux] Skipping seccomp filter - allowAllUnixSockets is enabled");
    }
    if (observeSocketPath && applySeccompPrefix) {
      if (fs4.existsSync(observeSocketPath)) {
        bwrapArgs.push("--bind", observeSocketPath, observeSocketPath);
        bwrapArgs.push("--setenv", "SRT_OBSERVE_SOCK", observeSocketPath);
        bwrapArgs.push("--setenv", "SRT_ENCODED_CMD", attributionKey);
      } else {
        logForDebugging("[Sandbox Linux] observe socket missing \u2014 supervisor not running; continuing without violation monitoring");
      }
    }
    if (hasEnvRestrictions) {
      for (const name of unsetEnvVars ?? []) {
        bwrapArgs.push("--unsetenv", name);
      }
      for (const [name, value] of Object.entries(setEnvVars ?? {})) {
        bwrapArgs.push("--setenv", name, value);
      }
    }
    if (gitSafeDirectories && gitSafeDirectories.length > 0) {
      const gitCfg = buildPosixGitSafeDirEnv({
        safeDirs: gitSafeDirectories,
        unsetEnvVars,
        setEnvVars
      });
      for (const [name, value] of Object.entries(gitCfg)) {
        bwrapArgs.push("--setenv", name, value);
      }
    }
    if (needsNetworkRestriction) {
      bwrapArgs.push("--unshare-net");
      if (httpSocketPath && socksSocketPath) {
        if (!fs4.existsSync(httpSocketPath)) {
          throw new Error(`Linux HTTP bridge socket does not exist: ${httpSocketPath}. The bridge process may have died. Try reinitializing the sandbox.`);
        }
        if (!fs4.existsSync(socksSocketPath)) {
          throw new Error(`Linux SOCKS bridge socket does not exist: ${socksSocketPath}. The bridge process may have died. Try reinitializing the sandbox.`);
        }
        bwrapArgs.push("--bind", httpSocketPath, httpSocketPath);
        if (socksSocketPath !== httpSocketPath) {
          bwrapArgs.push("--bind", socksSocketPath, socksSocketPath);
        }
        const proxyEnv = generateProxyEnvVars(
          3128,
          // Internal HTTP listener port
          1080,
          // Internal SOCKS listener port
          caCertPath,
          proxyAuthToken,
          writeConfig === void 0,
          attributionKey
        );
        bwrapArgs.push(...proxyEnv.flatMap((env) => {
          const firstEq = env.indexOf("=");
          const key = env.slice(0, firstEq);
          const value = env.slice(firstEq + 1);
          return ["--setenv", key, value];
        }));
        const javaToolOptions = buildJavaToolOptions({
          agentJarPath: javaAgentJarPath,
          unsetEnvVars,
          inherited: process.env.JAVA_TOOL_OPTIONS
        });
        if (javaToolOptions !== void 0) {
          bwrapArgs.push("--setenv", "JAVA_TOOL_OPTIONS", javaToolOptions);
        }
        if (httpProxyPort !== void 0) {
          bwrapArgs.push("--setenv", "CLAUDE_CODE_HOST_HTTP_PROXY_PORT", String(httpProxyPort));
        }
        if (socksProxyPort !== void 0) {
          bwrapArgs.push("--setenv", "CLAUDE_CODE_HOST_SOCKS_PROXY_PORT", String(socksProxyPort));
        }
      }
    }
    const { args: fsArgs, mandatoryDenyArgs } = await generateFilesystemArgs(readConfig, writeConfig, maskedFileBinds, maskedFileStoreDir, ripgrepConfig, mandatoryDenySearchDepth, allowGitConfig, abortSignal);
    const mountsStart = bwrapArgs.length;
    bwrapArgs.push(...fsArgs);
    const mounts = {
      start: mountsStart,
      end: bwrapArgs.length,
      mandatoryDenyArgs
    };
    bwrapArgs.push("--dev", "/dev");
    bwrapArgs.push("--unshare-pid");
    bwrapArgs.push("--unshare-user", "--cap-drop", "ALL", "--proc", "/proc", "--disable-userns", "--as-pid-1");
    const shellName = binShell || "bash";
    const shell = whichSync(shellName);
    if (!shell) {
      throw new Error(`Shell '${shellName}' not found in PATH`);
    }
    bwrapArgs.push("--", seccompConfig.applyPath, shell, "-c", command);
    const wrappedCommand = renderBwrapInvocation(bwrapPath ?? "bwrap", bwrapArgs, mounts);
    const restrictions = [];
    if (needsNetworkRestriction)
      restrictions.push("network");
    if (hasReadRestrictions || hasWriteRestrictions)
      restrictions.push("filesystem");
    if (hasEnvRestrictions)
      restrictions.push("env");
    if (applySeccompPrefix)
      restrictions.push("seccomp(unix-block)");
    logForDebugging(`[Sandbox Linux] Wrapped command with bwrap (${restrictions.join(", ")} restrictions)`);
    if (forcedCleanups !== countedAfter)
      activeSandboxCount++;
    return wrappedCommand;
  } catch (error) {
    if (forcedCleanups === countedAfter)
      cleanupBwrapMountPoints();
    throw error;
  }
}

// node_modules/@anthropic-ai/sandbox-runtime/linux-backend-entry.mjs
var hasRipgrepSync = () => whichSync("rg") !== null;
export {
  checkLinuxDependencies,
  cleanupBwrapMountPoints,
  getDefaultWritePaths,
  hasRipgrepSync,
  wrapCommandWithSandboxLinux
};
