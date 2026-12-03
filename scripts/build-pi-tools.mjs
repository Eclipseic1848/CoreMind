import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire, isBuiltin } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const tools = path.join(root, "packages", "coremind-tools");
const upstreamName = "@earendil-works/pi-coding-agent";
const members = ["bash", "edit", "find", "grep", "ls", "read", "write"];
const json = async (file) => JSON.parse(await readFile(file, "utf8"));
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const portable = (file) => file.split(path.sep).join("/");
async function runtimePackage(name, manifest, lock) {
  const relative = ["packages/coremind-tools/node_modules", "packages/node_modules", "node_modules"]
    .map((dir) => `${dir}/${name}`)
    .find((entry) => lock.packages[entry]);
  if (!relative) throw new Error(`七工具缺少已安装的运行依赖：${name}`);
  const metadata = await json(path.join(root, relative, "package.json"));
  const locked = lock.packages[relative];
  const spec = manifest.dependencies[name];
  const identity = spec.startsWith("npm:")
    ? `npm:${metadata.name}@${metadata.version}`
    : metadata.version;
  if (
    spec !== identity ||
    (!spec.startsWith("npm:") && metadata.name !== name) ||
    metadata.version !== locked.version ||
    metadata.license !== locked.license ||
    !locked.integrity?.startsWith("sha512-")
  ) {
    throw new Error(`七工具运行依赖与声明、锁文件不一致：${name}`);
  }
  return [
    name,
    {
      name: metadata.name,
      version: metadata.version,
      license: metadata.license,
      integrity: locked.integrity,
    },
  ];
}

export const piSource = path.resolve(
  path.dirname(fileURLToPath(import.meta.resolve(upstreamName))),
  "..",
);
export const piEntry = members
  .map(
    (name) =>
      `export { create${name[0].toUpperCase()}${name.slice(1)}Tool } from "./dist/core/tools/${name}.js";`,
  )
  .join("\n");

// 仅取七个公开工厂对应的实现；其他包保持 npm 依赖，供消费者直接审计。
export async function buildPiTools() {
  const lock = await json(path.join(root, "package-lock.json"));
  const manifest = await json(path.join(tools, "package.json"));
  const source = piSource;
  const upstream = await json(path.join(source, "package.json"));
  const relativeSource = portable(path.relative(root, source));
  const locked = lock.packages[relativeSource];
  if (
    upstream.name !== upstreamName ||
    upstream.version !== manifest.devDependencies?.[upstreamName] ||
    upstream.version !== locked?.version ||
    upstream.license !== locked.license ||
    !locked.integrity?.startsWith("sha512-")
  )
    throw new Error("Pi 工具源码与开发依赖、锁文件不一致");

  const outdir = path.join(tools, "dist", "vendor", "pi-tools");
  await mkdir(outdir, { recursive: true });
  const common = {
    absWorkingDir: root,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    packages: "external",
    metafile: true,
    outdir,
    // 上游七工具保留自己的 diff 和 TypeBox 精确版本，与 CoreMind 的直接 API 各自升级。
    plugins: [
      {
        name: "pi-dependencies",
        setup(builder) {
          builder.onResolve({ filter: /^(diff|typebox)$/ }, ({ path: name }) => ({
            path: `pi-${name}`,
            external: true,
          }));
        },
      },
    ],
  };
  const main = await build({
    ...common,
    stdin: { contents: piEntry, resolveDir: source },
    entryNames: "index",
  });
  const worker = await build({
    ...common,
    entryPoints: [path.join(source, "dist", "utils", "image-resize-worker.js")],
  });
  const inputs = new Set();
  const dependencies = new Set();
  for (const meta of [main.metafile, worker.metafile]) {
    for (const output of Object.values(meta.outputs)) {
      for (const [file, contribution] of Object.entries(output.inputs)) {
        if (file === "<stdin>" || !contribution.bytesInOutput) continue;
        if (
          !file.startsWith(`${relativeSource}/`) ||
          file.includes("/node_modules/", relativeSource.length)
        )
          throw new Error(`七工具包含未登记的第三方源码：${file}`);
        inputs.add(file.slice(relativeSource.length + 1));
      }
      for (const imported of output.imports) {
        if (isBuiltin(imported.path)) continue;
        const name = imported.path
          .split("/")
          .slice(0, imported.path.startsWith("@") ? 2 : 1)
          .join("/");
        if (!manifest.dependencies[name]) throw new Error(`七工具缺少实际运行依赖：${name}`);
        dependencies.add(name);
      }
    }
  }
  const license = await readFile(path.join(root, "packages", "coremind-worker", "LICENSE.runtime"));
  await writeFile(path.join(outdir, "LICENSE"), license);
  await copyFile(
    path.join(tools, "src", "vendor", "pi-tools", "index.d.ts"),
    path.join(outdir, "index.d.ts"),
  );
  // 上游会向上定位自己的包名和版本，以生成工具下载请求的 User-Agent。
  await writeFile(
    path.join(outdir, "package.json"),
    `${JSON.stringify({
      name: upstream.name,
      version: upstream.version,
      type: "module",
      piConfig: upstream.piConfig,
    })}\n`,
    "utf8",
  );
  const sourceFiles = Object.fromEntries(
    await Promise.all(
      [...inputs]
        .sort()
        .map(async (file) => [file, digest(await readFile(path.join(source, file)))]),
    ),
  );
  const files = Object.fromEntries(
    await Promise.all(
      ["index.js", "index.d.ts", "image-resize-worker.js", "package.json", "LICENSE"].map(
        async (file) => [file, digest(await readFile(path.join(outdir, file)))],
      ),
    ),
  );
  const notice = {
    name: upstream.name,
    version: upstream.version,
    resolved: locked.resolved,
    integrity: locked.integrity,
    license: upstream.license,
    files,
    sourceFiles,
    dependencies: Object.fromEntries(
      await Promise.all(
        [...dependencies].sort().map((name) => runtimePackage(name, manifest, lock)),
      ),
    ),
  };
  await writeFile(
    path.join(outdir, "manifest.json"),
    `${JSON.stringify(notice, null, 2)}\n`,
    "utf8",
  );
  return notice;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await buildPiTools();

// Python 无 npm 安装。主 Worker 直接从锁定的七工具输入构建，保留 esbuild 的真实来源记录。
export const pythonPiTools = {
  name: "python-pi-tools",
  setup(builder) {
    builder.onResolve({ filter: /^#pi-tools$/ }, () => ({
      path: "factories",
      namespace: "pi-tools",
    }));
    builder.onLoad({ filter: /^factories$/, namespace: "pi-tools" }, () => ({
      contents: piEntry,
      resolveDir: piSource,
    }));
    builder.onResolve({ filter: /^@silvia-odwyer\/photon-node$/ }, () => ({
      path: "./vendor/pi-tools/photon.cjs",
      external: true,
    }));
  },
};

export async function buildPythonPiAssets(workerDirectory) {
  const directory = path.join(workerDirectory, "vendor", "pi-tools");
  await mkdir(directory, { recursive: true });
  const workerFile = "image-resize-worker.js";
  await build({
    absWorkingDir: root,
    bundle: true,
    platform: "node",
    target: "node22",
    format: "esm",
    entryPoints: [path.join(piSource, "dist", "utils", workerFile)],
    outfile: path.join(workerDirectory, "image-resize-worker.mjs"),
    plugins: [pythonPiTools],
  });
  // 上游按 .js 定位线程；动态 import 在源码树的 ESM 和独立 wheel 的 CommonJS 环境均能启动。
  await writeFile(
    path.join(workerDirectory, workerFile),
    'import("./image-resize-worker.mjs");\n',
    "utf8",
  );
  const photon = "@silvia-odwyer/photon-node";
  const photonRoot = path.dirname(
    createRequire(path.join(piSource, "package.json")).resolve(photon),
  );
  const metadata = await json(path.join(photonRoot, "package.json"));
  const locked = (await json(path.join(root, "package-lock.json"))).packages[
    portable(path.relative(root, photonRoot))
  ];
  if (
    metadata.name !== photon ||
    metadata.version !== locked?.version ||
    metadata.license !== locked.license ||
    !locked.integrity?.startsWith("sha512-")
  ) {
    throw new Error("Photon 图像处理库与锁文件不一致");
  }
  const artifacts = {};
  for (const [filename, target] of [
    ["photon_rs.js", "photon.cjs"],
    ["photon_rs_bg.wasm", "photon_rs_bg.wasm"],
    ["LICENSE.md", "photon-LICENSE.md"],
  ]) {
    const bytes = await readFile(path.join(photonRoot, filename));
    await writeFile(path.join(directory, target), bytes);
    artifacts[target] = digest(bytes);
  }
  const sourceManifest = await json(
    path.join(tools, "dist", "vendor", "pi-tools", "manifest.json"),
  );
  const manifest = {
    upstream: {
      name: sourceManifest.name,
      version: sourceManifest.version,
      integrity: sourceManifest.integrity,
      license: sourceManifest.license,
      sourceFiles: sourceManifest.sourceFiles,
    },
    photon: {
      name: metadata.name,
      version: metadata.version,
      integrity: locked.integrity,
      license: metadata.license,
      artifacts,
    },
    workers: Object.fromEntries(
      await Promise.all(
        [workerFile, "image-resize-worker.mjs"].map(async (filename) => [
          filename,
          digest(await readFile(path.join(workerDirectory, filename))),
        ]),
      ),
    ),
  };
  await writeFile(
    path.join(directory, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
}
