import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createArtifactRecords } from "./release-artifacts.mjs";

export async function verifyPublicArtifacts(manifest, directory) {
  const source = manifest.artifacts.filter((item) => item.kind === "source");
  if (source.length !== 1 || source[0].path !== `source/coremind-${manifest.version}-source.zip`) {
    throw new Error("发布清单必须包含同版本的独立源码包");
  }
  for (const artifact of manifest.artifacts) {
    const [actual] = await createArtifactRecords(directory, [path.join(directory, artifact.path)]);
    if (actual.size !== artifact.size || actual.sha256 !== artifact.sha256) {
      throw new Error(`公开制品校验失败：${artifact.path}`);
    }
    console.log(`${actual.sha256}  ${actual.path} (${actual.size} bytes)`);
  }
}

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const [, , manifestFile, directory] = process.argv;
  await verifyPublicArtifacts(JSON.parse(await readFile(manifestFile, "utf8")), directory);
}
