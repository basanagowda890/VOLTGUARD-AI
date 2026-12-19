from typing import Any, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from psycopg import errors as pg_errors

from app.core.config import Settings, get_settings
from app.core.security import require_authenticated_profile, require_roles
from app.ml.clustering.geospatial import compute_geographic_clusters
from app.repositories.analytics_repository import AnalyticsRepository
from app.schemas.domain import BatchLocationMappingRequest
from app.schemas.profile import ProfileResponse

router = APIRouter(prefix="/geographic", tags=["Geographic Analysis"])
_repo = AnalyticsRepository()


@router.get("/consumers", summary="List consumers with genuine geographic coordinates")
def list_geographic_consumers(
    risk_level: Optional[str] = Query(default=None),
    region: Optional[str] = Query(default=None),
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    items = _repo.list_geographic_consumers(risk_level=risk_level, region=region, settings=settings)
    return {
        "items": items,
        "total": len(items),
        "has_genuine_coordinates": len(items) > 0,
    }


@router.get("/locations", summary="List mapped consumer locations")
def list_locations(
    region: Optional[str] = Query(default=None),
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    items = _repo.list_geographic_consumers(region=region, settings=settings)
    return {"items": items, "total": len(items)}


@router.post(
    "/locations",
    status_code=status.HTTP_201_CREATED,
    summary="Save verified or operator-selected geographic mappings (Admin & Analyst only)",
)
def save_locations(
    payload: BatchLocationMappingRequest,
    _user: ProfileResponse = Depends(require_roles("admin", "analyst")),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    try:
        saved = _repo.save_consumer_locations(
            [m.model_dump() for m in payload.mappings],
            settings=settings,
        )
        return {"items": saved, "saved_count": len(saved)}
    except pg_errors.ForeignKeyViolation as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="One or more consumer_id values do not exist in public.consumers.",
        ) from exc


@router.delete(
    "/locations/{location_id}",
    summary="Remove a consumer geographic mapping (Admin & Analyst only)",
)
def delete_location(
    location_id: UUID,
    _user: ProfileResponse = Depends(require_roles("admin", "analyst")),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    deleted = _repo.delete_consumer_location(location_id, settings=settings)
    if not deleted:
        raise HTTPException(status_code=404, detail="Location mapping not found.")
    return {"deleted": True, "location_id": str(location_id)}


@router.get("/clusters", summary="Compute K-Means++ or DBSCAN clusters over genuine mapped locations")
def get_geographic_clusters(
    method: Literal["kmeans", "dbscan"] = Query(default="kmeans"),
    n_clusters: int = Query(default=3, ge=1, le=20),
    eps_km: float = Query(default=5.0, ge=0.2, le=200.0),
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    locations = _repo.list_geographic_consumers(settings=settings)
    clusters = compute_geographic_clusters(
        locations,
        method=method,
        n_clusters=n_clusters,
        eps_km=eps_km,
    )
    return {
        "method": method,
        "mapped_points": len(locations),
        "clusters": clusters,
        "note": (
            "Computed strictly from genuine stored coordinates."
            if clusters
            else "At least 3 mapped consumer coordinates are required to form spatial clusters."
        ),
    }


@router.get("/area-risk", summary="Aggregate risk distribution across mapped regions")
def get_area_risk(
    _user: ProfileResponse = Depends(require_authenticated_profile),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    locations = _repo.list_geographic_consumers(settings=settings)
    grouped: dict[str, dict[str, Any]] = {}

    for loc in locations:
        area = str(loc.get("region") or loc.get("district") or loc.get("state") or "Selected Area")
        bucket = grouped.setdefault(
            area,
            {
                "area": area,
                "total_consumers": 0,
                "normal_consumers": 0,
                "suspicious_consumers": 0,
                "high_risk_consumers": 0,
                "scores": [],
            },
        )
        bucket["total_consumers"] += 1
        if loc.get("predicted_label") == "suspicious_requires_review":
            bucket["suspicious_consumers"] += 1
        else:
            bucket["normal_consumers"] += 1
        if loc.get("risk_level") in {"high", "critical"}:
            bucket["high_risk_consumers"] += 1
        if loc.get("anomaly_score") is not None:
            bucket["scores"].append(float(loc["anomaly_score"]))

    areas: list[dict[str, Any]] = []
    for item in grouped.values():
        scores = item.pop("scores")
        item["avg_risk_score"] = round(sum(scores) / len(scores), 4) if scores else 0.0
        areas.append(item)

    areas.sort(key=lambda a: a["high_risk_consumers"], reverse=True)
    return {"items": areas, "total_areas": len(areas)}
