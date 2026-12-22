"""knowhub /api/kh 客户端:登录会话、库/文件夹、上传、任务跟踪。

契约:docs/INTERFACE-CONTRACT.md §B。

v2(MiniMax 审查后):
- P0-03/P1-13:任务跟踪改用 GET /api/kh/sources/{id} 轻量轮询单源的
  job_status/updating(serialize_source 的 job_status 取该源最新 job,
  服务端已按 created_at DESC——不依赖全量 /jobs 反查,也不会取到旧 job);
  轮询指数退避 5→10→20→30s 封顶。
- P0-06:IDEMPOTENCY_CONFLICT 重试分支重建请求体并记录告警指纹。
- P2-09 注:401 只重登一次,二次仍 401 由 _json 抛 KnowhubError,无递归。
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Any

import requests

TERMINAL_OK = ("succeeded", "partial", "success")
FOLDER_NAMES = ("日报", "周报", "月报", "事件追踪")
DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


class KnowhubError(Exception):
    def __init__(self, code: str, message: str, status: int) -> None:
        super().__init__(f"{status} {code}: {message}")
        self.code, self.message, self.status = code, message, status


@dataclass(frozen=True)
class UploadResult:
    source_id: str
    name: str
    reused: bool
    version_id: str | None
    job_status: str | None   # serialize_source.job_status(最新任务状态)


class KnowhubClient:
    def __init__(self, base_url: str, username: str, password: str, user_agent: str, timeout: int = 60) -> None:
        self._http = requests.Session()
        self._http.headers["User-Agent"] = user_agent
        self._base = base_url.rstrip("/")
        self._username, self._password = username, password
        self._timeout = timeout

    # ── 会话 ─────────────────────────────────────────────────

    def login(self) -> None:
        r = self._http.post(
            self._base + "/api/kh/login",
            json={"username": self._username, "password": self._password},
            timeout=self._timeout,
        )
        if r.status_code == 429:
            raise KnowhubError("LOGIN_RATE_LIMIT", "登录限速,退避≥5分钟", 429)
        if r.status_code != 200:
            raise KnowhubError("LOGIN_FAILED", r.text[:200], r.status_code)

    def _request(self, method: str, path: str, **kw: Any) -> requests.Response:
        """带一次性 401 重登的请求。重登后仍 401 → 由 _json/upload 抛错,不递归(P2-09)。"""
        kw.setdefault("timeout", self._timeout)
        r = self._http.request(method, self._base + path, **kw)
        if r.status_code == 401:
            self.login()
            r = self._http.request(method, self._base + path, **kw)
        return r

    def _json(self, method: str, path: str, **kw: Any) -> Any:
        r = self._request(method, path, **kw)
        if r.status_code >= 400:
            err = {}
            try:
                err = r.json().get("error", {})
            except ValueError:
                pass
            raise KnowhubError(err.get("code", "UNKNOWN"), err.get("message", r.text[:200]), r.status_code)
        return r.json().get("data")

    # ── 库与文件夹 ───────────────────────────────────────────

    def find_library(self, name: str) -> str:
        for lib in self._json("GET", "/api/kh/libraries") or []:
            if lib.get("name") == name:
                return lib["id"]
        raise KnowhubError("LIBRARY_NOT_FOUND", f"管理员需先创建库 {name!r}(company 空间)", 404)

    def ensure_folders(self, library_id: str) -> dict[str, str]:
        """返回 {文件夹名: id}。已存在则复用(按名匹配,桥只维护固定一级结构)。"""
        existing = {f["name"]: f["id"] for f in self._json("GET", f"/api/kh/libraries/{library_id}/folders") or []}
        for name in FOLDER_NAMES:
            if name not in existing:
                created = self._json("POST", f"/api/kh/libraries/{library_id}/folders", json={"name": name})
                existing[name] = created["id"]
        return existing

    # ── 上传 ─────────────────────────────────────────────────

    def upload_docx(
        self,
        library_id: str,
        folder_id: str,
        file_name: str,
        content: bytes,
        idempotency_key: str,
        replaces_id: str | None = None,
    ) -> UploadResult:
        """上传单个 DOCX。replaces_id 语义:被替换的 **source id**(kh_sources.id,
        content.py 的 source() 按源查询;不是 version id——见契约 §B3 v2 说明)。"""
        r = self._request(
            "POST",
            f"/api/kh/libraries/{library_id}/upload",
            files=self._files_field(file_name, content),
            data=self._form(folder_id, replaces_id),
            headers={"Idempotency-Key": idempotency_key},
            timeout=300,
        )
        if r.status_code == 409 and "IDEMPOTENCY" in r.text:
            # P0-06:键指纹冲突 = 键生成缺陷。换后缀重试一次并留告警指纹;
            # 重试分支完整重建请求体,不依赖 requests 内部可重入性。
            print(f"[WARN] IDEMPOTENCY_CONFLICT key={idempotency_key} resp={r.text[:200]} — 用后缀重试,请核查键生成")
            r = self._request(
                "POST",
                f"/api/kh/libraries/{library_id}/upload",
                files=self._files_field(file_name, content),
                data=self._form(folder_id, replaces_id),
                headers={"Idempotency-Key": idempotency_key + "-r1"},
                timeout=300,
            )
        if r.status_code == 413:
            raise KnowhubError("PAYLOAD_TOO_LARGE", "DOCX 超过 500MB(渲染异常)", 413)
        if r.status_code >= 400:
            err = {}
            try:
                err = r.json().get("error", {})
            except ValueError:
                pass
            raise KnowhubError(err.get("code", "UPLOAD_FAILED"), err.get("message", r.text[:200]), r.status_code)
        first = r.json()["data"][0]
        return UploadResult(
            source_id=first["id"],
            name=first.get("name", file_name),
            reused=bool(first.get("reused")),
            version_id=first.get("candidate_version") or first.get("current_version"),
            job_status=first.get("job_status"),
        )

    @staticmethod
    def _files_field(file_name: str, content: bytes) -> dict[str, tuple[str, bytes, str]]:
        return {"files": (file_name, content, DOCX_MIME)}

    @staticmethod
    def _form(folder_id: str, replaces_id: str | None) -> dict[str, str]:
        data = {"folder_id": folder_id}
        if replaces_id:
            data["replaces_id"] = replaces_id
        return data

    # ── 任务与源 ─────────────────────────────────────────────

    def get_source(self, source_id: str) -> dict[str, Any]:
        """单源详情:含 job_status / updating / wiki_status / status_detail。"""
        return self._json("GET", f"/api/kh/sources/{source_id}")

    def retry_job(self, job_id: str) -> dict[str, Any]:
        return self._json("POST", f"/api/kh/jobs/{job_id}/retry")

    def jobs_for_source(self, source_id: str) -> list[dict[str, Any]]:
        """该源的全部任务,按创建时间新→旧(列表端点即 DESC;首条为最新,P1-13)。"""
        return [j for j in (self._json("GET", "/api/kh/jobs") or []) if j.get("source_id") == source_id]

    def wait_for_source(self, source_id: str, timeout: int) -> str:
        """轮询单源任务至终态。返回终态(succeeded/partial/success)或 timeout/blocked_config。

        P0-03:指数退避 5→10→20→30 封顶;blocked_config 直接返回并告警
        (配置模型后任务自动恢复,由下一轮补扫确认——P1-05)。
        knowhub 无单 job 查询路由,单源端点是最轻量的观察面。
        """
        deadline = time.monotonic() + timeout
        delay = 5.0
        while time.monotonic() < deadline:
            src = self.get_source(source_id)
            status = str(src.get("job_status", "unknown"))
            if status in TERMINAL_OK:
                return status
            if status == "failed":
                return status  # retry 决策交给调用方(需要 job_id,经 list_sources 侧查)
            if status == "blocked_config":
                return status
            time.sleep(delay)
            delay = min(30.0, delay * 2)
        return "timeout"

    def list_sources(self, library_id: str, folder_id: str, prefix: str = "AIHOT-") -> list[dict[str, Any]]:
        return self._json(
            "GET", f"/api/kh/libraries/{library_id}/sources", params={"folder_id": folder_id, "q": prefix}
        ) or []
