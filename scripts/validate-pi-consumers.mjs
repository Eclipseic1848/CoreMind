import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { assertNpmDependencyFamily } from "./dependency-family.mjs";

const exec = promisify(execFile);
const upstream = "https://registry.npmjs.org";
const json = async (file) => JSON.parse(await readFile(file, "utf8"));

/** 从刚生成的独立 tarball 安装，只替换候选包的注册表元数据；其他依赖和审计取自公共 npm。 */
export async function validatePiConsumers({
  tarballs,
  packages,
  installRoot,
  temporaryRoot,
  expectedVersion,
}) {
  const candidates = new Map();
  for (const { name } of packages) {
    const metadata = await json(path.join(installRoot, "node_modules", name, "package.json"));
    const tarball = tarballs.find(
      (file) => path.basename(file) === `${name}-${metadata.version}.tgz`,
    );
    assert.ok(tarball, `缺少 ${name} 的发布候选`);
    const integrity =
      "sha512-" +
      createHash("sha512")
        .update(await readFile(tarball))
        .digest("base64");
    candidates.set(name, { metadata, tarball, integrity });
  }
  const reference = await json(
    path.join(
      installRoot,
      "node_modules",
      "coremind-tools",
      "dist",
      "vendor",
      "pi-tools",
      "manifest.json",
    ),
  );
  const { upstream: frozen } = await json(
    fileURLToPath(
      new URL("../python/src/coremind/_worker/vendor/pi-tools/manifest.json", import.meta.url),
    ),
  );
  assert.deepEqual(
    Object.fromEntries(Object.keys(frozen).map((key) => [key, reference[key]])),
    frozen,
  );
  const server = createServer((request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname;
    const name = pathname.split("/").at(-1);
    const candidate = candidates.get(name);
    if (candidate && pathname === `/tar/${name}`) {
      createReadStream(candidate.tarball).pipe(response);
    } else if (candidate && pathname === `/${name}`) {
      const { metadata, integrity } = candidate;
      const payload = { ...metadata, dist: { integrity, tarball: `${origin}/tar/${name}` } };
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          name,
          "dist-tags": { latest: metadata.version },
          versions: { [metadata.version]: payload },
        }),
      );
    } else {
      response.writeHead(302, { location: upstream + request.url });
      response.end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const emptyConfig = path.join(temporaryRoot, "consumer-npmrc");
    await writeFile(emptyConfig, "", "utf8");
    const cli =
      process.env.npm_execpath ||
      (process.platform === "win32" &&
        path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"));
    const npm = (args, cwd) =>
      exec(cli ? process.execPath : "npm", cli ? [cli, ...args] : args, {
        cwd,
        maxBuffer: 32 * 1024 * 1024,
        env: { ...process.env, npm_config_userconfig: emptyConfig },
      });
    for (const name of ["coremind-ai", "coremind-cli"]) {
      const directory = path.join(temporaryRoot, `single-${name}`);
      await mkdir(directory);
      await writeFile(
        path.join(directory, "package.json"),
        JSON.stringify({
          name: "candidate-consumer",
          private: true,
          dependencies: { [name]: candidates.get(name).metadata.version },
        }),
        "utf8",
      );
      await npm(
        [
          "install",
          "--ignore-scripts",
          "--no-fund",
          "--no-audit",
          `--registry=${origin}`,
          "--replace-registry-host=never",
        ],
        directory,
      );
      const graph = JSON.parse(
        (await npm(["ls", "--all", "--omit=dev", "--json"], directory)).stdout,
      );
      assertNpmDependencyFamily(graph, expectedVersion, { packagedTools: true });
      const audit = JSON.parse(
        (await npm(["audit", "--omit=dev", "--json", `--registry=${upstream}`], directory)).stdout,
      );
      assert.equal(audit.metadata.vulnerabilities.total, 0);
      await exerciseConsumerTools(directory, reference);
      console.log(`${name} 独立安装、生产依赖树、公开审计及实际工具调用通过`);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function exerciseConsumerTools(directory, reference) {
  const installed = path.join(directory, "node_modules", "coremind-tools");
  const vendor = path.join(installed, "dist", "vendor", "pi-tools");
  assert.deepEqual(await json(path.join(vendor, "manifest.json")), reference);
  for (const [filename, digest] of Object.entries(reference.files)) {
    assert.equal(
      createHash("sha256")
        .update(await readFile(path.join(vendor, filename)))
        .digest("hex"),
      digest,
    );
  }
  const { buildTools } = await import(pathToFileURL(path.join(installed, "dist", "index.js")).href);
  const workspace = path.join(directory, "sample");
  await mkdir(workspace);
  const ids = ["write", "read", "edit", "ls", "grep", "find", "bash"];
  const { tools, warnings } = await buildTools(
    ids.map((id) => ({ id })),
    { cwd: workspace, configDir: workspace },
  );
  assert.deepEqual(warnings, []);
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ids,
  );
  const call = async (id, args) =>
    (await tools.find((tool) => tool.name === id).execute(id, args)).content;
  await call("write", { path: "sample.txt", content: "before" });
  await call("edit", { path: "sample.txt", edits: [{ oldText: "before", newText: "after" }] });
  assert.equal((await call("read", { path: "sample.txt" }))[0].text, "after");
  assert.match((await call("ls", { path: "." }))[0].text, /sample\.txt/);
  const photon = createRequire(path.join(installed, "package.json"))("@silvia-odwyer/photon-node");
  const image = new photon.PhotonImage(new Uint8Array(4000 * 2 * 4).fill(255), 4000, 2);
  try {
    await writeFile(path.join(workspace, "wide.png"), image.get_bytes());
  } finally {
    image.free();
  }
  const blocks = await call("read", { path: "wide.png" });
  assert.ok(blocks.some((block) => block.type === "image"));
  assert.ok(blocks.some((block) => block.type === "text" && block.text.includes("2000x1")));
}
