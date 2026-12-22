"""Read and job routes for the automatic evidence Wiki."""

from __future__ import annotations

from functools import lru_cache
import os
from pathlib import Path

from fastapi import APIRouter, Header, HTTPException, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel

from sirchmunk.wiki.service import WikiError, WikiService


router = APIRouter(prefix="/api/v1/wiki", tags=["wiki"])
_active_services: set[WikiService] = set()


class PagePatch(BaseModel):
    protected_content: str


class FolderCreate(BaseModel):
    path: str


@lru_cache(maxsize=8)
def _for_work_path(work_path: str) -> WikiService:
    service = WikiService(work_path)
    _active_services.add(service)
    return service


def close_wiki_services() -> None:
    for service in tuple(_active_services):
        service.close()
    _active_services.clear()
    _for_work_path.cache_clear()


def get_wiki_service() -> WikiService:
    root = str(Path(os.getenv("SIRCHMUNK_WORK_PATH", os.path.expanduser("~/.sirchmunk"))).resolve())
    return _for_work_path(root)


def _response(call):
    try:
        return {"success": True, "data": call()}
    except WikiError as exc:
        status = 404 if exc.code.endswith("NOT_FOUND") else 409 if "CONFLICT" in exc.code else 422
        raise HTTPException(status_code=status, detail={"code": exc.code, "message": str(exc)}) from exc


@router.get("/jobs/{job_id}")
def get_job(job_id: str, collection: str = Query(...)):
    return _response(lambda: get_wiki_service().get_job(collection, job_id))


@router.post("/jobs/{job_id}/retry")
def retry_job(job_id: str, collection: str = Query(...)):
    return _response(lambda: get_wiki_service().retry_job(collection, job_id))


@router.get("/pages")
def list_pages(collection: str = Query(...), limit: int = 50, offset: int = 0):
    return _response(lambda: get_wiki_service().list_pages(collection, limit, offset))


@router.get("/structure")
def get_structure(collection: str = Query(...)):
    return _response(lambda: get_wiki_service().get_structure(collection))


@router.post("/folders")
def create_folder(folder: FolderCreate, collection: str = Query(...)):
    return _response(lambda: get_wiki_service().create_folder(collection, folder.path))


@router.get("/pages/{page_id}")
def get_page(page_id: str, collection: str = Query(...)):
    return _response(lambda: get_wiki_service().get_page(collection, page_id))


@router.patch("/pages/{page_id}")
def patch_page(page_id: str, patch: PagePatch, collection: str = Query(...), if_match: str = Header(..., alias="If-Match")):
    try:
        revision = int(if_match.strip('"'))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="If-Match must be the numeric page revision") from exc
    return _response(lambda: get_wiki_service().patch_page(collection, page_id, if_match=revision,
                                                           protected_content=patch.protected_content))


@router.get("/pages/{page_id}/evidence")
def get_page_evidence(page_id: str, collection: str = Query(...)):
    return _response(lambda: get_wiki_service().get_evidence(collection, page_id))


@router.get("/pages/{page_id}/revisions")
def get_page_revisions(page_id: str, collection: str = Query(...)):
    return _response(lambda: get_wiki_service().get_revisions(collection, page_id))


@router.get("/sources/{version_id}/original")
def get_source_original(version_id: str, collection: str = Query(...)):
    try:
        path, name = get_wiki_service().get_current_original(collection, version_id)
    except WikiError as exc:
        raise HTTPException(status_code=404, detail={"code": exc.code, "message": str(exc)}) from exc
    return FileResponse(path, filename=name, content_disposition_type="attachment")


@router.get("/sources/{version_id}/preview")
def get_source_preview(version_id: str, collection: str = Query(...)):
    return _response(lambda: get_wiki_service().preview_source(collection, version_id))
