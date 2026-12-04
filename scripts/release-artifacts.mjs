import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateReleaseVersion } from "./release-version.mjs";
import { verifyProviderCertificationArtifact } from "./verify-provider-certification-artifact.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const releaseArtifactRoot = path.join(repositoryRoot, "release-artifacts");
export const candidateArtifactRoot = path.join(repositoryRoot, ".scratch", "candidate-artifacts");
const NPM_PUBLISH_ORDER = [
  "coremind-config",
  "coremind-protocol",
  "coremind-tools",
  "coremind-templates",
  "coremind-runtime",
  "coremind-ai",
  "coremind-worker",
  "coremind-cli",
];

export function evaluateReleaseIdentity({ version, requestedTag, headSha, tagSha, dirty }) {
  const blockers = [];
  if (requestedTag !== `v${version}`) {
    blockers.push(`请求标签 ${requestedTag} 与版本 ${version} 不一致`);
  }
  if (!tagSha) blockers.push(`标签 ${requestedTag} 不存在`);
  else if (tagSha !== headSha) blockers.push(`标签 ${requestedTag} 未指向当前 HEAD`);
  if (dirty) blockers.push("Git 工作区不干净");
  return blockers;
}

export function evaluateCandidateIdentity({ dirty }) {
  return dirty ? ["Git 工作区不干净"] : [];
}

export function selectNpmDistTag(version) {
  return version.includes("-") ? "next" : "latest";
}

export function validateWaivedRuntimePackage(artifacts, approvedSha256) {
  const runtime = artifacts.find(
    (artifact) => artifact.kind === "npm" && artifact.name === "coremind-runtime",
  );
  if (!runtime) return ["网络豁免发布物缺少 coremind-runtime npm 包"];
  if (runtime.sha256 !== approvedSha256) {
    return ["coremind-runtime npm 包摘要与维护者批准的最终摘要不一致"];
  }
  return [];
}

export function validateCertifiedRuntimeIdentity(certification, actual) {
  const blockers = [];
  if (certification.version !== actual.version) blockers.push("Provider 认证版本不一致");
  if (certification.commit !== actual.commit) blockers.push("Provider 认证提交不一致");
  if (certification.runtimeArtifactSha256 !== actual.runtimeArtifactSha256) {
    blockers.push("Provider 认证 Runtime 构建摘要不一致");
  }
  if (certification.runtimeDigest !== actual.runtimeDigest) {
    blockers.push("Provider 认证 bundled Worker 摘要不一致");
  }
  return blockers;
}

export function validateCertifiedRuntimePackage(artifacts, approvedSha256) {
  const runtime = artifacts.find(
    (artifact) => artifact.kind === "npm" && artifact.name === "coremind-runtime",
  );
  if (!runtime) return ["Provider 认证发布物缺少 coremind-runtime npm 包"];
  return runtime.sha256 === approvedSha256
    ? []
    : ["最终 coremind-runtime npm 包摘要与 Provider 认证候选不一致"];
}

export async function createArtifactRecords(rootDirectory, files) {
  const records = [];
  for (const file of files) {
    const content = await readFile(file);
    const info = await stat(file);
    records.push({
      path: path.relative(rootDirectory, file).replaceAll("\\", "/"),
      size: info.size,
      sha256: createHash("sha256").update(content).digest("hex"),
    });
  }
  return records.sort((left, right) => left.path.localeCompare(right.path));
}

export function candidateJobIdentity(commit, environment = process.env) {
  const {
    GITHUB_SHA: workflowCommit,
    GITHUB_RUN_ID: runId,
    GITHUB_RUN_ATTEMPT: runAttempt,
    GITHUB_JOB: job,
  } = environment;
  if (!commit || commit !== workflowCommit || !runId || !runAttempt || !job) return undefined;
  return { commit, runId, runAttempt, job, platform: process.platform };
}

export async function verifyCandidateBundle(root, identity, version) {
  if (!identity) throw new Error("缺少当前候选任务身份");
  const manifest = JSON.parse(await readFile(path.join(root, "release-manifest.json"), "utf8"));
  if (
    manifest.schemaVersion !== 1 ||
    manifest.candidate !== true ||
    manifest.commit !== identity.commit ||
    manifest.version !== version ||
    !Object.entries(identity).every(([key, value]) => manifest.validatedInJob?.[key] === value)
  ) {
    throw new Error("候选制品与当前任务身份不一致");
  }
  const { pythonProjectNames } = await import("./verify-pypi-artifact.mjs");
  const expected = new Set([
    ...NPM_PUBLISH_ORDER.map((name) => `npm:${name}`),
    ...pythonProjectNames(version).map((name) => `python:${name}`),
    "source:coremind-source",
  ]);
  if (!Array.isArray(manifest.artifacts) || manifest.artifacts.length !== expected.size) {
    throw new Error("候选制品清单不完整");
  }
  const archivePaths = new Set();
  for (const record of manifest.artifacts) {
    if (
      !record ||
      typeof record.path !== "string" ||
      !/^(?:npm|python|source)\/[\w.-]+\.(?:tgz|whl|zip)$/u.test(record.path) ||
      !record.path.startsWith(`${record.kind}/`) ||
      archivePaths.has(record.path) ||
      !expected.delete(`${record.kind}:${record.name}`)
    ) {
      throw new Error("候选制品清单含未知或重复文件");
    }
    archivePaths.add(record.path);
  }
  const actual = await createArtifactRecords(
    root,
    [...archivePaths].map((file) => path.join(root, file)),
  );
  const claimed = new Map(manifest.artifacts.map((record) => [record.path, record]));
  for (const record of actual) {
    const entry = claimed.get(record.path);
    if (entry.size !== record.size || entry.sha256 !== record.sha256) {
      throw new Error(`候选制品摘要不一致：${record.path}`);
    }
  }
  return { ...identity, artifacts: actual };
}

export async function buildReleaseArtifacts(
  tag,
  {
    allowProviderNetworkWaiver = false,
    providerCertificationDirectory,
    providerCertificationCommit,
  } = {},
) {
  return buildArtifacts({
    tag,
    artifactRoot: releaseArtifactRoot,
    candidate: false,
    allowProviderNetworkWaiver,
    providerCertificationDirectory,
    providerCertificationCommit,
  });
}

export async function buildCandidateArtifacts() {
  return buildArtifacts({
    artifactRoot: candidateArtifactRoot,
    candidate: true,
  });
}

async function buildArtifacts({
  tag,
  artifactRoot,
  candidate,
  allowProviderNetworkWaiver = false,
  providerCertificationDirectory,
  providerCertificationCommit,
}) {
  const versionReport = await validateReleaseVersion(repositoryRoot);
  if (!versionReport.ready) {
    throw new Error(`发布版本不一致：\n- ${versionReport.blockers.join("\n- ")}`);
  }
  const version = versionReport.npmVersion;
  const headSha = git(["rev-parse", "HEAD"]).stdout.trim();
  const dirty = git(["status", "--porcelain", "--untracked-files=all"]).stdout.trim().length > 0;
  const blockers = candidate
    ? evaluateCandidateIdentity({ dirty })
    : evaluateReleaseIdentity({
        version,
        requestedTag: tag,
        headSha,
        tagSha: git(["rev-list", "-n", "1", tag], {
          allowFailure: true,
        }).stdout.trim(),
        dirty,
      });
  if (blockers.length > 0) throw new Error(`产物身份检查失败：\n- ${blockers.join("\n- ")}`);

  await resetArtifactDirectory(artifactRoot, candidate);
  const npmDirectory = path.join(artifactRoot, "npm");
  const pythonDirectory = path.join(artifactRoot, "python");
  const sourceDirectory = path.join(artifactRoot, "source");
  await Promise.all([
    mkdir(npmDirectory, { recursive: true }),
    mkdir(pythonDirectory, { recursive: true }),
    mkdir(sourceDirectory, { recursive: true }),
  ]);

  runNpm(["run", "build:python-worker"], repositoryRoot);
  const generatedDiff = git(["status", "--porcelain", "--untracked-files=all"]).stdout.trim();
  if (generatedDiff) {
    throw new Error(`构建改变了候选提交内容，拒绝发布：\n${generatedDiff}`);
  }
  let providerCertification;
  if (!candidate && providerCertificationDirectory) {
    if (!providerCertificationCommit) {
      throw new Error("严格 Provider 认证缺少候选提交");
    }
    providerCertification = await verifyProviderCertificationArtifact(
      providerCertificationDirectory,
      providerCertificationCommit,
    );
    const workerManifest = JSON.parse(
      await readFile(
        path.join(repositoryRoot, "python", "src", "coremind", "_worker", "manifest.json"),
        "utf8",
      ),
    );
    const certifiedIdentityBlockers = validateCertifiedRuntimeIdentity(providerCertification, {
      version,
      commit: providerCertificationCommit,
      runtimeArtifactSha256: createHash("sha256")
        .update(
          await readFile(
            path.join(repositoryRoot, "packages", "coremind-runtime", "dist", "index.js"),
          ),
        )
        .digest("hex"),
      runtimeDigest: `sha256:${workerManifest.bundleSha256}`,
    });
    if (certifiedIdentityBlockers.length > 0) {
      throw new Error(`Provider 认证身份检查失败：\n- ${certifiedIdentityBlockers.join("\n- ")}`);
    }
  }
  runNpm(
    candidate
      ? ["run", "release:preflight", "--", "--defer-provider-certification"]
      : providerCertification
        ? ["run", "release:preflight", "--", "--defer-provider-certification"]
        : [
            "run",
            "release:preflight",
            ...(allowProviderNetworkWaiver ? ["--", "--allow-provider-network-waiver"] : []),
          ],
    repositoryRoot,
  );

  runNpm(["run", "release:check-npm"], repositoryRoot);
  const npmArtifacts = [];
  for (const packageName of NPM_PUBLISH_ORDER) {
    const packed = runNpm(
      ["pack", "--workspace", packageName, "--pack-destination", npmDirectory, "--json"],
      repositoryRoot,
      false,
    );
    const payload = JSON.parse(packed.stdout);
    const filename = payload[0]?.filename;
    if (typeof filename !== "string") throw new Error(`${packageName} 未生成 tarball`);
    npmArtifacts.push({
      kind: "npm",
      name: packageName,
      file: path.join(npmDirectory, filename),
    });
  }
  run(
    process.execPath,
    ["scripts/validate-npm-tarballs.mjs", "--directory", npmDirectory],
    repositoryRoot,
  );

  const { pythonProjectNames, pythonArtifactRecords } = await import("./verify-pypi-artifact.mjs");
  const projects = pythonProjectNames(version);
  runPython(["-m", "build", "--wheel", "--outdir", pythonDirectory, "python"]);
  for (const name of projects.slice(1)) {
    const directory = name.slice("coremind-".length, -"-mcp".length);
    // 同版本组件可随多个 CoreMind 版本发布；固定构建后端和 ZIP 时间以复用相同字节。
    runPython(
      [
        "-m",
        "build",
        "--wheel",
        "--dependency-constraints-txt",
        "scripts/component-wheel-constraints.txt",
        "--outdir",
        pythonDirectory,
        `components/${directory}`,
      ],
      { SOURCE_DATE_EPOCH: "315532800" },
    );
  }
  const pythonArtifacts = pythonArtifactRecords(
    pythonDirectory,
    await readdir(pythonDirectory),
    version,
  );
  runPython(["-m", "twine", "check", ...pythonArtifacts.map((item) => item.file)]);
  runPython(["-X", "utf8", "scripts/check-python-wheel.py", pythonArtifacts[0].file]);
  if (pythonArtifacts.length > 1) {
    runPython([
      "-X",
      "utf8",
      "scripts/check-component-wheels.py",
      ...pythonArtifacts.slice(1).map((item) => item.file),
    ]);
  }

  const source = path.join(sourceDirectory, `coremind-${version}-source.zip`);
  git([
    "archive",
    "--format=zip",
    `--prefix=coremind-${version}-source/`,
    `--output=${source}`,
    "HEAD",
  ]);
  run(
    process.execPath,
    ["scripts/validate-source-archive.mjs", "--archive", source],
    repositoryRoot,
  );

  const distributables = [
    ...npmArtifacts,
    ...pythonArtifacts,
    { kind: "source", name: "coremind-source", file: source },
  ];
  const records = await createArtifactRecords(
    artifactRoot,
    distributables.map((item) => item.file),
  );
  const metadata = records.map((record) => {
    const sourceItem = distributables.find(
      (item) => path.resolve(item.file) === path.resolve(artifactRoot, record.path),
    );
    return {
      ...record,
      kind: sourceItem.kind,
      name: sourceItem.name,
      version: sourceItem.version ?? version,
    };
  });
  if (allowProviderNetworkWaiver) {
    const waiver = JSON.parse(
      await readFile(
        path.join(
          repositoryRoot,
          "docs",
          "release",
          "evidence",
          "v0.7.0-provider-network-waiver.json",
        ),
        "utf8",
      ),
    );
    const waiverBlockers = validateWaivedRuntimePackage(metadata, waiver.finalRuntimePackageSha256);
    if (waiverBlockers.length > 0) {
      throw new Error(`Provider 网络豁免发布物检查失败：\n- ${waiverBlockers.join("\n- ")}`);
    }
  }
  if (providerCertification) {
    const certificationBlockers = validateCertifiedRuntimePackage(
      metadata,
      providerCertification.candidateArtifactSha256,
    );
    if (certificationBlockers.length > 0) {
      throw new Error(`Provider 认证发布物检查失败：\n- ${certificationBlockers.join("\n- ")}`);
    }
  }
  const validatedInJob = candidate ? candidateJobIdentity(headSha) : undefined;
  const manifest = {
    schemaVersion: 1,
    version,
    pythonVersion: versionReport.pythonVersion,
    npmDistTag: selectNpmDistTag(version),
    ...(candidate ? { candidate: true } : { tag }),
    commit: headSha,
    builtAt: new Date().toISOString(),
    artifacts: metadata,
    ...(validatedInJob && { validatedInJob }),
  };
  await writeFile(
    path.join(artifactRoot, "release-manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  await writeFile(
    path.join(artifactRoot, "SHA256SUMS.txt"),
    `${metadata.map((item) => `${item.sha256}  ${item.path}`).join("\n")}\n`,
    "utf8",
  );
  console.log(
    `${candidate ? "候选" : "发布"}产物构建完成：${version}，${metadata.length} 个文件，提交 ${headSha.slice(0, 12)}`,
  );
  return { artifactRoot, manifest };
}

async function resetArtifactDirectory(artifactRoot, candidate) {
  const resolved = path.resolve(artifactRoot);
  const expected = candidate ? candidateArtifactRoot : releaseArtifactRoot;
  if (resolved !== expected) {
    throw new Error(`拒绝清理非预期目录：${resolved}`);
  }
  await rm(resolved, { recursive: true, force: true });
  await mkdir(resolved, { recursive: true });
}

function runNpm(args, cwd, echo = true) {
  const npmCli = process.env.npm_execpath;
  return npmCli
    ? run(process.execPath, [npmCli, ...args], cwd, false, echo)
    : run(
        process.platform === "win32" ? "npm.cmd" : "npm",
        args,
        cwd,
        process.platform === "win32",
        echo,
      );
}

function runPython(args, env) {
  return run(
    process.platform === "win32" ? "python.exe" : "python",
    args,
    repositoryRoot,
    false,
    true,
    false,
    env,
  );
}

function git(args, options = {}) {
  return run(
    "git",
    args,
    repositoryRoot,
    false,
    options.echo ?? true,
    options.allowFailure ?? false,
  );
}

function run(command, args, cwd, shell = false, echo = true, allowFailure = false, env) {
  const completed = spawnSync(command, args, {
    cwd,
    shell,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0", ...env },
  });
  if (echo && completed.stdout) process.stdout.write(completed.stdout);
  if (echo && completed.stderr) process.stderr.write(completed.stderr);
  if (!allowFailure && completed.status !== 0) {
    throw new Error(`命令失败（${completed.status}）：${command} ${args.join(" ")}`);
  }
  return completed;
}

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const tagIndex = process.argv.indexOf("--tag");
  const tag = tagIndex >= 0 ? process.argv[tagIndex + 1] : process.env.COREMIND_RELEASE_TAG;
  if (!tag) throw new Error("请通过 --tag vX.Y.Z 或 COREMIND_RELEASE_TAG 指定发布标签");
  const providerCertificationIndex = process.argv.indexOf("--provider-certification-directory");
  const providerCertificationCommitIndex = process.argv.indexOf("--provider-certification-commit");
  await buildReleaseArtifacts(tag, {
    allowProviderNetworkWaiver: process.argv.includes("--allow-provider-network-waiver"),
    providerCertificationDirectory:
      providerCertificationIndex >= 0 ? process.argv[providerCertificationIndex + 1] : undefined,
    providerCertificationCommit:
      providerCertificationCommitIndex >= 0
        ? process.argv[providerCertificationCommitIndex + 1]
        : undefined,
  });
}
