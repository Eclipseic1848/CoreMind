"""CoreMind 常驻 Node worker 客户端。"""

from __future__ import annotations

import asyncio
import functools
import hashlib
import inspect
import json
import os
import queue
import re
import shutil
import subprocess
import threading
import time
import uuid
from collections import deque
from concurrent.futures import Future
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path, PurePosixPath, PureWindowsPath
from types import UnionType
from typing import Any, Awaitable, Callable, Mapping, Sequence, TypedDict, Union, get_args, get_origin, get_type_hints
from urllib.parse import parse_qsl, urlsplit

from .errors import CoreMindError, ProtocolError, WorkerExitedError, WorkerNotFoundError, WorkerShutdownError
from ._session_management import validate_management_error, validate_management_result

PROTOCOL_VERSION = "1.0"
PROTOCOL_V2_VERSION = "2.0"
ApprovalHandler = Callable[[Mapping[str, Any]], str]
EventHandler = Callable[[Mapping[str, Any]], None]
McpAuthHandler = Callable[[Mapping[str, Any]], None | Awaitable[None]]
_MISSING = object()


class NotificationHistory(TypedDict):
    events: list[Mapping[str, Any]]
    tool_calls: list[Mapping[str, Any]]
    tool_cancellations: list[Mapping[str, Any]]
    verification_requests: list[Mapping[str, Any]]


@dataclass
class _ResumeOperation:
    input: str | None
    operation_id: str
    sequence: int | None
    in_flight: Future[dict[str, Any]] | None = None


class CoreMindClient:
    """同步 Python SDK；每个实例维护一个常驻 Node worker。"""

    def __init__(
        self,
        config: Mapping[str, Any] | str | os.PathLike[str],
        *,
        config_dir: str | os.PathLike[str] | None = None,
        cwd: str | os.PathLike[str] | None = None,
        session_id: str | None = None,
        worker_command: Sequence[str] | None = None,
        event_handler: EventHandler | None = None,
        approval_handler: ApprovalHandler | None = None,
        mcp_auth_handler: McpAuthHandler | None = None,
        request_timeout: float = 300.0,
        protocol_version: str = PROTOCOL_VERSION,
        trust_project_code: bool = False,
    ) -> None:
        if protocol_version not in {PROTOCOL_VERSION, PROTOCOL_V2_VERSION}:
            raise ValueError("protocol_version 只支持 1.0 或 2.0")
        if not isinstance(trust_project_code, bool):
            raise TypeError("trust_project_code 必须是 bool")
        self._trust_project_code = trust_project_code
        self._config = config
        self._config_dir = Path(config_dir).resolve() if config_dir else None
        self._cwd = Path(cwd).resolve() if cwd else None
        self._session_id = session_id
        self._worker_command = list(worker_command) if worker_command else None
        self._event_handler = event_handler
        self._event_queue: queue.Queue[Mapping[str, Any]] = queue.Queue(maxsize=1024)
        self._event_dispatcher: threading.Thread | None = None
        self._event_stop = threading.Event()
        self.event_handler_error: CoreMindError | None = None
        self._approval_handler = approval_handler
        self.approval_handler_error: str | None = None
        self.approval_submission_error: str | None = None
        self._mcp_auth_handler = mcp_auth_handler
        self._mcp_auth_waiters: dict[str, dict[str, Any]] = {}
        self._request_timeout = request_timeout
        self._protocol_version = protocol_version
        self._process: subprocess.Popen[str] | None = None
        self._reader: threading.Thread | None = None
        self._stderr_reader: threading.Thread | None = None
        self._stderr_tail: deque[str] = deque(maxlen=50)
        self._write_lock = threading.Lock()
        self._lifecycle_lock = threading.RLock()
        self._pending_lock = threading.Lock()
        self._pending: dict[int, queue.Queue[Mapping[str, Any] | BaseException]] = {}
        self._next_id = 1
        self._started = False
        self._closed = False
        self._capabilities: frozenset[str] = frozenset()
        self._pending_resumes: dict[str, _ResumeOperation] = {}
        self._tools: dict[str, tuple[Callable[..., Any], dict[str, Any]]] = {}
        self._unconfirmed_tools: set[str] = set()
        self.received_events: list[Mapping[str, Any]] = []
        self.received_tool_calls: list[Mapping[str, Any]] = []
        self.received_tool_cancellations: list[Mapping[str, Any]] = []
        self.received_verification_requests: list[Mapping[str, Any]] = []

    @property
    def pid(self) -> int | None:
        """返回常驻 worker 进程号。"""

        return self._process.pid if self._process else None

    def drain_notifications(self) -> NotificationHistory:
        """原子取走四类本地通知历史；不确认业务处理、不清理回调队列。"""
        with self._pending_lock:
            history: NotificationHistory = {
                "events": list(self.received_events),
                "tool_calls": list(self.received_tool_calls),
                "tool_cancellations": list(self.received_tool_cancellations),
                "verification_requests": list(self.received_verification_requests),
            }
            self.received_events.clear()
            self.received_tool_calls.clear()
            self.received_tool_cancellations.clear()
            self.received_verification_requests.clear()
        return history

    def start(self) -> "CoreMindClient":
        """启动 worker、协商协议并注册已有 Python 工具。"""

        with self._lifecycle_lock:
            if self._closed:
                raise CoreMindError("客户端已关闭")
            if self._started:
                return self
            if self._protocol_version == PROTOCOL_V2_VERSION and self._tools:
                raise ProtocolError(
                    "Protocol v2 尚未开放 Python callable 注册；不能混用 v1 register_tool",
                    rpc_code=-32601,
                    coremind_code="protocol_capability_missing",
                )
            command = self._worker_command or _discover_worker_command()
            if self._worker_command is None:
                _verify_bundled_worker(command)
            try:
                self._process = subprocess.Popen(
                    command,
                    stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    text=True,
                    encoding="utf-8",
                    bufsize=1,
                    cwd=str(self._cwd) if self._cwd else None,
                    env={**os.environ, "PYTHONIOENCODING": "utf-8"},
                )
            except OSError as error:
                raise WorkerNotFoundError(f"无法启动 CoreMind worker：{error}") from error
            self._reader = threading.Thread(target=self._reader_loop, daemon=True)
            self._stderr_reader = threading.Thread(target=self._stderr_loop, daemon=True)
            self._reader.start()
            self._stderr_reader.start()
            try:
                initialize_params = (
                    self._initialize_v2_params()
                    if self._protocol_version == PROTOCOL_V2_VERSION
                    else self._initialize_params()
                )
                discovery_negotiated = False
                try:
                    result = self._request_raw("initialize", initialize_params)
                except ProtocolError as error:
                    if self._protocol_version != PROTOCOL_VERSION or not _is_tool_discovery_challenge(error):
                        raise
                    # 仅接受封闭能力挑战，在同一进程最多重发一次；第二次错误直接向上传递。
                    result = self._request_raw("initialize", {
                        **initialize_params, "capabilities": ["toolDiscovery"],
                    })
                    discovery_negotiated = True
                selected = (
                    result.get("selectedProtocol")
                    if self._protocol_version == PROTOCOL_V2_VERSION
                    else result.get("protocolVersion")
                )
                if selected != self._protocol_version:
                    raise ProtocolError(
                        f"协议版本不匹配：SDK={self._protocol_version}，worker={selected}",
                        rpc_code=-32000,
                        coremind_code="protocol_version_mismatch",
                    )
                if self._protocol_version == PROTOCOL_V2_VERSION:
                    _validate_v2_initialize_result(result)
                capabilities = result.get(
                    "serverCapabilities" if self._protocol_version == PROTOCOL_V2_VERSION else "capabilities",
                    [],
                )
                required_capabilities = (
                    {
                        "runHandle",
                        "typedEvents",
                        "cursorResume",
                        "controlInbox",
                        "projectionQuery",
                        "checkpointOperations",
                        "dynamicTools",
                        "toolDiscovery",
                    }
                    if self._protocol_version == PROTOCOL_V2_VERSION
                    else {"runSnapshot"}
                )
                required_capabilities.add("projectCodeTrust")
                if discovery_negotiated:
                    required_capabilities.add("toolDiscovery")
                missing_capabilities = required_capabilities.difference(capabilities)
                if missing_capabilities:
                    raise ProtocolError(
                        f"worker 缺少当前 SDK 要求的能力：{', '.join(sorted(missing_capabilities))}",
                        rpc_code=-32000,
                        coremind_code="protocol_capability_missing",
                    )
                self._capabilities = frozenset(
                    capability
                    for capability in capabilities
                    if isinstance(capability, str)
                )
                if self._protocol_version == PROTOCOL_VERSION:
                    for spec in self._tools.values():
                        self._register_tool_spec(spec[1])
            except BaseException:
                self._terminate_process()
                self._process = None
                raise
            self._started = True
            self._event_stop.clear()
            if self._event_handler and self._event_dispatcher is None:
                self._event_dispatcher = threading.Thread(target=self._event_loop, daemon=True)
                self._event_dispatcher.start()
            return self

    def run(self, input: str | None = None, *, run_id: str | None = None) -> dict[str, Any]:
        """执行一次 Run，返回与 TypeScript SDK 等价的 JSON 结果。"""

        self.start()
        params: dict[str, Any] = {}
        if input is not None:
            params["input"] = input
        if run_id is not None or self._protocol_version == PROTOCOL_V2_VERSION:
            params["runId"] = run_id or uuid.uuid4().hex
        if self._protocol_version == PROTOCOL_V2_VERSION:
            return _validate_run_handle(self._request_raw("run", params), str(params["runId"]))
        return _validate_run_result(
            self._request_raw("run", params),
            require_observability="localObservability" in self._capabilities,
        )

    def chat(
        self, message: str, *, agent: str | None = None, run_id: str | None = None
    ) -> dict[str, Any]:
        """使用指定 Agent 聊天；省略时采用 Worker 公布的项目默认 Agent。"""

        self.start()
        if agent is None:
            prefix = "defaultChatAgent:"
            defaults = [item[len(prefix):] for item in self._capabilities
                        if item.startswith(prefix) and item[len(prefix):].strip()]
            agent = defaults[0] if len(defaults) == 1 else "main"
        params = {"agent": agent, "message": message}
        if run_id is not None or self._protocol_version == PROTOCOL_V2_VERSION:
            params["runId"] = run_id or uuid.uuid4().hex
        if self._protocol_version == PROTOCOL_V2_VERSION:
            return _validate_run_handle(self._request_raw("chat", params), str(params["runId"]))
        return _validate_run_result(
            self._request_raw("chat", params),
            require_observability="localObservability" in self._capabilities,
        )

    def cancel(self, run_id: str) -> None:
        """取消指定的活动运行。"""

        self.start()
        if self._protocol_version == PROTOCOL_V2_VERSION:
            self.control(
                {
                    "schemaVersion": 1,
                    "controlId": uuid.uuid4().hex,
                    "runId": run_id,
                    "type": "cancel",
                }
            )
            return
        self._request_raw("cancel", {"runId": run_id})

    def mcp_login(self, server: str, *, transaction_id: str | None = None) -> dict[str, Any]:
        """显式登录；安全授权请求仅在本调用线程交给专用 handler。"""
        return self._mcp_login(server, transaction_id, self._mcp_auth_handler)

    def _mcp_login(self, server: str, transaction_id: str | None,
                   handler: McpAuthHandler | None, *,
                   _ownership: dict[str, bool] | None = None) -> dict[str, Any]:
        self._require_v2_method("mcp_login")
        if handler is None:
            raise ProtocolError("交互认证需要显式专用 handler", rpc_code=-32000,
                                coremind_code="mcp_auth_required")
        self.start()
        self._require_mcp_auth()
        transaction_id = transaction_id or uuid.uuid4().hex
        _validate_auth_id(transaction_id)
        _validate_auth_id(server)
        params = {"schemaVersion": 1, "action": "login", "transactionId": transaction_id, "server": server}
        ownership = _ownership if _ownership is not None else {"registered": False}
        try:
            return _validate_mcp_auth_result(
                self._request_raw("mcp_auth", params, _auth=(transaction_id, server, ownership), _auth_handler=handler), params)
        except BaseException:
            if ownership["registered"]:
                try:
                    self.mcp_cancel_auth(transaction_id)
                except (CoreMindError, OSError):
                    pass
            raise

    def mcp_cancel_auth(self, transaction_id: str) -> dict[str, Any]:
        """取消并等待本 Worker 的指定认证事务收敛。"""
        self._require_v2_method("mcp_cancel_auth")
        self.start()
        self._require_mcp_auth()
        _validate_auth_id(transaction_id)
        params = {"schemaVersion": 1, "action": "cancel", "transactionId": transaction_id}
        return _validate_mcp_auth_result(self._request_raw("mcp_auth", params, timeout=5.0), params)

    def mcp_logout(self, server: str) -> dict[str, Any]:
        """撤销 Node 宿主保存的本地使用权，不接收任何 Token。"""
        self._require_v2_method("mcp_logout")
        self.start()
        self._require_mcp_auth()
        _validate_auth_id(server)
        params = {"schemaVersion": 1, "action": "logout", "server": server}
        return _validate_mcp_auth_result(self._request_raw("mcp_auth", params), params)

    def _require_mcp_auth(self) -> None:
        if "mcpAuthentication" not in self._capabilities:
            raise ProtocolError("未协商 MCP 认证能力", rpc_code=-32601,
                                coremind_code="protocol_capability_missing")

    def inspect_run(self, run_id: str) -> dict[str, Any]:
        """读取 append-only RunState、完成状态与 checkpoint 列表。"""

        self.start()
        if self._protocol_version == PROTOCOL_V2_VERSION:
            return self.query(run_id)
        result = dict(self._request_raw("inspect_run", {"runId": run_id}))
        if "localObservability" in self._capabilities:
            _validate_observability(result.get("observability"))
        return result

    def resume_run(
        self, run_id: str, *, input: str | None = None,
        operation_id: str | None = None, expected_sequence: int | None = None,
    ) -> dict[str, Any]:
        """恢复当前暂停；显式操作标识和快照序号可跨进程重试同一操作。"""

        self.start()
        params: dict[str, Any] = {"runId": run_id}
        if input is not None:
            params["input"] = input
        if (operation_id is None) != (expected_sequence is None):
            raise ValueError("operation_id 与 expected_sequence 必须同时提供")
        if self._protocol_version == PROTOCOL_V2_VERSION:
            if "resumeOperations" in self._capabilities:
                return self._resume_with_identity(run_id, params, operation_id, expected_sequence)
            elif operation_id is not None:
                raise ProtocolError("Worker 不支持恢复操作身份", rpc_code=-32000, coremind_code="protocol_capability_missing")
            return _validate_run_handle(self._request_raw("resume", params), run_id)
        if operation_id is not None:
            raise ProtocolError("Protocol v1 不支持恢复操作身份", rpc_code=-32000, coremind_code="protocol_capability_missing")
        return _validate_run_result(
            self._request_raw("resume_run", params),
            require_observability="localObservability" in self._capabilities,
        )

    def _resume_with_identity(
        self, run_id: str, params: dict[str, Any],
        operation_id: str | None, expected_sequence: int | None,
    ) -> dict[str, Any]:
        with self._pending_lock:
            operation = self._pending_resumes.get(run_id)
            if operation is None:
                operation = _ResumeOperation(
                    params.get("input"), operation_id if operation_id is not None else uuid.uuid4().hex,
                    expected_sequence,
                )
                self._pending_resumes[run_id] = operation
            elif operation.input != params.get("input") or (
                operation_id is not None
                and (operation.operation_id, operation.sequence) != (operation_id, expected_sequence)
            ):
                raise ValueError("尚有进行中或结果未知的恢复操作，请使用原参数重试")
            in_flight = operation.in_flight
            if in_flight is None:
                operation.in_flight = result = Future()
        if in_flight is not None:
            return in_flight.result()

        settled = False
        failure = None
        try:
            if operation.sequence is None:
                operation.sequence = self.query(run_id)["derivedFromSequence"]
            params["resumeOperation"] = {"operationId": operation.operation_id, "expectedSequence": operation.sequence}
            try:
                response = self._request_raw("resume", params)
            except ProtocolError:
                settled = True
                raise
            handle = _validate_run_handle(response, run_id)
            settled = True
            return handle
        except BaseException as error:
            failure = error
            raise
        finally:
            # 已发送但缺少有效回执时保留原身份；未取得快照时尚未提交恢复。
            with self._pending_lock:
                if self._pending_resumes.get(run_id) is operation:
                    operation.in_flight = None
                    if settled or operation.sequence is None:
                        del self._pending_resumes[run_id]
                if failure is None:
                    result.set_result(handle)
                else:
                    result.set_exception(failure)

    def task_start(self, task_id: str, definition_id: str, checkpoint: Any) -> dict[str, Any]:
        return self._management_request("task", {"action": "start", "taskId": task_id,
                                                "type": definition_id, "checkpoint": checkpoint})

    def task_query(self, task_id: str) -> dict[str, Any]:
        return self._management_request("task", {"action": "query", "taskId": task_id})

    def task_resume(self, task_id: str) -> dict[str, Any]:
        return self._management_request("task", {"action": "resume", "taskId": task_id})

    def task_cancel(self, task_id: str) -> dict[str, Any]:
        return self._management_request("task", {"action": "cancel", "taskId": task_id})

    def task_wake(self, task_id: str, wake_id: str, sleep_id: str) -> dict[str, Any]:
        return self._management_request("task", {"action": "wake", "taskId": task_id,
                                                "wakeId": wake_id, "sleepId": sleep_id})

    def task_next_wake(self) -> dict[str, Any]:
        return self._management_request("task", {"action": "next_wake"})

    def task_calls(self, task_id: str) -> dict[str, Any]:
        return self._management_request("task", {"action": "calls", "taskId": task_id})

    def inspect_session_tree(self) -> dict[str, Any]:
        return self._management_request("session", {"action": "inspect"})

    def create_session_branch(self, branch_id: str, at: Mapping[str, str] | None) -> dict[str, Any]:
        return self._management_request("session", {"action": "create", "branchId": branch_id, "at": at})

    def select_session_branch(self, branch_id: str) -> dict[str, Any]:
        return self._management_request("session", {"action": "select", "branchId": branch_id})

    def fork_session(self, at: Mapping[str, str]) -> dict[str, Any]:
        return self._management_request("session", {"action": "fork", "at": at})

    def _management_request(self, method: str, command: Mapping[str, Any]) -> dict[str, Any]:
        self._require_v2_method(method)
        # 在进入传输前冻结业务值并拒绝 callable/NaN，不把它们转换为可执行代码。
        try:
            params = json.loads(json.dumps(
                {**command, "sessionId": self._session_id or "python-default"},
                ensure_ascii=False, allow_nan=False))
        except (ValueError, TypeError) as error:
            raise ProtocolError("任务与会话参数必须为 JSON 数据", rpc_code=-32600,
                                coremind_code="protocol_validation_failed") from error
        self.start()
        capability = "durableTasks" if method == "task" else "sessionBranches"
        if capability not in self._capabilities:
            raise ProtocolError(f"Worker 未协商 {capability}", rpc_code=-32601,
                                coremind_code="protocol_capability_missing")
        try:
            result = self._request_raw(method, params)
        except ProtocolError as error:
            validate_management_error(error, method, params)
            raise
        return validate_management_result(result, method, params)

    def checkpoint_list(self, run_id: str) -> dict[str, Any]:
        """列出脱敏后的 Protocol v2 Checkpoint。"""

        self.start()
        self._require_v2_method("checkpoint_list")
        return _validate_checkpoint_result(
            self._request_raw(
                "checkpoint",
                {"schemaVersion": 1, "action": "list", "runId": run_id},
            ),
            action="list",
            run_id=run_id,
        )

    def checkpoint_create(
        self,
        run_id: str,
        path: str,
        *,
        operation_id: str | None = None,
    ) -> dict[str, Any]:
        """为工作区路径显式创建 Protocol v2 Checkpoint。"""

        self.start()
        self._require_v2_method("checkpoint_create")
        identity = operation_id or uuid.uuid4().hex
        return _validate_checkpoint_result(
            self._request_raw(
                "checkpoint",
                {
                    "schemaVersion": 1,
                    "action": "create",
                    "operationId": identity,
                    "runId": run_id,
                    "path": path,
                },
            ),
            action="create",
            run_id=run_id,
            operation_id=identity,
        )

    def checkpoint_diff(self, run_id: str, checkpoint_id: str) -> dict[str, Any]:
        """比较 checkpoint 前内容与当前工作区文件。"""

        self.start()
        if self._protocol_version == PROTOCOL_V2_VERSION:
            return _validate_checkpoint_result(
                self._request_raw(
                    "checkpoint",
                    {
                        "schemaVersion": 1,
                        "action": "diff",
                        "runId": run_id,
                        "checkpointId": checkpoint_id,
                        "checkpointVersion": 1,
                    },
                ),
                action="diff",
                run_id=run_id,
                checkpoint_id=checkpoint_id,
            )
        self._require_v1_method("checkpoint_diff")
        return dict(
            self._request_raw(
                "checkpoint_diff", {"runId": run_id, "checkpointId": checkpoint_id}
            )
        )

    def checkpoint_restore(
        self,
        run_id: str,
        checkpoint_id: str,
        *,
        confirm: bool,
        operation_id: str | None = None,
        expected_current: Mapping[str, Any] | None = None,
    ) -> dict[str, Any]:
        """在调用方显式 confirm=True 后恢复可逆 checkpoint。"""

        if confirm is not True:
            raise CoreMindError("恢复 checkpoint 必须显式传入 confirm=True")
        self.start()
        if self._protocol_version == PROTOCOL_V2_VERSION:
            if not isinstance(expected_current, Mapping):
                raise CoreMindError("Protocol v2 恢复 checkpoint 必须提供 diff 返回的 expected_current")
            identity = operation_id or uuid.uuid4().hex
            return _validate_checkpoint_result(
                self._request_raw(
                    "checkpoint",
                    {
                        "schemaVersion": 1,
                        "action": "restore",
                        "operationId": identity,
                        "runId": run_id,
                        "checkpointId": checkpoint_id,
                        "checkpointVersion": 1,
                        "confirm": True,
                        "expectedCurrent": dict(expected_current),
                    },
                ),
                action="restore",
                run_id=run_id,
                operation_id=identity,
                checkpoint_id=checkpoint_id,
            )
        self._require_v1_method("checkpoint_restore")
        return dict(
            self._request_raw(
                "checkpoint_restore",
                {"runId": run_id, "checkpointId": checkpoint_id, "confirm": True},
            )
        )

    def events(
        self, run_id: str, *, after_sequence: int, limit: int | None = None
    ) -> dict[str, Any]:
        """按 durable sequence 拉取 Protocol v2 事件页。"""

        self.start()
        self._require_v2_method("events")
        params: dict[str, Any] = {"runId": run_id, "afterSequence": after_sequence}
        if limit is not None:
            params["limit"] = limit
        return _validate_events_page(self._request_raw("events", params), run_id)

    def query(self, run_id: str) -> dict[str, Any]:
        """读取由 ProjectionEngine 生成的 Protocol v2 查询结果。"""

        self.start()
        self._require_v2_method("query")
        return _validate_query_result(self._request_raw("query", {"runId": run_id}), run_id)

    def control(self, command: Mapping[str, Any]) -> dict[str, Any]:
        """提交 Protocol v2 持久控制命令并返回回执。"""

        self.start()
        self._require_v2_method("control")
        if command.get("type") == "verification":
            if "hostVerification" not in self._capabilities:
                raise ProtocolError("worker 不支持宿主验收", rpc_code=-32601,
                                    coremind_code="protocol_capability_missing")
            _validate_verification_control(command)
        return _validate_control_receipt(self._request_raw("control", command), command)

    def submit_verification(
        self, run_id: str, request_id: str, candidate_sha256: str, *,
        decision: str, feedback: str = "", control_id: str | None = None,
    ) -> dict[str, Any]:
        """提交宿主验收决定；重复发送时应复用同一个 control_id。"""

        command = {"schemaVersion": 1, "type": "verification", "runId": run_id,
                   "requestId": request_id, "candidateSha256": candidate_sha256,
                   "decision": decision, "feedback": feedback,
                   "controlId": control_id if control_id is not None else uuid.uuid4().hex}
        _validate_verification_control(command)
        return self.control(command)

    def tool(
        self,
        *,
        effect: Mapping[str, Any],
        name: str | None = None,
        description: str | None = None,
        parameters: Mapping[str, Any] | None = None,
    ) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
        """把同步或异步 Python callable 注册为 Agent 工具。"""

        if self._protocol_version == PROTOCOL_V2_VERSION:
            raise ProtocolError(
                "Protocol v2 只接受声明式工具；不得注册宿主 Python callable",
                rpc_code=-32601,
                coremind_code="protocol_capability_missing",
            )

        def decorator(function: Callable[..., Any]) -> Callable[..., Any]:
            tool_name = name or function.__name__
            with self._lifecycle_lock:
                if tool_name in self._unconfirmed_tools:
                    raise CoreMindError(f"Python 工具 {tool_name} 的远端注册结果未确认")
                if tool_name in self._tools:
                    raise CoreMindError(f"Python 工具 {tool_name} 已注册")
                spec = {
                    "name": tool_name,
                    "description": description or inspect.getdoc(function) or tool_name,
                    "parameters": _schema_from_callable(function, parameters),
                    "effect": _normalize_tool_effect(effect),
                }
                self._tools[tool_name] = (function, spec)
                if self._started:
                    try:
                        self._register_tool_spec(spec)
                    except Exception as error:
                        if isinstance(error, ProtocolError) and error.coremind_code in {
                            "worker_busy", "worker_closed", "not_initialized", "invalid_tool",
                        }:
                            self._tools.pop(tool_name)
                        else:
                            self._unconfirmed_tools.add(tool_name)
                        raise
            return function

        return decorator

    def register_tool_definition(self, definition: Mapping[str, Any]) -> dict[str, Any]:
        """注册声明式 v2 工具定义；不接收或执行 Python callable。"""

        self.start()
        self._require_v2_method("tool_register")
        try:
            json.dumps(definition, ensure_ascii=False)
        except (TypeError, ValueError) as error:
            raise CoreMindError("工具定义必须是可序列化的 JSON 声明") from error
        result = self._request_raw("tool_register", dict(definition))
        return _validate_tool_registration_receipt(result, definition)

    def submit_tool_result(
        self,
        run_id: str,
        call_id: str,
        registration_id: str,
        *,
        result: Any = _MISSING,
        error: str | None = None,
        result_id: str | None = None,
    ) -> dict[str, Any]:
        """显式提交 v2 工具结果；结果不会在 Python SDK 内自动执行。"""

        self.start()
        self._require_v2_method("tool_result")
        if (result is _MISSING) == (error is None):
            raise CoreMindError("工具结果必须且只能提供 result 或 error 之一")
        identity = result_id or uuid.uuid4().hex
        params: dict[str, Any] = {
            "schemaVersion": 1,
            "resultId": identity,
            "runId": run_id,
            "callId": call_id,
            "registrationId": registration_id,
        }
        params["error" if error is not None else "result"] = error if error is not None else result
        return _validate_tool_result_receipt(self._request_raw("tool_result", params), params)

    def close(self) -> None:
        """关闭 worker；失败抛出 WorkerShutdownError，再次关闭无需重复清理。"""

        with self._lifecycle_lock:
            if self._closed:
                return
            self._closed = True
            self._started = False
            process = self._process
            if process is None:
                self._terminate_process()
                return
            reason = None
            rpc_error = None
            try:
                if process.poll() is not None:
                    reason = "exit_failed"
                elif self._protocol_version == PROTOCOL_VERSION:
                    # Worker 的静止等待本身最多 5 秒，留出协议交付时间。
                    response = self._request_raw("close", {}, timeout=6.0)
                    if response.get("closed") is not True:
                        reason = "invalid_receipt"
                    elif response.get("quiescent") is False:
                        reason = "not_quiescent"
                    elif response.get("quiescent", True) is not True:
                        reason = "invalid_receipt"
            except (CoreMindError, OSError, ValueError) as error:
                reason = "rpc_failed"
                rpc_error = error
            finally:
                try:
                    exited_naturally = self._terminate_process()
                except (OSError, ValueError, subprocess.SubprocessError) as error:
                    raise WorkerShutdownError(
                        "CoreMind worker 清理失败", reason="cleanup_failed",
                        returncode=process.poll(),
                    ) from error
            returncode = process.poll()
            if reason is None:
                if not exited_naturally:
                    reason = "exit_timeout"
                elif returncode != 0:
                    reason = "exit_failed"
            if reason is not None:
                raise WorkerShutdownError(
                    f"CoreMind worker 关闭失败（{reason}，退出码 {returncode}）",
                    reason=reason, returncode=returncode,
                ) from rpc_error

    def __enter__(self) -> "CoreMindClient":
        return self.start()

    def __exit__(self, _type: object, value: BaseException | None, _traceback: object) -> None:
        try:
            self.close()
        except WorkerShutdownError as error:
            if value is None:
                raise
            _record_shutdown_error(value, error)

    def _initialize_params(self) -> dict[str, Any]:
        params: dict[str, Any] = {"protocolVersion": PROTOCOL_VERSION}
        if self._trust_project_code:
            params["trustProjectCode"] = True
        if isinstance(self._config, Mapping):
            params["config"] = dict(self._config)
            params["configDir"] = str(self._config_dir or Path.cwd())
        else:
            config_path = Path(self._config).resolve()
            params["configPath"] = str(config_path)
            if self._config_dir:
                params["configDir"] = str(self._config_dir)
        if self._cwd:
            params["cwd"] = str(self._cwd)
        if self._session_id:
            params["sessionId"] = self._session_id
        return params

    def _initialize_v2_params(self) -> dict[str, Any]:
        params = self._initialize_params()
        params.pop("protocolVersion", None)
        params["protocolRange"] = {
            "minVersion": PROTOCOL_V2_VERSION,
            "maxVersion": PROTOCOL_V2_VERSION,
        }
        params["capabilities"] = [
            "runHandle",
            "resumeOperations",
            "typedEvents",
            "cursorResume",
            "controlInbox",
            "projectionQuery",
            "checkpointOperations",
            "dynamicTools",
            "hostVerification",
            "toolDiscovery",
            "durableTasks",
            "sessionBranches",
        ]
        if self._mcp_auth_handler is not None:
            params["capabilities"].append("mcpAuthentication")
        return params

    def _require_v1_method(self, method: str) -> None:
        if self._protocol_version != PROTOCOL_VERSION:
            raise ProtocolError(
                f"Protocol v2 不支持 {method}；请使用 v2 query/control 合同",
                rpc_code=-32601,
                coremind_code="protocol_capability_missing",
            )

    def _require_v2_method(self, method: str) -> None:
        if self._protocol_version != PROTOCOL_V2_VERSION:
            raise ProtocolError(
                f"{method} 仅属于 Protocol v2",
                rpc_code=-32601,
                coremind_code="protocol_capability_missing",
            )

    def _register_tool_spec(self, spec: Mapping[str, Any]) -> None:
        result = self._request_raw("register_tool", dict(spec))
        if result.get("registered") != spec["name"]:
            raise CoreMindError("Worker 未确认所请求的工具注册")

    def _request_raw(
        self,
        method: str,
        params: Mapping[str, Any],
        *,
        timeout: float | None = None,
        _auth: tuple[str, str, dict[str, bool]] | None = None,
        _auth_handler: McpAuthHandler | None = None,
    ) -> Mapping[str, Any]:
        process = self._process
        if not process or process.poll() is not None or not process.stdin:
            raise self._worker_exited_error()
        with self._pending_lock:
            request_id = self._next_id
            self._next_id += 1
            response_queue: queue.Queue[Mapping[str, Any] | BaseException] = queue.Queue(maxsize=2 if _auth else 1)
            if _auth:
                if _auth[2].get("stopped", False):
                    raise CoreMindError("认证等待已取消")
                if _auth[0] in self._mcp_auth_waiters or len(self._mcp_auth_waiters) >= 8:
                    raise ProtocolError("认证事务重复或达到上限", rpc_code=-32600,
                                        coremind_code="protocol_validation_failed")
                self._mcp_auth_waiters[_auth[0]] = {"server": _auth[1], "queue": response_queue, "notified": False}
                _auth[2]["registered"] = True
            self._pending[request_id] = response_queue
        request = {
            "jsonrpc": "2.0",
            **(
                {"protocolVersion": PROTOCOL_V2_VERSION}
                if self._protocol_version == PROTOCOL_V2_VERSION and method != "initialize"
                else {}
            ),
            "id": request_id,
            "method": method,
            "params": dict(params),
        }
        try:
            with self._write_lock:
                process.stdin.write(json.dumps(request, ensure_ascii=False, separators=(",", ":")) + "\n")
                process.stdin.flush()
            deadline = time.monotonic() + (timeout or self._request_timeout)
            while True:
                response = response_queue.get(timeout=max(0, deadline - time.monotonic()))
                if not _auth or isinstance(response, BaseException) or response.get("method") != "mcp_auth_request":
                    break
                try:
                    if _auth_handler is None:
                        raise RuntimeError("缺少专用认证 handler")
                    handled = _auth_handler(response["params"])
                    if inspect.isawaitable(handled):
                        if inspect.iscoroutine(handled):
                            handled.close()
                        raise RuntimeError("协程认证 handler 需要 AsyncCoreMindClient")
                except BaseException:
                    raise ProtocolError("专用认证 handler 执行失败", rpc_code=-32000,
                                        coremind_code="mcp_auth_failed") from None
        except queue.Empty as error:
            raise CoreMindError(f"协议请求 {method} 超时") from error
        finally:
            with self._pending_lock:
                self._pending.pop(request_id, None)
                if _auth:
                    self._mcp_auth_waiters.pop(_auth[0], None)
        if isinstance(response, BaseException):
            raise response
        if "error" in response:
            error = response["error"]
            data = error.get("data") or {}
            raise ProtocolError(
                str(error.get("message", "CoreMind 协议错误")),
                rpc_code=int(error.get("code", -32000)),
                coremind_code=data.get("coremindCode"),
                details=data.get("details"),
            )
        result = response.get("result")
        return result if isinstance(result, Mapping) else {"value": result}

    def _reader_loop(self) -> None:
        process = self._process
        if not process or not process.stdout:
            return
        try:
            for line in process.stdout:
                try:
                    message = json.loads(line)
                except json.JSONDecodeError:
                    self._stderr_tail.append("worker 输出了非法 JSON")
                    continue
                if isinstance(message, Mapping) and "method" in message:
                    self._handle_notification(message)
                    continue
                request_id = message.get("id") if isinstance(message, Mapping) else None
                if isinstance(request_id, int):
                    with self._pending_lock:
                        pending = self._pending.get(request_id)
                    if pending:
                        pending.put(message)
        finally:
            error = self._worker_exited_error()
            with self._pending_lock:
                pending_queues = list(self._pending.values())
            for pending in pending_queues:
                try:
                    pending.put_nowait(error)
                except queue.Full:
                    pass

    def _event_loop(self) -> None:
        while not self._event_stop.is_set():
            try:
                params = self._event_queue.get(timeout=0.1)
            except queue.Empty:
                continue
            try:
                if self._event_handler:
                    self._event_handler(params)
            except Exception as error:
                # 用户异常不能中断协议读取，也不记录可能含敏感数据的正文。
                self._stderr_tail.append(f"event_handler 回调失败：{type(error).__name__}")

    def _stderr_loop(self) -> None:
        process = self._process
        if not process or not process.stderr:
            return
        for line in process.stderr:
            self._stderr_tail.append(line.rstrip())

    def _handle_notification(self, message: Mapping[str, Any]) -> None:
        method = message.get("method")
        params = message.get("params")
        if method == "mcp_auth_request":
            try:
                self._require_v2_method("mcp_auth_request")
                self._require_mcp_auth()
                request = parse_mcp_auth_request(message)
                with self._pending_lock:
                    waiter = self._mcp_auth_waiters.get(request["transactionId"])
                    if waiter is None or waiter["server"] != request["server"] or waiter["notified"]:
                        raise ProtocolError("认证通知身份非法或重复", rpc_code=-32600,
                                            coremind_code="protocol_validation_failed")
                    waiter["notified"] = True
                    waiter["queue"].put_nowait({"method": method, "params": request})
            except (ProtocolError, queue.Full):
                error = ProtocolError("认证通知校验失败", rpc_code=-32600,
                                      coremind_code="protocol_validation_failed")
                with self._pending_lock:
                    for waiter in self._mcp_auth_waiters.values():
                        pending = waiter["queue"]
                        while not pending.empty():
                            try:
                                pending.get_nowait()
                            except queue.Empty:
                                break
                        pending.put_nowait(error)
            return
        if method == "verification_request":
            try:
                if self._protocol_version != PROTOCOL_V2_VERSION or "hostVerification" not in self._capabilities:
                    raise ProtocolError("未协商宿主验收能力", rpc_code=-32601,
                                        coremind_code="protocol_capability_missing")
                request = parse_verification_request(message)
                with self._pending_lock:
                    self.received_verification_requests.append(request)
            except ProtocolError as error:
                self._stderr_tail.append(str(error))
            return
        if not isinstance(params, Mapping):
            return
        if method == "event":
            event = params.get("event")
            try:
                _validate_tool_discovery_summary(event)
            except ProtocolError as error:
                self._stderr_tail.append(str(error))
                return
            with self._pending_lock:
                self.received_events.append(params)
            if isinstance(event, Mapping) and event.get("type") == "approval_required":
                threading.Thread(
                    target=self._answer_approval,
                    args=(params, event),
                    daemon=True,
                ).start()
            if self._event_handler and self.event_handler_error is None:
                try:
                    self._event_queue.put_nowait(params)
                except queue.Full:
                    self.event_handler_error = CoreMindError(
                        "event_handler 队列已满，停止投递回调；完整通知仍保留在 received_events"
                    )
                    self._stderr_tail.append(str(self.event_handler_error))
        elif method == "python_tool_call":
            threading.Thread(target=self._execute_python_tool, args=(params,), daemon=True).start()
        elif method == "tool_call" and self._protocol_version == PROTOCOL_V2_VERSION:
            try:
                if (
                    set(message) != {"jsonrpc", "protocolVersion", "method", "params"}
                    or message.get("jsonrpc") != "2.0"
                    or message.get("protocolVersion") != PROTOCOL_V2_VERSION
                ):
                    raise ProtocolError(
                        "worker 返回的 v2 ToolCall 版本非法",
                        rpc_code=-32600,
                        coremind_code="protocol_validation_failed",
                    )
                notification = _validate_tool_call(params)
                with self._pending_lock:
                    self.received_tool_calls.append(notification)
            except ProtocolError as error:
                self._stderr_tail.append(str(error))
        elif method == "tool_cancel" and self._protocol_version == PROTOCOL_V2_VERSION:
            try:
                if (
                    set(message) != {"jsonrpc", "protocolVersion", "method", "params"}
                    or message.get("jsonrpc") != "2.0"
                    or message.get("protocolVersion") != PROTOCOL_V2_VERSION
                ):
                    raise ProtocolError(
                        "worker 返回的 v2 ToolCancel 版本非法",
                        rpc_code=-32600,
                        coremind_code="protocol_validation_failed",
                    )
                notification = _validate_tool_cancel(params)
                with self._pending_lock:
                    self.received_tool_cancellations.append(notification)
            except ProtocolError as error:
                self._stderr_tail.append(str(error))

    def _answer_approval(
        self,
        params: Mapping[str, Any],
        event: Mapping[str, Any],
    ) -> None:
        try:
            decision = self._approval_handler(event) if self._approval_handler else "deny"
            if decision not in ("allow", "deny"):
                decision = "deny"
        except Exception as error:
            self.approval_handler_error = f"approval_handler 回调失败：{type(error).__name__}"
            self._stderr_tail.append(self.approval_handler_error)
            decision = "deny"
        try:
            approval_id = str(event["approvalId"])
            if self._protocol_version == PROTOCOL_V2_VERSION:
                command = {
                    "schemaVersion": 1,
                    "controlId": hashlib.sha256(approval_id.encode("utf-8")).hexdigest(),
                    "runId": params["runId"],
                    "type": "approval",
                    "approvalId": approval_id,
                    "decision": decision,
                }
                receipt = _validate_control_receipt(self._request_raw("control", command), command)
                if receipt["status"] in {"rejected", "conflict"}:
                    self.approval_submission_error = f"审批决定提交失败：{receipt['status']}"
                    self._stderr_tail.append(self.approval_submission_error)
                return
            self._request_raw(
                "approve",
                {
                    "runId": params["runId"],
                    "approvalId": approval_id,
                    "decision": decision,
                },
            )
        except (CoreMindError, OSError, ValueError, KeyError) as error:
            code = error.coremind_code if isinstance(error, ProtocolError) else None
            self.approval_submission_error = f"审批决定提交失败：{code or type(error).__name__}"
            self._stderr_tail.append(self.approval_submission_error)

    def _execute_python_tool(self, params: Mapping[str, Any]) -> None:
        call_id = str(params.get("callId", ""))
        run_id = str(params.get("runId", "")) if "scopedToolResults" in self._capabilities else None
        tool_name = str(params.get("tool", ""))
        registered = self._tools.get(tool_name)
        if not registered:
            self._send_tool_error(call_id, f"Python 工具 {tool_name} 未注册", run_id)
            return
        function, _spec = registered
        args = params.get("args")
        try:
            value = function(**dict(args)) if isinstance(args, Mapping) else function(args)
            if inspect.isawaitable(value):
                value = asyncio.run(value)
            self._request_raw("tool_result", {"callId": call_id, "result": value,
                                               **({"runId": run_id} if run_id else {})})
        except Exception as error:  # 工具异常必须跨协议返回
            self._send_tool_error(call_id, str(error), run_id)

    def _send_tool_error(self, call_id: str, message: str, run_id: str | None = None) -> None:
        try:
            self._request_raw("tool_result", {"callId": call_id, "error": message,
                                               **({"runId": run_id} if run_id else {})})
        except CoreMindError:
            return

    def _worker_exited_error(self) -> WorkerExitedError:
        detail = "\n".join(self._stderr_tail)
        suffix = f"\nworker stderr:\n{detail}" if detail else ""
        return WorkerExitedError(f"CoreMind worker 已退出{suffix}")

    def _terminate_process(self) -> bool:
        self._event_stop.set()
        if self._event_dispatcher and self._event_dispatcher is not threading.current_thread():
            self._event_dispatcher.join(timeout=1)
        process = self._process
        if not process:
            return True
        if process.stdin:
            try:
                process.stdin.close()
            except OSError:
                pass
        exited_naturally = True
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            exited_naturally = False
            process.terminate()
            try:
                process.wait(timeout=2)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=2)
        if process.stdout:
            process.stdout.close()
        if process.stderr:
            process.stderr.close()
        if self._reader and self._reader is not threading.current_thread():
            self._reader.join(timeout=1)
        if self._stderr_reader and self._stderr_reader is not threading.current_thread():
            self._stderr_reader.join(timeout=1)
        return exited_naturally


class AsyncCoreMindClient:
    """同步客户端的 asyncio 适配器；协议和 Runtime 完全相同。"""

    def __init__(self, *args: Any, trust_project_code: bool = False, **kwargs: Any) -> None:
        self._client = CoreMindClient(*args, trust_project_code=trust_project_code, **kwargs)
        self._mcp_auth_tasks: set[asyncio.Task[Any]] = set()
        self._mcp_auth_ids: set[str] = set()

    @property
    def sync_client(self) -> CoreMindClient:
        return self._client

    def tool(self, **kwargs: Any) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
        return self._client.tool(**kwargs)

    async def drain_notifications(self) -> NotificationHistory:
        """本地原子消费；不创建可能先清表、后因取消丢交付的后台任务。"""
        return self._client.drain_notifications()

    async def start(self) -> "AsyncCoreMindClient":
        if self._client._started:
            return self
        try:
            await asyncio.to_thread(self._client.start)
        except asyncio.CancelledError as cancelled:
            # 同步关闭与启动共用生命周期锁；回收子进程后再向调用方交付取消。
            cleanup = asyncio.create_task(self.__aexit__(None, cancelled, None))
            while not cleanup.done():
                try:
                    await asyncio.shield(cleanup)
                except asyncio.CancelledError:
                    continue
            cleanup.result()
            raise
        return self

    async def run(
        self, input: str | None = None, *, run_id: str | None = None
    ) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.run, input, run_id=run_id)

    async def chat(
        self, message: str, *, agent: str | None = None, run_id: str | None = None
    ) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.chat, message, agent=agent, run_id=run_id)

    async def cancel(self, run_id: str) -> None:
        await asyncio.to_thread(self._client.cancel, run_id)

    async def mcp_login(self, server: str, *, transaction_id: str | None = None) -> dict[str, Any]:
        """协程 handler 留在当前 loop；Task 取消同时取消并 join Node 事务。"""
        handler = self._client._mcp_auth_handler
        if handler is None:
            return await asyncio.to_thread(self._client.mcp_login, server, transaction_id=transaction_id)
        await self.start()
        self._client._require_v2_method("mcp_login")
        self._client._require_mcp_auth()
        loop = asyncio.get_running_loop()
        transaction_id = transaction_id or uuid.uuid4().hex
        _validate_auth_id(transaction_id)
        if transaction_id in self._mcp_auth_ids:
            raise _auth_validation_error()
        self._mcp_auth_ids.add(transaction_id)
        stopped = threading.Event()
        ownership = {"registered": False, "stopped": False}
        futures: set[Any] = set()
        lock = threading.Lock()

        async def invoke_handler(request: Mapping[str, Any]) -> None:
            result = handler(request)
            if inspect.isawaitable(result):
                await result

        def dispatch(request: Mapping[str, Any]) -> None:
            with lock:
                if stopped.is_set():
                    raise RuntimeError("认证等待已取消")
                future = asyncio.run_coroutine_threadsafe(invoke_handler(request), loop)
                futures.add(future)
            try:
                future.result(timeout=min(180.0, self._client._request_timeout))
            finally:
                with lock:
                    futures.discard(future)
                if not future.done():
                    future.cancel()

        def login() -> dict[str, Any]:
            if stopped.is_set():
                raise CoreMindError("认证等待已取消")
            return self._client._mcp_login(server, transaction_id, dispatch, _ownership=ownership)

        current = asyncio.current_task()
        if current is not None:
            self._mcp_auth_tasks.add(current)
        pending = asyncio.create_task(asyncio.to_thread(login))
        try:
            # 取消外层等待时保留线程任务，由既有收尾路径回收。
            await asyncio.wait({pending})
            return pending.result()
        except asyncio.CancelledError:
            # 与同步 RPC 的登记共用锁：取消后不得迟到登记，也不得取消其他调用的同名事务。
            with self._client._pending_lock:
                stopped.set()
                ownership["stopped"] = True
                registered = ownership["registered"]
            with lock:
                for future in futures:
                    future.cancel()
            try:
                if registered:
                    await asyncio.shield(asyncio.to_thread(self._client.mcp_cancel_auth, transaction_id))
            except CoreMindError:
                pass
            finally:
                try:
                    await asyncio.wait_for(asyncio.shield(pending), timeout=5.0)
                except (CoreMindError, asyncio.TimeoutError):
                    pass
            raise
        finally:
            stopped.set()
            self._mcp_auth_ids.discard(transaction_id)
            if current is not None:
                self._mcp_auth_tasks.discard(current)

    async def mcp_cancel_auth(self, transaction_id: str) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.mcp_cancel_auth, transaction_id)

    async def mcp_logout(self, server: str) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.mcp_logout, server)

    async def inspect_run(self, run_id: str) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.inspect_run, run_id)

    async def resume_run(
        self, run_id: str, *, input: str | None = None,
        operation_id: str | None = None, expected_sequence: int | None = None,
    ) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.resume_run, run_id, input=input,
                                       operation_id=operation_id, expected_sequence=expected_sequence)

    async def checkpoint_diff(self, run_id: str, checkpoint_id: str) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.checkpoint_diff, run_id, checkpoint_id)

    async def task_start(self, task_id: str, definition_id: str, checkpoint: Any) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.task_start, task_id, definition_id, checkpoint)

    async def task_query(self, task_id: str) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.task_query, task_id)

    async def task_resume(self, task_id: str) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.task_resume, task_id)

    async def task_cancel(self, task_id: str) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.task_cancel, task_id)

    async def task_wake(self, task_id: str, wake_id: str, sleep_id: str) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.task_wake, task_id, wake_id, sleep_id)

    async def task_next_wake(self) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.task_next_wake)

    async def task_calls(self, task_id: str) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.task_calls, task_id)

    async def inspect_session_tree(self) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.inspect_session_tree)

    async def create_session_branch(self, branch_id: str, at: Mapping[str, str] | None) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.create_session_branch, branch_id, at)

    async def select_session_branch(self, branch_id: str) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.select_session_branch, branch_id)

    async def fork_session(self, at: Mapping[str, str]) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.fork_session, at)

    async def checkpoint_list(self, run_id: str) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.checkpoint_list, run_id)

    async def checkpoint_create(
        self, run_id: str, path: str, *, operation_id: str | None = None
    ) -> dict[str, Any]:
        return await asyncio.to_thread(
            self._client.checkpoint_create,
            run_id,
            path,
            operation_id=operation_id,
        )

    async def checkpoint_restore(
        self,
        run_id: str,
        checkpoint_id: str,
        *,
        confirm: bool,
        operation_id: str | None = None,
        expected_current: Mapping[str, Any] | None = None,
    ) -> dict[str, Any]:
        return await asyncio.to_thread(
            self._client.checkpoint_restore,
            run_id,
            checkpoint_id,
            confirm=confirm,
            operation_id=operation_id,
            expected_current=expected_current,
        )

    async def register_tool_definition(self, definition: Mapping[str, Any]) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.register_tool_definition, definition)

    async def submit_tool_result(
        self,
        run_id: str,
        call_id: str,
        registration_id: str,
        *,
        result: Any = _MISSING,
        error: str | None = None,
        result_id: str | None = None,
    ) -> dict[str, Any]:
        return await asyncio.to_thread(
            self._client.submit_tool_result,
            run_id,
            call_id,
            registration_id,
            result=result,
            error=error,
            result_id=result_id,
        )

    async def events(
        self, run_id: str, *, after_sequence: int, limit: int | None = None
    ) -> dict[str, Any]:
        return await asyncio.to_thread(
            self._client.events,
            run_id,
            after_sequence=after_sequence,
            limit=limit,
        )

    async def query(self, run_id: str) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.query, run_id)

    async def control(self, command: Mapping[str, Any]) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.control, command)

    async def submit_verification(
        self, run_id: str, request_id: str, candidate_sha256: str, *,
        decision: str, feedback: str = "", control_id: str | None = None,
    ) -> dict[str, Any]:
        return await asyncio.to_thread(self._client.submit_verification, run_id, request_id,
            candidate_sha256, decision=decision, feedback=feedback, control_id=control_id)

    async def close(self) -> None:
        current = asyncio.current_task()
        pending = [task for task in self._mcp_auth_tasks if task is not current]
        for task in pending:
            task.cancel()
        if pending:
            await asyncio.gather(*pending, return_exceptions=True)
        await asyncio.to_thread(self._client.close)

    async def __aenter__(self) -> "AsyncCoreMindClient":
        return await self.start()

    async def __aexit__(self, _type: object, value: BaseException | None, _traceback: object) -> None:
        try:
            await self.close()
        except WorkerShutdownError as error:
            if value is None:
                raise
            _record_shutdown_error(value, error)


def _record_shutdown_error(value: BaseException, error: WorkerShutdownError) -> None:
    value.coremind_shutdown_error = error
    if hasattr(value, "add_note"):
        value.add_note(str(error))


def _auth_validation_error() -> ProtocolError:
    return ProtocolError("认证专用消息格式或身份非法", rpc_code=-32600,
                         coremind_code="protocol_validation_failed")


def _validate_auth_id(value: object) -> None:
    if not isinstance(value, str) or not 1 <= len(value) <= 256 or re.search(r"[\s\x00-\x1f\x7f]", value):
        raise _auth_validation_error()


def parse_mcp_auth_request(message: Mapping[str, Any]) -> dict[str, Any]:
    """只解析专用临时授权通知；不记录 URL 或独立 state、code、Token。"""
    if not isinstance(message, Mapping):
        raise _auth_validation_error()
    params = message.get("params")
    keys = {"schemaVersion", "transactionId", "server", "serverIdentity", "authorizationUrl",
            "expiresAt", "issuer", "clientId", "resource", "scopes"}
    if (set(message) != {"jsonrpc", "protocolVersion", "method", "params"}
            or message.get("jsonrpc") != "2.0" or message.get("protocolVersion") != "2.0"
            or message.get("method") != "mcp_auth_request" or not isinstance(params, Mapping)
            or set(params) != keys or type(params.get("schemaVersion")) is not int
            or params.get("schemaVersion") != 1):
        raise _auth_validation_error()
    for key in ("transactionId", "server"):
        _validate_auth_id(params.get(key))
    if not isinstance(params.get("serverIdentity"), str) or not re.fullmatch(r"[0-9a-f]{64}", params["serverIdentity"]):
        raise _auth_validation_error()
    client = params.get("clientId")
    if not isinstance(client, str) or not 1 <= len(client) <= 1024 or re.search(r"[\s\x00-\x1f\x7f]", client):
        raise _auth_validation_error()
    scopes = params.get("scopes")
    if (not isinstance(scopes, list) or len(scopes) > 32
            or any(not isinstance(scope, str) or not 1 <= len(scope) <= 256
                   or not re.fullmatch(r"[\x21\x23-\x5b\x5d-\x7e]+", scope) for scope in scopes)
            or len(set(scopes)) != len(scopes)):
        raise _auth_validation_error()
    for key in ("authorizationUrl", "issuer", "resource"):
        raw = params.get(key)
        if not isinstance(raw, str) or not 1 <= len(raw) <= 16384 or re.search(r"[\s\x00-\x1f\x7f#@\\]", raw):
            raise _auth_validation_error()
        try:
            url = urlsplit(raw)
            if url.scheme not in {"https", "http"} or not url.hostname or url.username is not None or url.password is not None:
                raise ValueError()
            _ = url.port
            if any(key.lower() in {"code", "access_token", "refresh_token", "id_token", "token", "code_verifier", "client_secret"}
                   for key, _value in parse_qsl(url.query)):
                raise ValueError()
        except ValueError:
            raise _auth_validation_error() from None
    expires = params.get("expiresAt")
    try:
        if not isinstance(expires, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z", expires):
            raise ValueError()
        datetime.fromisoformat(expires.replace("Z", "+00:00"))
    except ValueError:
        raise _auth_validation_error() from None
    return {**params, "scopes": list(scopes)}


def _validate_mcp_auth_result(value: Mapping[str, Any], request: Mapping[str, Any]) -> dict[str, Any]:
    action = request["action"]
    keys = {"schemaVersion", "action", "status"}
    if action == "login":
        keys |= {"transactionId", "server", "serverIdentity"}
    elif action == "cancel":
        keys.add("transactionId")
    else:
        keys.add("server")
    if (set(value) != keys or type(value.get("schemaVersion")) is not int
            or value.get("schemaVersion") != 1 or value.get("action") != action):
        raise _auth_validation_error()
    for key in ("transactionId", "server"):
        if key in keys and value.get(key) != request.get(key):
            raise _auth_validation_error()
    if action == "login":
        if value.get("status") != "authorized" or not isinstance(value.get("serverIdentity"), str) or not re.fullmatch(r"[0-9a-f]{64}", value["serverIdentity"]):
            raise _auth_validation_error()
    elif action == "cancel":
        if value.get("status") not in {"cancelled", "not_found"}:
            raise _auth_validation_error()
    elif value.get("status") != "logged_out":
        raise _auth_validation_error()
    return dict(value)


def parse_verification_request(message: Mapping[str, Any]) -> dict[str, Any]:
    """校验专用本地通知的身份与候选内容摘要，返回宿主可验收的请求。"""

    params = message.get("params")
    candidate = params.get("candidate") if isinstance(params, Mapping) else None
    try:
        candidate_sha256 = hashlib.sha256(candidate.encode("utf-8")).hexdigest() if isinstance(candidate, str) else None
    except UnicodeEncodeError:
        candidate_sha256 = None
    if (
        set(message) != {"jsonrpc", "protocolVersion", "method", "params"}
        or message.get("jsonrpc") != "2.0" or message.get("protocolVersion") != PROTOCOL_V2_VERSION
        or message.get("method") != "verification_request"
        or not isinstance(params, Mapping)
        or set(params) != {"schemaVersion", "runId", "requestId", "stepId", "iteration", "candidateSha256", "candidate"}
        or type(params.get("schemaVersion")) is not int or params["schemaVersion"] != 1
        or not all(_valid_branded_id(params.get(key)) for key in ("runId", "requestId", "stepId"))
        or type(params.get("iteration")) is not int or params["iteration"] < 1
        or candidate_sha256 is None
        or params.get("candidateSha256") != candidate_sha256
    ):
        raise ProtocolError("宿主验收通知的身份或候选摘要非法", rpc_code=-32600,
                            coremind_code="protocol_validation_failed")
    return dict(params)


def _validate_verification_control(command: Mapping[str, Any]) -> None:
    if (
        set(command) != {"schemaVersion", "type", "runId", "controlId", "requestId",
                         "candidateSha256", "decision", "feedback"}
        or type(command.get("schemaVersion")) is not int or command["schemaVersion"] != 1
        or command.get("type") != "verification"
        or not all(_valid_branded_id(command.get(key)) for key in ("runId", "requestId", "controlId"))
        or not isinstance(command.get("candidateSha256"), str)
        or re.fullmatch(r"[0-9a-f]{64}", command["candidateSha256"]) is None
        or command.get("decision") not in ("accept", "reject")
        or not isinstance(command.get("feedback"), str)
        or (command["decision"] == "reject" and not command["feedback"].strip())
    ):
        raise ValueError("宿主验收控制的身份、摘要或决定非法")


def _validate_run_handle(value: Mapping[str, Any], expected_run_id: str) -> dict[str, Any]:
    result = dict(value)
    controls = result.get("availableControls")
    if (
        result.get("runId") != expected_run_id
        or not isinstance(result.get("acceptedAt"), str)
        or result.get("initialCursor") != 0
        or result.get("selectedProtocol") != PROTOCOL_V2_VERSION
        or not isinstance(controls, list)
        or not all(isinstance(item, str) for item in controls)
    ):
        raise ProtocolError(
            "worker 返回的 Protocol v2 RunHandle 非法",
            rpc_code=-32600,
            coremind_code="invalid_run_handle",
        )
    return result


def _validate_checkpoint_result(
    value: Mapping[str, Any],
    *,
    action: str,
    run_id: str,
    operation_id: str | None = None,
    checkpoint_id: str | None = None,
) -> dict[str, Any]:
    result = dict(value)
    valid = result.get("schemaVersion") == 1 and result.get("action") == action
    valid = valid and result.get("runId") == run_id
    if action == "list":
        checkpoints = result.get("checkpoints")
        valid = (
            valid
            and set(result)
            == {"schemaVersion", "action", "runId", "derivedFromSequence", "checkpoints"}
            and _is_nonnegative_int(result.get("derivedFromSequence"))
            and result["derivedFromSequence"] > 0
            and isinstance(checkpoints, list)
            and all(_valid_public_checkpoint(item, run_id) for item in checkpoints)
        )
    elif action == "create":
        valid = (
            valid
            and set(result)
            == {"schemaVersion", "action", "operationId", "status", "runId", "checkpoint"}
            and result.get("operationId") == operation_id
            and result.get("status") in {"applied", "duplicate"}
            and _valid_public_checkpoint(result.get("checkpoint"), run_id)
        )
    elif action == "diff":
        valid = (
            valid
            and _valid_keys(
                result,
                {
                    "schemaVersion",
                    "action",
                    "runId",
                    "checkpointId",
                    "checkpointVersion",
                    "changed",
                    "current",
                    "reversible",
                },
                {"path", "before", "reason"},
            )
            and result.get("checkpointId") == checkpoint_id
            and result.get("checkpointVersion") == 1
            and isinstance(result.get("changed"), bool)
            and isinstance(result.get("reversible"), bool)
            and ("path" not in result or _valid_public_path(result.get("path")))
            and ("before" not in result or _valid_file_state(result.get("before")))
            and ("reason" not in result or isinstance(result.get("reason"), str))
            and _valid_file_state(result.get("current"))
        )
    elif action == "restore":
        valid = (
            valid
            and set(result)
            == {
                "schemaVersion",
                "action",
                "operationId",
                "status",
                "runId",
                "checkpointId",
                "checkpointVersion",
            }
            and result.get("operationId") == operation_id
            and result.get("checkpointId") == checkpoint_id
            and result.get("checkpointVersion") == 1
            and result.get("status") in {"applied", "duplicate"}
        )
    if not valid:
        raise ProtocolError(
            "worker 返回的 Protocol v2 CheckpointResult 非法",
            rpc_code=-32600,
            coremind_code="protocol_validation_failed",
        )
    return result


def _valid_public_checkpoint(value: object, run_id: str) -> bool:
    if not isinstance(value, Mapping):
        return False
    return (
        _valid_keys(
            value,
            {"checkpointVersion", "checkpointId", "runId", "createdAt", "reversible"},
            {"operationId", "path", "before", "after", "reason"},
        )
        and value.get("checkpointVersion") == 1
        and _valid_branded_id(value.get("checkpointId"))
        and value.get("runId") == run_id
        and isinstance(value.get("createdAt"), str)
        and re.fullmatch(
            r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?Z",
            value["createdAt"],
        )
        is not None
        and isinstance(value.get("reversible"), bool)
        and ("operationId" not in value or _valid_branded_id(value.get("operationId")))
        and ("path" not in value or _valid_public_path(value.get("path")))
        and ("before" not in value or _valid_file_state(value.get("before")))
        and ("after" not in value or _valid_file_state(value.get("after")))
        and ("reason" not in value or isinstance(value.get("reason"), str))
    )


def _valid_file_state(value: object) -> bool:
    if (
        not isinstance(value, Mapping)
        or not _valid_keys(value, {"existed"}, {"sha256"})
        or not isinstance(value.get("existed"), bool)
    ):
        return False
    if not value["existed"]:
        return "sha256" not in value
    sha256 = value.get("sha256")
    return isinstance(sha256, str) and re.fullmatch(r"[0-9a-f]{64}", sha256) is not None


def _valid_keys(value: Mapping[str, Any], required: set[str], optional: set[str]) -> bool:
    keys = set(value)
    return required <= keys <= required | optional


def _valid_public_path(value: object) -> bool:
    if not isinstance(value, str) or not value:
        return False
    posix = PurePosixPath(value)
    windows = PureWindowsPath(value)
    return (
        not posix.is_absolute()
        and not windows.is_absolute()
        and not windows.drive
        and ".." not in posix.parts
        and ".." not in windows.parts
    )


def _validate_tool_registration_receipt(
    value: Mapping[str, Any], definition: Mapping[str, Any]
) -> dict[str, Any]:
    result = dict(value)
    if (
        set(result)
        != {"schemaVersion", "registrationId", "toolId", "definitionFingerprint", "status"}
        or result.get("schemaVersion") != 1
        or result.get("registrationId") != definition.get("registrationId")
        or result.get("toolId") != definition.get("toolId")
        or result.get("status") not in {"registered", "duplicate", "conflict"}
        or not _valid_prefixed_sha256(result.get("definitionFingerprint"))
    ):
        raise ProtocolError(
            "worker 返回的 Protocol v2 ToolRegistrationReceipt 非法",
            rpc_code=-32600,
            coremind_code="protocol_validation_failed",
        )
    return result


def _validate_tool_call(value: Mapping[str, Any]) -> Mapping[str, Any]:
    if (
        set(value)
        != {
            "schemaVersion",
            "runId",
            "callId",
            "registrationId",
            "toolId",
            "name",
            "argumentsFingerprint",
            "args",
        }
        or value.get("schemaVersion") != 1
        or not all(
            _valid_branded_id(value.get(key))
            for key in ("runId", "callId", "registrationId", "toolId")
        )
        or not isinstance(value.get("name"), str)
        or not value.get("name")
        or not _valid_prefixed_sha256(value.get("argumentsFingerprint"))
        or "args" not in value
    ):
        raise ProtocolError(
            "worker 返回的 Protocol v2 ToolCall 非法",
            rpc_code=-32600,
            coremind_code="protocol_validation_failed",
        )
    return dict(value)


def _validate_tool_cancel(value: Mapping[str, Any]) -> Mapping[str, Any]:
    if (
        set(value)
        != {"schemaVersion", "runId", "callId", "registrationId", "toolId", "reason"}
        or value.get("schemaVersion") != 1
        or not all(
            _valid_branded_id(value.get(key))
            for key in ("runId", "callId", "registrationId", "toolId")
        )
        or value.get("reason") != "aborted"
    ):
        raise ProtocolError(
            "worker 返回的 Protocol v2 ToolCancel 非法",
            rpc_code=-32600,
            coremind_code="protocol_validation_failed",
        )
    return dict(value)


def _valid_branded_id(value: object) -> bool:
    return (
        isinstance(value, str)
        and 0 < len(value) <= 256
        and not any(
            character.isspace() or ord(character) < 32 or ord(character) == 127
            for character in value
        )
    )


def _validate_tool_result_receipt(
    value: Mapping[str, Any], request: Mapping[str, Any]
) -> dict[str, Any]:
    result = dict(value)
    if (
        set(result)
        != {"schemaVersion", "resultId", "runId", "callId", "registrationId", "status"}
        or result.get("schemaVersion") != 1
        or any(result.get(key) != request.get(key) for key in ("resultId", "runId", "callId", "registrationId"))
        or result.get("status") not in {"accepted", "duplicate", "conflict", "unknown", "late"}
    ):
        raise ProtocolError(
            "worker 返回的 Protocol v2 ToolResultReceipt 非法",
            rpc_code=-32600,
            coremind_code="protocol_validation_failed",
        )
    return result


def _valid_prefixed_sha256(value: object) -> bool:
    return (
        isinstance(value, str)
        and value.startswith("sha256:")
        and len(value) == 71
        and all(character in "0123456789abcdef" for character in value[7:])
    )


def _is_tool_discovery_challenge(error: ProtocolError) -> bool:
    details = error.details
    return (
        error.coremind_code == "protocol_capability_missing"
        and isinstance(details, Mapping)
        and set(details) == {"schemaVersion", "requiredCapabilities", "retryInitialize"}
        and type(details.get("schemaVersion")) is int
        and details["schemaVersion"] == 1
        and details.get("requiredCapabilities") == ["toolDiscovery"]
        and details.get("retryInitialize") is True
    )


def _validate_tool_discovery_summary(event: object) -> None:
    if not isinstance(event, Mapping) or event.get("type") not in {"context_prefix", "provider_request"} or "toolDiscovery" not in event:
        return
    summary = event["toolDiscovery"]
    if (
        not isinstance(summary, Mapping)
        or set(summary) != {"version", "catalogFingerprint", "generation", "selectionFingerprint", "toolCount"}
        or type(summary.get("version")) is not int
        or summary["version"] != 1
        or not isinstance(summary.get("catalogFingerprint"), str)
        or not isinstance(summary.get("selectionFingerprint"), str)
        or any(type(summary.get(key)) is not int or summary[key] < 0 for key in ("generation", "toolCount"))
    ):
        raise ProtocolError("worker 返回的工具发现摘要非法", rpc_code=-32600,
                            coremind_code="protocol_validation_failed")


def _validate_tool_discovery_trace(trace: object) -> None:
    if isinstance(trace, list):
        for entry in trace:
            if isinstance(entry, Mapping):
                _validate_tool_discovery_summary(entry.get("event"))


def _validate_events_page(value: Mapping[str, Any], run_id: str) -> dict[str, Any]:
    result = dict(value)
    events = result.get("events")
    if (
        result.get("schemaVersion") != 1
        or result.get("runId") != run_id
        or not isinstance(result.get("nextCursor"), int)
        or not isinstance(result.get("hasMore"), bool)
        or not isinstance(events, list)
        or not all(isinstance(item, Mapping) for item in events)
    ):
        raise ProtocolError(
            "worker 返回的 Protocol v2 事件页非法",
            rpc_code=-32600,
            coremind_code="invalid_event_page",
        )
    for event in events:
        _validate_tool_discovery_summary(event.get("payload"))
    return result


def _validate_query_result(value: Mapping[str, Any], run_id: str) -> dict[str, Any]:
    result = dict(value)
    if (
        result.get("schemaVersion") != 1
        or result.get("runId") != run_id
        or not isinstance(result.get("derivedFromSequence"), int)
        or not isinstance(result.get("projection"), Mapping)
    ):
        raise ProtocolError(
            "worker 返回的 Protocol v2 Projection Query 非法",
            rpc_code=-32600,
            coremind_code="invalid_projection_query",
        )
    _validate_tool_discovery_trace(result["projection"].get("trace"))
    return result


def _validate_control_receipt(
    value: Mapping[str, Any], command: Mapping[str, Any]
) -> dict[str, Any]:
    result = dict(value)
    if (
        result.get("schemaVersion") != 1
        or result.get("controlId") != command.get("controlId")
        or result.get("runId") != command.get("runId")
        or result.get("status")
        not in {"accepted", "applied", "rejected", "duplicate", "conflict"}
    ):
        raise ProtocolError(
            "worker 返回的 Protocol v2 ControlReceipt 非法",
            rpc_code=-32600,
            coremind_code="invalid_control_receipt",
        )
    return result


def _validate_run_result(
    value: Mapping[str, Any], *, require_observability: bool = False
) -> dict[str, Any]:
    result = dict(value)
    snapshot = result.get("snapshot")
    required = {
        "schemaVersion",
        "runId",
        "operation",
        "outcome",
        "metrics",
        "evaluation",
        "releaseReadiness",
        "trace",
        "checkpoints",
        "artifacts",
        "extensions",
        "resumable",
    }
    if not isinstance(snapshot, Mapping) or set(snapshot) != required:
        raise ProtocolError(
            "worker 返回的 RunSnapshot 缺失或不符合协议",
            rpc_code=-32600,
            coremind_code="invalid_run_snapshot",
        )
    if snapshot.get("schemaVersion") != 1 or snapshot.get("runId") != result.get("runId"):
        raise ProtocolError(
            "worker 返回的 RunSnapshot 版本或 runId 不一致",
            rpc_code=-32600,
            coremind_code="invalid_run_snapshot",
        )
    if snapshot.get("outcome") != result.get("outcome"):
        raise ProtocolError(
            "worker 返回的 RunSnapshot 与运行终态不一致",
            rpc_code=-32600,
            coremind_code="invalid_run_snapshot",
        )
    if require_observability:
        _validate_observability(result.get("observability"))
    _validate_tool_discovery_trace(result.get("trace"))
    _validate_tool_discovery_trace(snapshot.get("trace"))
    return result


def _validate_observability(value: object) -> None:
    if not isinstance(value, Mapping):
        _raise_invalid_observability()
    telemetry = value.get("telemetry")
    calls = value.get("calls")
    run = value.get("run")
    turns = value.get("turns")
    tools = value.get("tools")
    errors = value.get("errors")
    context = value.get("context")
    artifacts = value.get("artifacts")
    shared_state = value.get("sharedState")
    recovery = value.get("recovery")
    required = {
        "schemaVersion",
        "localEnabled",
        "derivedFromSequence",
        "run",
        "turns",
        "calls",
        "tools",
        "errors",
        "context",
        "artifacts",
        "sharedState",
        "recovery",
        "telemetry",
    }
    if (
        not required.issubset(value)
        or not isinstance(telemetry, Mapping)
        or not isinstance(calls, Mapping)
        or not isinstance(run, Mapping)
        or not isinstance(turns, Mapping)
        or not isinstance(tools, list)
        or not isinstance(errors, list)
        or not isinstance(context, Mapping)
        or not isinstance(artifacts, Mapping)
        or not isinstance(shared_state, Mapping)
        or not isinstance(recovery, Mapping)
    ):
        _raise_invalid_observability()
    if (
        value.get("schemaVersion") != 1
        or value.get("localEnabled") is not True
        or not _is_nonnegative_int(value.get("derivedFromSequence"))
        or not _is_nonnegative_number(calls.get("durationMs"))
        or telemetry.get("mode") not in {"DISABLED", "FEEDBACK_ONLY", "FULL"}
        or telemetry.get("source") not in {"default", "configured", "legacy_default"}
        or telemetry.get("contentLevel") not in {"metrics_only", "content"}
        or not isinstance(telemetry.get("exporterLoaded"), bool)
        or not isinstance(telemetry.get("shutdownTimedOut"), bool)
        or telemetry.get("deliverySemantics") != "best_effort_handoff_not_delivery"
        or not _is_string_list(telemetry.get("allowedFields"))
        or not isinstance(telemetry.get("authorizedScopes"), list)
    ):
        _raise_invalid_observability()
    last_failure = telemetry.get("lastFailure")
    if last_failure is not None and last_failure not in {
        "dns",
        "tls",
        "http_401",
        "http_429",
        "timeout",
        "exporter_failed",
        "exporter_unavailable",
        "egress_policy_missing",
        "egress_policy_denied",
        "configuration_mismatch",
        "feedback_consent_missing",
        "content_consent_missing",
        "redaction_failed",
    }:
        _raise_invalid_observability()
    if (
        run.get("status") not in {"finished", "paused", "interrupted"}
        or not isinstance(run.get("resumable"), bool)
        or (
            "operationState" in run
            and not isinstance(run.get("operationState"), str)
        )
        or (
            "durationMs" in run
            and not _is_nonnegative_number(run.get("durationMs"))
        )
        or not _has_nonnegative_counters(turns, ("started", "completed", "active"))
        or not _has_nonnegative_counters(
            calls, ("started", "completed", "failed", "active")
        )
        or not _has_nonnegative_counters(
            context, ("budgets", "compactions", "failures")
        )
        or not _has_nonnegative_counters(artifacts, ("stored", "blocked"))
        or not _has_nonnegative_counters(shared_state, ("pendingControls",))
        or not isinstance(recovery.get("resumable"), bool)
        or recovery.get("resumable") != run.get("resumable")
        or (
            "operationState" in recovery
            and not isinstance(recovery.get("operationState"), str)
        )
    ):
        _raise_invalid_observability()
    for tool in tools:
        if not _is_tool_lifecycle(tool):
            _raise_invalid_observability()
    for error in errors:
        if (
            not isinstance(error, Mapping)
            or not _is_nonnegative_int(error.get("sequence"))
            or not isinstance(error.get("message"), str)
            or not isinstance(error.get("fatal"), bool)
        ):
            _raise_invalid_observability()
    for counter in ("queued", "handedOff", "failed", "dropped", "duplicates"):
        if not _is_nonnegative_int(telemetry.get(counter)):
            _raise_invalid_observability()
    endpoint_origin = telemetry.get("endpointOrigin")
    if endpoint_origin is not None and not _is_safe_origin(endpoint_origin):
        _raise_invalid_observability()
    for scope in telemetry["authorizedScopes"]:
        if (
            not isinstance(scope, Mapping)
            or not isinstance(scope.get("runId"), str)
            or not isinstance(scope.get("consentId"), str)
            or not _is_sha256(scope.get("scopeFingerprint"))
            or scope.get("kind") not in {"feedback", "content"}
            or not _is_safe_origin(scope.get("targetOrigin"))
            or scope.get("contentLevel") not in {"metrics_only", "content"}
            or not _is_string_list(scope.get("allowedFields"))
            or not isinstance(scope.get("grantedAt"), str)
            or (
                "throughSequence" in scope
                and not _is_nonnegative_int(scope.get("throughSequence"))
            )
            or (
                scope.get("kind") == "feedback"
                and not _is_sha256(scope.get("factPrefixFingerprint"))
            )
            or (
                scope.get("kind") == "content"
                and (
                    not isinstance(scope.get("retentionPurpose"), str)
                    or not scope.get("retentionPurpose")
                    or not isinstance(scope.get("revocationMethod"), str)
                    or not scope.get("revocationMethod")
                )
            )
        ):
            _raise_invalid_observability()


def _raise_invalid_observability() -> None:
    raise ProtocolError(
        "worker 返回的 LocalObservability Projection 不符合协议",
        rpc_code=-32600,
        coremind_code="invalid_observability",
    )


def _is_nonnegative_int(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value >= 0


def _is_nonnegative_number(value: object) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and value >= 0
        and value != float("inf")
    )


def _is_string_list(value: object) -> bool:
    return isinstance(value, list) and all(isinstance(item, str) for item in value)


def _has_nonnegative_counters(value: Mapping[str, Any], keys: Sequence[str]) -> bool:
    return all(_is_nonnegative_int(value.get(key)) for key in keys)


_TOOL_PHASES = (
    "call_recorded",
    "capability_resolved",
    "policy_resolved",
    "approval_resolved",
    "lease_acquired",
    "checkpoint_durable",
    "started_durable",
    "executing",
    "observed",
    "result_durable",
    "terminal",
)

_TOOL_RESULT_AXES = {
    "executionOutcome": {"not_invoked", "returned", "threw", "timed_out", "aborted"},
    "effectState": {"not_started", "started", "committed", "unknown"},
    "persistenceState": {"pending", "durable", "failed", "unknown"},
    "recoveryDisposition": {"replay_safe", "requires_proof", "requires_human", "forbidden"},
    "cleanupState": {"not_needed", "pending", "quiescent", "failed"},
    "authorizationState": {"pending", "allowed", "approved", "denied", "expired"},
    "environmentState": {"available", "degraded", "unavailable"},
}

_TOOL_RESULT_AXES_BY_PHASE = {
    "call_recorded": set(),
    "capability_resolved": {"recoveryDisposition", "environmentState"},
    "policy_resolved": {"authorizationState"},
    "approval_resolved": {"authorizationState"},
    "lease_acquired": {"environmentState"},
    "checkpoint_durable": set(),
    "started_durable": {"effectState", "cleanupState"},
    "executing": {"environmentState"},
    "observed": {
        "executionOutcome",
        "effectState",
        "cleanupState",
        "environmentState",
    },
    "result_durable": {"persistenceState"},
    "terminal": {"cleanupState"},
}

_TOOL_RESULT_DEFAULTS = {
    "executionOutcome": "not_invoked",
    "effectState": "not_started",
    "persistenceState": "pending",
    "recoveryDisposition": "requires_human",
    "cleanupState": "not_needed",
    "authorizationState": "pending",
    "environmentState": "available",
}


def _is_tool_lifecycle(value: object) -> bool:
    if not isinstance(value, Mapping):
        return False
    current_phase = value.get("currentPhase")
    phases = value.get("phases")
    if (
        value.get("version") != 1
        or not _is_nonblank_string(value.get("agent"))
        or not _is_nonblank_string(value.get("callId"))
        or not _is_nonblank_string(value.get("tool"))
        or current_phase not in _TOOL_PHASES
        or not isinstance(value.get("terminal"), bool)
        or value.get("terminal") != (current_phase == "terminal")
        or not isinstance(phases, list)
        or not _is_tool_result(value.get("result"), require_all=True)
        or ("stepId" in value and not _is_nonblank_string(value.get("stepId")))
    ):
        return False
    current_index = _TOOL_PHASES.index(current_phase)
    if len(phases) != current_index + 1:
        return False
    projected_result = dict(_TOOL_RESULT_DEFAULTS)
    for index, resolution in enumerate(phases):
        if not isinstance(resolution, Mapping) or resolution.get("phase") != _TOOL_PHASES[index]:
            return False
        phase = resolution.get("phase")
        status = resolution.get("status")
        if status not in {"completed", "skipped", "failed"}:
            return False
        if phase in {"call_recorded", "terminal"} and status != "completed":
            return False
        if status != "completed":
            reason = resolution.get("reason")
            if not isinstance(reason, str) or not reason.strip():
                return False
        result_patch = resolution.get("result")
        if "result" in resolution:
            if not _is_tool_result(result_patch, require_all=False):
                return False
            if any(axis not in _TOOL_RESULT_AXES_BY_PHASE[phase] for axis in result_patch):
                return False
            next_effect = result_patch.get("effectState")
            if next_effect is not None and not _can_transition_effect_state(
                projected_result["effectState"], next_effect
            ):
                return False
            next_execution = result_patch.get("executionOutcome")
            if (
                next_execution is not None
                and projected_result["executionOutcome"] != "not_invoked"
                and next_execution != projected_result["executionOutcome"]
            ):
                return False
            projected_result.update(result_patch)
    return dict(value["result"]) == projected_result


def _is_tool_result(value: object, *, require_all: bool) -> bool:
    if not isinstance(value, Mapping):
        return False
    if require_all and set(value) != set(_TOOL_RESULT_AXES):
        return False
    return all(
        axis in _TOOL_RESULT_AXES and item in _TOOL_RESULT_AXES[axis]
        for axis, item in value.items()
    )


def _can_transition_effect_state(previous: object, next_value: object) -> bool:
    if previous == "not_started":
        return True
    if previous == "started":
        return next_value in {"started", "committed", "unknown"}
    if previous == "committed":
        return next_value == "committed"
    return previous == "unknown" and next_value == "unknown"


def _is_nonblank_string(value: object) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _is_sha256(value: object) -> bool:
    return (
        isinstance(value, str)
        and len(value) == 64
        and all(character in "0123456789abcdef" for character in value)
    )


def _is_safe_origin(value: object) -> bool:
    if not isinstance(value, str):
        return False
    parsed = urlsplit(value)
    return (
        parsed.scheme in {"http", "https"}
        and bool(parsed.netloc)
        and parsed.username is None
        and parsed.password is None
        and value == f"{parsed.scheme}://{parsed.netloc}"
    )


def _discover_worker_command() -> list[str]:
    explicit = os.environ.get("COREMIND_WORKER_PATH")
    candidates: list[Path] = []
    if explicit:
        candidates.append(Path(explicit))
    package_root = Path(__file__).resolve().parent
    candidates.append(package_root / "_worker" / "coremind-worker.mjs")
    repository_root = package_root.parents[2] if len(package_root.parents) > 2 else package_root
    candidates.append(repository_root / "packages" / "coremind-worker" / "dist" / "stdio.js")
    node = shutil.which("node")
    for candidate in candidates:
        if candidate.is_file():
            if not node:
                raise WorkerNotFoundError("已找到 worker，但系统 PATH 中没有 Node.js 22.19+")
            return [node, str(candidate)]
    executable = shutil.which("coremind-worker")
    if executable:
        return [executable]
    raise WorkerNotFoundError(
        "找不到 CoreMind Node worker。请安装随 PyPI 包提供的 worker，或设置 COREMIND_WORKER_PATH"
    )


def _verify_bundled_worker(command: Sequence[str]) -> None:
    """启动随 wheel 分发的 Worker 前校验版本、协议与内容摘要。"""

    if len(command) < 2:
        return
    worker = Path(command[1]).resolve()
    bundled = Path(__file__).resolve().parent / "_worker" / "coremind-worker.mjs"
    if worker != bundled.resolve():
        return
    manifest_path = bundled.with_name("manifest.json")
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        actual_sha256 = hashlib.sha256(bundled.read_bytes()).hexdigest()
    except (OSError, ValueError) as error:
        raise WorkerNotFoundError(f"无法校验随包 Worker：{error}") from error

    from . import __version__

    if manifest.get("version") != __version__:
        raise WorkerNotFoundError(
            f"随包 Worker 版本漂移：SDK={__version__}，Worker={manifest.get('version')}"
        )
    if manifest.get("protocolVersion") != PROTOCOL_VERSION:
        raise WorkerNotFoundError(
            f"随包 Worker 协议漂移：SDK={PROTOCOL_VERSION}，Worker={manifest.get('protocolVersion')}"
        )
    if manifest.get("bundleSha256") != actual_sha256:
        raise WorkerNotFoundError("随包 Worker 内容摘要不匹配；请重新安装 coremind-ai")


def _validate_v2_initialize_result(value: Mapping[str, Any]) -> None:
    """校验 Node Runtime 身份、迁移窗口与精确 v2 Schema 指纹。"""

    manifest_path = Path(__file__).resolve().parent / "_worker" / "manifest.json"
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise WorkerNotFoundError(f"无法读取随包 Worker 清单：{error}") from error
    expected = manifest.get("protocolV2SchemaFingerprint")
    if value.get("schemaFingerprint") != expected:
        raise ProtocolError(
            "Protocol v2 Schema 指纹不匹配",
            rpc_code=-32000,
            coremind_code="protocol_version_mismatch",
        )
    migration = value.get("migration")
    warnings = value.get("warnings")
    if (
        manifest.get("protocolV2Version") != PROTOCOL_V2_VERSION
        or value.get("runtime") != "node"
        or not isinstance(warnings, list)
        or not all(isinstance(warning, str) for warning in warnings)
        or not isinstance(migration, Mapping)
        or migration.get("v1Supported") is not True
        or migration.get("v1SupportedThrough") != "0.4.x"
        or migration.get("earliestRemoval") != "0.5.0"
    ):
        raise ProtocolError(
            "worker 返回的 Protocol v2 初始化身份或迁移窗口非法",
            rpc_code=-32600,
            coremind_code="protocol_validation_failed",
        )


def _schema_from_callable(function: Callable[..., Any], parameters: Mapping[str, Any] | None) -> dict[str, Any]:
    # Python 3.14 的原生延迟注解不能因返回类型未定义而阻断参数推导。
    options = {"annotation_format": inspect.Format.FORWARDREF} if hasattr(inspect, "Format") else {}
    target = inspect.unwrap(function)
    supplied = 0
    if parameters and isinstance(target, functools.partial):
        if hasattr(functools, "Placeholder") and any(arg is functools.Placeholder for arg in target.args):
            raise CoreMindError("Python 工具不支持仅限位置参数占位符")
        supplied = len(target.args)
        target = inspect.unwrap(target.func)
    if parameters and not inspect.isroutine(target) and not inspect.isclass(target):
        target = target.__call__
    if parameters and (inspect.isfunction(target) or inspect.ismethod(target)):
        # 显式 Schema 只需确认能按名称调用，读取代码对象不会执行延迟注解。
        code = target.__code__
        bound = supplied + int(inspect.ismethod(function) or inspect.ismethod(target))
        positional = code.co_varnames[bound:code.co_posonlyargcount]
    else:
        try:
            signature = inspect.signature(function, **options)
        except (TypeError, ValueError) as error:
            raise CoreMindError("无法检查 Python 工具签名；请包装为可按名称传参的函数") from error
        positional = [name for name, param in signature.parameters.items() if param.kind == param.POSITIONAL_ONLY]
    if positional:
        raise CoreMindError(f"Python 工具不支持仅限位置参数 {positional[0]}；参数须可按名称传入")
    if parameters:
        return dict(parameters)

    def parameter_annotations():
        pass

    # 只解析参数；返回注解不属于工具输入合同，也不改写调用方的注解。
    parameter_annotations.__annotations__ = {
        name: parameter.annotation for name, parameter in signature.parameters.items()
        if parameter.annotation is not inspect.Parameter.empty
    }
    try:
        annotations = get_type_hints(
            parameter_annotations, globalns=getattr(inspect.unwrap(function), "__globals__", {}),
            include_extras=True,
        )
    except (NameError, TypeError, SyntaxError, AttributeError) as error:
        raise CoreMindError(
            f"Python 工具 {function.__name__} 无法解析参数类型注解；请显式提供 parameters"
        ) from error
    properties: dict[str, Any] = {}
    required: list[str] = []
    for name, parameter in signature.parameters.items():
        if parameter.kind in {parameter.VAR_POSITIONAL, parameter.VAR_KEYWORD}:
            raise CoreMindError(f"Python 工具 {function.__name__} 不支持 *args/**kwargs")
        properties[name] = _annotation_schema(annotations.get(name, parameter.annotation))
        if parameter.default is inspect.Parameter.empty:
            required.append(name)
    schema: dict[str, Any] = {
        "type": "object",
        "properties": properties,
        "additionalProperties": False,
    }
    if required:
        schema["required"] = required
    return schema


def _normalize_tool_effect(effect: Mapping[str, Any]) -> dict[str, Any]:
    """校验并复制工具副作用声明，避免把不可证明的权限信息发送给 worker。"""

    allowed = {"read", "write", "process", "network", "external"}
    operations = effect.get("operations")
    reversible = effect.get("reversible")
    if (
        not isinstance(operations, list)
        or not operations
        or any(operation not in allowed for operation in operations)
        or not isinstance(reversible, bool)
    ):
        raise CoreMindError("Python 工具必须提供有效 effect 副作用声明")
    normalized: dict[str, Any] = {
        "operations": list(dict.fromkeys(operations)),
        "reversible": reversible,
    }
    for field in ("pathFields", "urlFields"):
        value = effect.get(field)
        if value is None:
            continue
        if not isinstance(value, list) or any(not isinstance(item, str) or not item for item in value):
            raise CoreMindError(f"Python 工具 effect.{field} 必须是非空字符串数组")
        normalized[field] = list(value)
    return normalized


def _annotation_schema(annotation: Any) -> dict[str, Any]:
    if annotation is inspect.Parameter.empty or annotation is Any:
        return {}
    origin = get_origin(annotation)
    args = get_args(annotation)
    if origin in {Union, UnionType} and type(None) in args:
        non_null = [item for item in args if item is not type(None)]
        return _annotation_schema(non_null[0]) if len(non_null) == 1 else {}
    if annotation is str:
        return {"type": "string"}
    if annotation is bool:
        return {"type": "boolean"}
    if annotation is int:
        return {"type": "integer"}
    if annotation is float:
        return {"type": "number"}
    if origin in {list, tuple, set}:
        return {"type": "array", "items": _annotation_schema(args[0]) if args else {}}
    if origin is dict or annotation is dict:
        return {"type": "object"}
    return {}
