"""在全新回环实例验收 Hindsight 部署、旧备份恢复和网关切换。"""

import argparse
import asyncio
import hashlib
import importlib.metadata
import json
import os
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

import httpx2 as httpx

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from check_component import recall


MODEL_FILES = {
    "model_quantized.onnx": "16de7ea1146ca427e14938ec3e9abfdcaff0e6ac76434cd693ac35d761250bcb",
    "tokenizer.json": "249df0778f236f6ece390de0de746838ef25b9d6954b68c2ee71249e0a9d8fd4",
}
READ = "COREMIND_MEMORY_AUTHORIZATION"
OTHER = "COREMIND_MEMORY_OTHER_AUTHORIZATION"
ADMIN = "COREMIND_MEMORY_ADMIN_AUTHORIZATION"
BANK = "subject-a"
FORGOTTEN = "forgotten-after-backup"
CONTROL = "kept-after-restore"
EXPERIENCE = "confirmed-linked-experience"
TEXT = "校验条目：资料摘要使用琥珀色表格。"
CONTROL_TEXT = "校验条目：专题档案仅提供只读副本。"
EXPERIENCE_TEXT = "合成经验：发送专题档案摘要前核对任务范围。"


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def port_on_loopback():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def wait_ready(client, proc, url, token=None):
    deadline = time.monotonic() + 120
    headers = {"Authorization": token} if token else {}
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            raise RuntimeError("服务提前退出，请检查演练日志")
        try:
            if client.get(url, headers=headers, timeout=2).status_code == 200:
                return
        except httpx.TransportError:
            pass
        time.sleep(0.5)
    raise TimeoutError("服务未就绪，请检查演练日志")


@contextmanager
def serve(command, env, cwd, log):
    with log.open("wb") as stream:
        proc = subprocess.Popen(
            command, env=env, cwd=cwd, stdin=subprocess.DEVNULL,
            stdout=stream, stderr=subprocess.STDOUT,
        )
        try:
            yield proc
        finally:
            if proc.poll() is None:
                if os.name == "nt":
                    # Windows 虚拟环境重定向器可能另启 Python 子进程。
                    subprocess.run(
                        ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                        capture_output=True, check=False, timeout=15,
                    )
                else:
                    proc.terminate()
                proc.wait(timeout=30)


def exercise(args, work, http):
    for name, expected in MODEL_FILES.items():
        if digest(args.model_dir / name) != expected:
            raise ValueError(f"验收模型摘要不符：{name}")
    native_python = args.native_python or sys.executable
    hindsight = subprocess.check_output(
        [native_python, "-I", "-c", "from importlib.metadata import version; print(version('hindsight-api-slim'))"],
        text=True, encoding="utf-8",
    ).strip()
    gateway_version = importlib.metadata.version("coremind-memory-mcp")
    if hindsight != importlib.metadata.version("hindsight-client") or hindsight not in {"1.2.3", "1.3.1"}:
        raise ValueError("演练需要配对安装 Hindsight API 与客户端 1.3.1 或历史基线 1.2.3")
    if args.previous_python is not None:
        previous = subprocess.check_output([
            args.previous_python, "-I", "-c", "from importlib.metadata import version; "
            "print(version('hindsight-api-slim'), version('hindsight-client'))",
        ], text=True, encoding="utf-8").strip()
        if previous != "1.2.3 1.2.3" or hindsight != "1.3.1":
            raise ValueError("配对升级演练需要旧环境 1.2.3 和当前环境 1.3.1")
    source_python = args.previous_python or sys.executable
    if args.previous_source is not None and not (args.previous_source / "memory_server.py").is_file():
        raise ValueError("请提供已验签的 CoreMind 2.0.0 源码示例目录")

    pgdata = work / "pgdata"
    tokenizer = work / "tokenizer"
    tokenizer.mkdir()
    shutil.copyfile(args.model_dir / "tokenizer.json", tokenizer / "tokenizer.json")
    (tokenizer / "config.json").write_text('{"model_type":"xlm-roberta"}\n', encoding="utf-8")
    bindings_path = work / "bindings.json"
    shutil.copyfile(HERE / "bindings.example.json", bindings_path)
    previous_bindings = work / "bindings-read-only.json"
    if args.previous_source is not None:
        bindings = json.loads(bindings_path.read_text(encoding="utf-8"))
        bindings["administrators"] = []
        previous_bindings.write_text(json.dumps(bindings, ensure_ascii=False), encoding="utf-8")

    db_port = port_on_loopback()
    password = secrets.token_hex(32)
    grants = {name: "Bearer " + secrets.token_hex(24) for name in (READ, OTHER, ADMIN)}
    env = {key: value for key, value in os.environ.items() if key.upper() in {
        "PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA",
        "HOME", "COMSPEC", "SYSTEMDRIVE", "PROGRAMFILES", "PROGRAMFILES(X86)", "NUMBER_OF_PROCESSORS",
        "PROCESSOR_ARCHITECTURE", "LD_LIBRARY_PATH", "DYLD_LIBRARY_PATH",
    }}
    env.update(
        NO_PROXY="127.0.0.1,localhost", PYTHONUTF8="1", HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1",
        HF_HUB_DISABLE_TELEMETRY="1", OTEL_SDK_DISABLED="true", DO_NOT_TRACK="1",
    )
    postgres_env = dict(env, PGHOST="127.0.0.1", PGPORT=str(db_port), PGUSER="hindsight", PGPASSWORD=password,
                        PGCLIENTENCODING="UTF8")

    def pg(tool, *params):
        exe = args.pg_bin / (tool + (".exe" if os.name == "nt" else ""))
        command = [exe, *map(str, params)]
        log_path = work / "postgres-tools.log"
        if tool == "pg_ctl":
            # Windows 后台实例会继承管道句柄，用文件接收 pg_ctl 的输出。
            with log_path.open("ab") as log:
                subprocess.run(command, env=postgres_env, cwd=work, stdin=subprocess.DEVNULL,
                               stdout=log, stderr=subprocess.STDOUT, timeout=90, check=True)
            return None
        result = subprocess.run(
            command, env=postgres_env, cwd=work, capture_output=True, timeout=90,
        )
        with log_path.open("ab") as log:
            log.write(result.stdout + result.stderr)
        result.check_returncode()
        return result.stdout.decode("utf-8").strip()

    def sql(database, query):
        return pg("psql", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-d", database, "-c", query)

    @contextmanager
    def native(database, log_name=None):
        port = port_on_loopback()
        url = f"http://127.0.0.1:{port}"
        native_env = dict(
            env, HINDSIGHT_API_DATABASE_URL=f"postgresql://hindsight:{password}@127.0.0.1:{db_port}/{database}",
            HINDSIGHT_API_LLM_PROVIDER="none", HINDSIGHT_API_EMBEDDINGS_PROVIDER="onnx",
            HINDSIGHT_API_EMBEDDINGS_ONNX_MODEL_PATH=str(args.model_dir / "model_quantized.onnx"),
            HINDSIGHT_API_EMBEDDINGS_ONNX_TOKENIZER_NAME_OR_PATH=str(tokenizer),
            HINDSIGHT_API_EMBEDDINGS_ONNX_OUTPUT_NAME="dense_vecs", HINDSIGHT_API_EMBEDDINGS_ONNX_DIMENSIONS="1024",
            HINDSIGHT_API_RERANKER_PROVIDER="rrf", HINDSIGHT_API_ENABLE_AUTO_CONSOLIDATION="false",
            HINDSIGHT_API_LLM_TRACE_ENABLED="false", HINDSIGHT_API_RETAIN_EXTRACTION_MODE="chunks",
            HINDSIGHT_API_LLM_TRACE_DELETE_WITH_DOCUMENT="true",
        )
        begin = time.monotonic()
        python = args.previous_python if database == "cm_source" and args.previous_python else native_python
        cmd = [python, "-I", "-B", "-X", "utf8", "-m", "hindsight_api.main", "--host", "127.0.0.1", "--port", str(port)]
        with serve(cmd, native_env, work, work / f"{log_name or database}.log") as proc:
            wait_ready(http, proc, url + "/health/ready")
            yield url, round(time.monotonic() - begin, 3)

    @contextmanager
    def gateway(native_url, stage, previous=False, receipts=None, python=sys.executable):
        port = port_on_loopback()
        url = f"http://127.0.0.1:{port}"
        entry = [args.previous_source / "memory_server.py"] if previous else ["-I", "-m", "coremind_memory_mcp.server"]
        interpreter = (args.previous_python or native_python) if previous else python
        cmd = [interpreter, "-B", "-X", "utf8", *entry, "--hindsight-url", native_url,
               "--config", previous_bindings if previous else bindings_path,
               "--state", receipts or work / "receipts.json", "--port", str(port)]
        with serve(cmd, dict(env, **grants), work, work / f"{stage}.log") as proc:
            wait_ready(http, proc, url + "/health", grants[READ])
            assert http.get(url + "/health").status_code == 401
            yield url
        try:
            http.get(url + "/health", timeout=1)
        except httpx.TransportError:
            pass
        else:
            raise RuntimeError("演练网关端口停止后仍响应")

    def post(url, action, body, expected=200):
        result = http.post(f"{url}/admin/{action}", headers={"Authorization": grants[ADMIN]}, json=body)
        assert result.status_code == expected, (action, result.status_code)
        return result.json()

    def verify_hit(url, target, text, exists=True, version=1):
        hits = asyncio.run(recall(url, grants[READ], text))
        matches = [hit for hit in hits if hit["documentId"] == target]
        if exists:
            assert len(matches) == 1 and matches[0]["text"] == text
            assert matches[0]["bankId"] == BANK and matches[0]["version"] == version
            assert matches[0]["source"]["ref"] == "fixture:host-confirmed"
            return matches[0]
        else:
            assert not matches

    def verify_pending_review(url, evidence):
        verify_hit(url, EXPERIENCE, EXPERIENCE_TEXT, exists=False)
        assert post(url, "review-status", {"bankId": BANK}) == {"pendingReview": [
            {"documentId": EXPERIENCE, "version": 1, "evidence": evidence}
        ]}

    def rows(database, table, column):
        return int(sql(database, f"SELECT count(*) FROM {table} WHERE bank_id = '{BANK}' AND {column} = '{FORGOTTEN}'"))

    def inventory(database):
        return json.loads(sql(database, f"""
            SELECT json_build_object(
                'documents', (SELECT count(*) FROM documents WHERE bank_id = '{BANK}'),
                'memoryUnits', (SELECT count(*) FROM memory_units WHERE bank_id = '{BANK}'),
                'indexMethods', (SELECT json_object_agg(method, count) FROM (
                    SELECT am.amname AS method, count(*) AS count
                    FROM pg_class i JOIN pg_am am ON am.oid = i.relam
                    JOIN pg_namespace n ON n.oid = i.relnamespace
                    WHERE i.relkind = 'i' AND n.nspname = 'public' GROUP BY am.amname
                ) indexes))"""))

    def body(target, text):
        return {"bankId": BANK, "documentId": target, "expectedVersion": 0, "text": text,
                "source": "fixture:host-confirmed", "occurredAt": "2026-01-01", "kind": "fact"}

    pwfile = work / "initdb.secret"
    try:
        pwfile.write_text(password + "\n", encoding="utf-8")
        pg("initdb", "-D", pgdata, "-U", "hindsight", "-A", "scram-sha-256", f"--pwfile={pwfile}",
           "--encoding=UTF8", "--no-locale")
    finally:
        pwfile.unlink(missing_ok=True)
    try:
        pg("pg_ctl", "-D", pgdata, "-l", work / "postgres.log", "-o",
           f"-h 127.0.0.1 -p {db_port}", "-w", "-t", "60", "start")
        pg("pg_isready", "-d", "postgres")
        if Path(sql("postgres", "SHOW data_directory")).resolve() != pgdata.resolve():
            raise RuntimeError("PostgreSQL 目录与演练实例不匹配")
        version = sql("postgres", "SHOW server_version")
        supported = {"18.1": "0.8.5", "18.7": "0.8.7"}
        if version.split()[0] not in supported or (args.restore_port and version.split()[0] != "18.1"):
            raise ValueError("验收需要 PostgreSQL 18.1 或 18.7，跨版本演练的源库须为 18.1")
        sql("postgres", "CREATE DATABASE cm_source")
        vector = sql("cm_source", "CREATE EXTENSION vector; SELECT extversion FROM pg_extension WHERE extname = 'vector'")
        vector = vector.splitlines()[-1]
        if vector != supported[version.split()[0]]:
            raise ValueError(f"PostgreSQL {version} 的演练需要 pgvector {supported[version.split()[0]]}")
        source_identity = sql("postgres", "SELECT system_identifier FROM pg_control_system()")
        target = {"bankId": BANK, "documentId": FORGOTTEN}
        evidence = [{"documentId": doc, "version": 1} for doc in (FORGOTTEN, CONTROL)]
        experience = {**body(EXPERIENCE, EXPERIENCE_TEXT), "kind": "experience", "evidence": evidence}
        dump = work / "postgres-before-forget.dump"
        with native("cm_source") as (url, native_seconds):
            with gateway(url, "initial-gateway", python=source_python) as entry:
                for document_id, text in [(FORGOTTEN, TEXT), (CONTROL, CONTROL_TEXT)]:
                    assert post(entry, "retain", body(document_id, text))["version"] == 1
                verify_hit(entry, FORGOTTEN, TEXT)
                assert asyncio.run(recall(entry, grants[OTHER], TEXT)) == []
                if args.experience_review:
                    assert post(entry, "retain", experience)["version"] == 1
                    assert verify_hit(entry, EXPERIENCE, EXPERIENCE_TEXT)["evidence"] == evidence
            # 停止网关写入后，备份同一时点的数据库和回执。
            at_backup = inventory("cm_source")
            shutil.copyfile(work / "receipts.json", work / "receipts-at-backup.json")
            backup_start = time.monotonic()
            pg("pg_dump", "--format=custom", "--no-owner", "--no-privileges", "-f", dump, "-d", "cm_source")
            backup_seconds = round(time.monotonic() - backup_start, 3)
            with gateway(url, "restarted-gateway", python=source_python) as entry:
                verify_hit(entry, FORGOTTEN, TEXT)
                assert post(entry, "forget", target)["status"] == "forgotten"
                verify_hit(entry, FORGOTTEN, TEXT, exists=False)
                if args.experience_review:
                    verify_pending_review(entry, evidence)
            assert rows("cm_source", "documents", "id") == rows("cm_source", "memory_units", "document_id") == 0

        restored_version = version
        if args.restore_port:
            # 保留源数据目录与遗忘后的回执，用于验证原服务可独立回退。
            source_connection = (db_port, password)
            rollback_receipts = work / "receipts-for-source-rollback.json"
            shutil.copyfile(work / "receipts.json", rollback_receipts)
            pg("pg_ctl", "-D", pgdata, "-m", "fast", "-w", "stop")
            db_port, password = args.restore_port, os.environ["COREMIND_RESTORE_PGPASSWORD"]
            postgres_env.update(PGPORT=str(db_port), PGPASSWORD=password)
            restored_version = sql("postgres", "SHOW server_version")
            target_identity = sql("postgres", "SELECT system_identifier FROM pg_control_system()")
            target_vector = sql("postgres", "SELECT default_version FROM pg_available_extensions WHERE name = 'vector'")
            if (restored_version.split()[0], target_vector) != ("18.7", "0.8.7") or target_identity == source_identity:
                raise ValueError("恢复目标必须是独立的 PostgreSQL 18.7 / pgvector 0.8.7 演练实例")
        sql("postgres", "CREATE DATABASE cm_restored TEMPLATE template0")
        restore_start = time.monotonic()
        pg("pg_restore", "--exit-on-error", "--single-transaction", "--no-owner", "--no-privileges",
           "-d", "cm_restored", dump)
        restore_seconds = round(time.monotonic() - restore_start, 3)
        restored_vector = sql("cm_restored", "SELECT extversion FROM pg_extension WHERE extname = 'vector'")
        assert restored_vector == supported[restored_version.split()[0]]
        after_restore = inventory("cm_restored")
        assert at_backup == after_restore, (at_backup, after_restore)
        assert rows("cm_restored", "documents", "id") == 1 and rows("cm_restored", "memory_units", "document_id") > 0
        with native("cm_restored") as (url, restored_native_seconds):
            with gateway(url, "restored-gateway") as entry:
                # 保留最新回执，避免恢复的旧行在重放遗忘前被召回。
                verify_hit(entry, FORGOTTEN, TEXT, exists=False)
                verify_hit(entry, CONTROL, CONTROL_TEXT)
                assert asyncio.run(recall(entry, grants[OTHER], CONTROL_TEXT)) == []
                if args.experience_review:
                    verify_pending_review(entry, evidence)
                    assert post(entry, "retain", experience)["status"] == "pending_review"
                post(entry, "retain", body(FORGOTTEN, TEXT), expected=409)
                for _ in range(2):
                    assert post(entry, "forget", target)["status"] == "forgotten"
                assert rows("cm_restored", "documents", "id") == rows("cm_restored", "memory_units", "document_id") == 0
                verify_hit(entry, CONTROL, CONTROL_TEXT)
            if args.previous_source is not None:
                with gateway(url, "rollback-2.0", previous=True) as entry:
                    verify_hit(entry, FORGOTTEN, TEXT, exists=False)
                    verify_hit(entry, CONTROL, CONTROL_TEXT)
                    if args.experience_review:
                        verify_hit(entry, EXPERIENCE, EXPERIENCE_TEXT, exists=False)
                        post(entry, "retain", experience, expected=401)
            if args.previous_source is not None or args.experience_review:
                with gateway(url, "upgraded-gateway") as entry:
                    verify_hit(entry, FORGOTTEN, TEXT, exists=False)
                    verify_hit(entry, CONTROL, CONTROL_TEXT)
                    if args.experience_review:
                        verify_pending_review(entry, evidence)
                        assert post(entry, "correct", {**experience, "expectedVersion": 1, "evidence": evidence[1:]}) == {
                            "documentId": EXPERIENCE, "version": 2, "status": "active",
                        }
                        assert verify_hit(entry, EXPERIENCE, EXPERIENCE_TEXT, version=2)["evidence"] == evidence[1:]
                        assert post(entry, "review-status", {"bankId": BANK}) == {"pendingReview": []}
        if args.restore_port:
            db_port, password = source_connection
            postgres_env.update(PGPORT=str(db_port), PGPASSWORD=password)
            pg("pg_ctl", "-D", pgdata, "-l", work / "postgres.log", "-o",
               f"-h 127.0.0.1 -p {db_port}", "-w", "-t", "60", "start")
            assert sql("postgres", "SELECT system_identifier FROM pg_control_system()") == source_identity
            with native("cm_source", log_name="rollback-source") as (url, _):
                with gateway(url, "source-rollback", receipts=rollback_receipts, python=source_python) as entry:
                    verify_hit(entry, FORGOTTEN, TEXT, exists=False)
                    verify_hit(entry, CONTROL, CONTROL_TEXT)
                    assert asyncio.run(recall(entry, grants[OTHER], CONTROL_TEXT)) == []
                    if args.experience_review:
                        verify_pending_review(entry, evidence)
        result = {
            "postgres": version, "pgvector": vector, "hindsight": hindsight, "gateway": gateway_version,
            "restoredPostgres": restored_version, "restoredPgvector": restored_vector,
            "atBackup": at_backup, "afterRestore": after_restore,
            "platform": sys.platform, "python": sys.version.split()[0], "workDir": str(work),
            "backupSha256": digest(dump), "backupBytes": dump.stat().st_size,
            "receiptsAtBackupSha256": digest(work / "receipts-at-backup.json"),
            "latestReceiptsSha256": digest(work / "receipts.json"),
            "durationSeconds": {"hindsightReady": native_seconds, "restoreHindsightReady": restored_native_seconds,
                                "pgDump": backup_seconds, "pgRestore": restore_seconds},
            "verified": ["ready-and-authenticated-recall", "isolated-reader", "restart-preserves-recall",
                         "restored-old-rows", "latest-receipts-block-old-data", "replay-forgetting-twice",
                         "native-deletion", "control-still-readable", "gateway-stops"],
        }
        if args.restore_port:
            result["verified"].append("independent-patch-restore-and-original-directory-rollback")
        if args.previous_python is not None:
            result["sourceHindsight"] = "1.2.3"
            result["verified"].append("paired-hindsight-upgrade")
        if args.previous_source is not None:
            result["verified"].append(f"rollback-2.0.0-and-upgrade-{gateway_version}")
        if args.experience_review:
            result["verified"].extend(["active-multiple-evidence", "pending-review-after-forget-and-restore",
                                       "old-confirmation-does-not-reactivate", "host-review-issues-new-version"])
            if args.previous_source is not None:
                result["verified"].append("old-read-only-gateway-hides-pending-experience")
    finally:
        if (pgdata / "postmaster.pid").exists():
            pg("pg_ctl", "-D", pgdata, "-m", "fast", "-w", "stop")
    if (pgdata / "postmaster.pid").exists():
        raise RuntimeError("演练 PostgreSQL 未停止")
    result["verified"].append("postgres-stops")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pg-bin", type=Path, required=True)
    parser.add_argument("--restore-port", type=int, help="独立 PostgreSQL 18.7 回环实例端口，用 hindsight 用户恢复")
    parser.add_argument("--model-dir", type=Path, required=True)
    parser.add_argument("--previous-source", type=Path)
    parser.add_argument("--native-python", type=Path, help="独立 Hindsight API 环境的解释器")
    parser.add_argument("--previous-python", type=Path, help="用于源库及回退的 Hindsight 1.2.3 配对环境解释器")
    parser.add_argument("--work-dir", type=Path)
    parser.add_argument("--experience-review", action="store_true", help="验收候选网关的经验依据与复核")
    args = parser.parse_args()
    if args.restore_port is not None and not (0 < args.restore_port < 65536 and os.environ.get("COREMIND_RESTORE_PGPASSWORD")):
        parser.error("--restore-port 需要有效端口及目标演练密码 COREMIND_RESTORE_PGPASSWORD")
    for field in ("pg_bin", "model_dir", "previous_source", "previous_python", "native_python"):
        value = getattr(args, field)
        if value is not None:
            setattr(args, field, value.resolve(strict=True))
    if args.work_dir is None:
        work = Path(tempfile.mkdtemp(prefix="coremind-memory-deployment-"))
    else:
        work = args.work_dir.resolve()
        work.mkdir(parents=True)
    print(f"演练日志：{work}", file=sys.stderr, flush=True)
    os.environ["NO_PROXY"] = "127.0.0.1,localhost"
    with httpx.Client(timeout=30, trust_env=False) as http:
        result = exercise(args, work, http)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
