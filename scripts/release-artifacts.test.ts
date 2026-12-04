import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  candidateJobIdentity,
  createArtifactRecords,
  evaluateCandidateIdentity,
  evaluateReleaseIdentity,
  selectNpmDistTag,
  validateCertifiedRuntimeIdentity,
  validateCertifiedRuntimePackage,
  validateWaivedRuntimePackage,
  verifyCandidateBundle,
} from "./release-artifacts.mjs";
import { verifyPublicArtifacts } from "./verify-public-artifacts.mjs";
import { pythonArtifactRecords } from "./verify-pypi-artifact.mjs";

describe("同提交发布物", () => {
  it("仅复用同提交与任务中完整回装过且字节一致的候选制品", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "coremind-candidate-evidence-"));
    try {
      const commit = "2".repeat(40);
      const identity = candidateJobIdentity(commit, {
        GITHUB_SHA: commit,
        GITHUB_RUN_ID: "100",
        GITHUB_RUN_ATTEMPT: "1",
        GITHUB_JOB: "candidate",
      })!;
      const version = "2.4.0";
      const manifestFile = path.join(root, "release-manifest.json");
      const specs = [
        ...["config", "protocol", "tools", "templates", "runtime", "ai", "worker", "cli"].map(
          (name) => ["npm", `coremind-${name}`, "tgz"],
        ),
        ...["ai", "knowledge-mcp", "memory-mcp", "ontology-mcp"].map((name) => [
          "python",
          `coremind-${name}`,
          "whl",
        ]),
        ["source", "coremind-source", "zip"],
      ];
      const artifacts = [];
      for (const [kind, name, extension] of specs) {
        const file = path.join(root, kind!, `${name}.${extension}`);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, name!, "utf8");
        artifacts.push({ ...(await createArtifactRecords(root, [file]))[0], kind, name });
      }
      const manifest = {
        schemaVersion: 1,
        candidate: true,
        commit,
        version,
        artifacts,
        validatedInJob: identity,
      };
      await expect(verifyCandidateBundle(root, identity, version)).rejects.toThrow("ENOENT");
      writeFileSync(manifestFile, JSON.stringify(manifest), "utf8");
      await expect(verifyCandidateBundle(root, identity, version)).resolves.toMatchObject(identity);
      await expect(verifyCandidateBundle(root, undefined, version)).rejects.toThrow("任务身份");
      await expect(
        verifyCandidateBundle(root, { ...identity, runAttempt: "2" }, version),
      ).rejects.toThrow("任务身份不一致");
      writeFileSync(path.join(root, "npm", "coremind-ai.tgz"), "COREMIND-AI", "utf8");
      await expect(verifyCandidateBundle(root, identity, version)).rejects.toThrow("摘要不一致");
      writeFileSync(
        manifestFile,
        JSON.stringify({ ...manifest, artifacts: artifacts.slice(1) }),
        "utf8",
      );
      await expect(verifyCandidateBundle(root, identity, version)).rejects.toThrow("清单不完整");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("要求版本、标签、HEAD 与标签提交完全一致", () => {
    expect(
      evaluateReleaseIdentity({
        version: "0.2.0-rc.1",
        requestedTag: "v0.2.0-rc.1",
        headSha: "abc",
        tagSha: "abc",
        dirty: false,
      }),
    ).toEqual([]);
    expect(
      evaluateReleaseIdentity({
        version: "0.2.0-rc.1",
        requestedTag: "v0.2.0-rc.2",
        headSha: "abc",
        tagSha: "def",
        dirty: true,
      }).join("\n"),
    ).toContain("标签");
  });

  it("候选产物不要求 Tag，但仍拒绝脏工作区", () => {
    expect(evaluateCandidateIdentity({ dirty: false })).toEqual([]);
    expect(evaluateCandidateIdentity({ dirty: true })).toEqual(["Git 工作区不干净"]);
  });

  it("预发布版本使用 next，稳定版本使用 latest", () => {
    expect(selectNpmDistTag("0.2.0-rc.1")).toBe("next");
    expect(selectNpmDistTag("0.2.0-beta.2")).toBe("next");
    expect(selectNpmDistTag("0.2.0")).toBe("latest");
  });

  it("记录 SDK 与各组件的实际 wheel 版本并拒绝错包", () => {
    const files = [
      "coremind_ai-2.1.0rc1",
      "coremind_knowledge_mcp-0.1.0",
      "coremind_memory_mcp-0.1.2",
      "coremind_ontology_mcp-0.2.0",
    ].map((stem) => `${stem}-py3-none-any.whl`);
    expect(pythonArtifactRecords("python", files, "2.1.0-rc.1").map((a) => a.version)).toEqual([
      "2.1.0-rc.1",
      "0.1.0",
      "0.1.2",
      "0.2.0",
    ]);
    expect(() => pythonArtifactRecords("python", files, "2.1.0")).toThrow("SDK wheel");
    expect(() => pythonArtifactRecords("python", files.slice(0, 3), "2.1.0-rc.1")).toThrow("数量");
    expect(() =>
      pythonArtifactRecords("python", [files[0], files[1], files[2], files[2]], "2.1.0-rc.1"),
    ).toThrow("coremind-ontology-mcp");
  });

  it("为实际文件生成相对路径、大小和 SHA-256", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "coremind-release-artifacts-"));
    mkdirSync(path.join(root, "npm"));
    const file = path.join(root, "npm", "coremind-config.tgz");
    writeFileSync(file, "artifact", "utf8");

    const records = await createArtifactRecords(root, [file]);

    expect(records).toEqual([
      {
        path: "npm/coremind-config.tgz",
        size: 8,
        sha256: createHash("sha256").update("artifact").digest("hex"),
      },
    ]);
  });

  it("公开源码包必须存在，且大小与摘要均符合正式清单", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "coremind-public-source-"));
    const relativePath = "source/coremind-2.3.0-source.zip";
    const file = path.join(root, relativePath);
    try {
      mkdirSync(path.dirname(file));
      writeFileSync(file, "artifact", "utf8");
      const [record] = await createArtifactRecords(root, [file]);
      const artifact = { ...record, kind: "source" };
      const manifest = { version: "2.3.0", artifacts: [artifact] };
      await verifyPublicArtifacts(manifest, root);
      await expect(verifyPublicArtifacts({ ...manifest, artifacts: [] }, root)).rejects.toThrow(
        "独立源码包",
      );
      await expect(
        verifyPublicArtifacts({ ...manifest, artifacts: [{ ...artifact, size: 0 }] }, root),
      ).rejects.toThrow("校验失败");
      writeFileSync(file, "ARTIFACT", "utf8");
      await expect(verifyPublicArtifacts(manifest, root)).rejects.toThrow("校验失败");
      rmSync(file);
      await expect(verifyPublicArtifacts(manifest, root)).rejects.toThrow("ENOENT");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("网络豁免只接受获批的 coremind-runtime 包摘要", () => {
    const approved = "a".repeat(64);
    const artifacts = [
      { kind: "npm", name: "coremind-runtime", sha256: approved },
      { kind: "npm", name: "coremind-cli", sha256: "b".repeat(64) },
    ];

    expect(validateWaivedRuntimePackage(artifacts, approved)).toEqual([]);
    expect(validateWaivedRuntimePackage(artifacts, "c".repeat(64)).join("\n")).toContain(
      "摘要不一致",
    );
    expect(validateWaivedRuntimePackage([], approved).join("\n")).toContain("缺少");
  });

  it("严格 Provider 证据必须绑定当前版本、提交与最终 Runtime", () => {
    const certification = {
      version: "0.7.1",
      commit: "a".repeat(40),
      runtimeArtifactSha256: "b".repeat(64),
      candidateArtifactSha256: "c".repeat(64),
      runtimeDigest: `sha256:${"d".repeat(64)}`,
    };
    expect(
      validateCertifiedRuntimeIdentity(certification, {
        version: "0.7.1",
        commit: "a".repeat(40),
        runtimeArtifactSha256: "b".repeat(64),
        runtimeDigest: `sha256:${"d".repeat(64)}`,
      }),
    ).toEqual([]);
    expect(
      validateCertifiedRuntimeIdentity(certification, {
        version: "0.7.1",
        commit: "e".repeat(40),
        runtimeArtifactSha256: "b".repeat(64),
        runtimeDigest: `sha256:${"d".repeat(64)}`,
      }).join("\n"),
    ).toContain("提交");
    expect(
      validateCertifiedRuntimePackage(
        [{ kind: "npm", name: "coremind-runtime", sha256: "c".repeat(64) }],
        certification.candidateArtifactSha256,
      ),
    ).toEqual([]);
    expect(validateCertifiedRuntimePackage([], certification.candidateArtifactSha256)).toHaveLength(
      1,
    );
  });
});
