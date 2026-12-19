from typing import Any

import numpy as np
from sklearn.cluster import DBSCAN, KMeans


def compute_geographic_clusters(
    locations: list[dict[str, Any]],
    method: str = "kmeans",
    n_clusters: int = 3,
    eps_km: float = 5.0,
) -> list[dict[str, Any]]:
    """
    Compute spatial clusters ONLY from genuine database consumer_locations records.
    Returns empty list when fewer than 3 genuine coordinate points exist.
    """
    if len(locations) < 3:
        return []

    coords = np.array([[float(loc["latitude"]), float(loc["longitude"])] for loc in locations], dtype=float)
    labels: np.ndarray

    if method.lower() == "dbscan":
        # Convert approximate km radius to radians for haversine DBSCAN
        eps_rad = max(0.0005, eps_km / 6371.0088)
        coords_rad = np.radians(coords)
        labels = DBSCAN(eps=eps_rad, min_samples=2, metric="haversine").fit_predict(coords_rad)
    else:
        k = max(1, min(n_clusters, len(locations)))
        labels = KMeans(n_clusters=k, init="k-means++", n_init=10, random_state=42).fit_predict(coords)

    clusters: list[dict[str, Any]] = []
    for lbl in sorted(set(int(x) for x in labels)):
        if lbl == -1:
            continue
        member_indices = [i for i, v in enumerate(labels) if int(v) == lbl]
        members = [locations[i] for i in member_indices]
        lats = [float(m["latitude"]) for m in members]
        lngs = [float(m["longitude"]) for m in members]
        suspicious_cnt = sum(
            1
            for m in members
            if m.get("risk_level") in {"high", "critical"}
            or m.get("predicted_label") == "suspicious_requires_review"
        )
        scores = [float(m["anomaly_score"]) for m in members if m.get("anomaly_score") is not None]
        avg_score = round(sum(scores) / len(scores), 4) if scores else 0.0
        clusters.append(
            {
                "cluster_id": f"{method.upper()}-C{lbl + 1}",
                "method": "DBSCAN" if method.lower() == "dbscan" else "K-Means++",
                "area": members[0].get("region") or members[0].get("district") or "Mapped Area",
                "center_lat": round(sum(lats) / len(lats), 6),
                "center_lng": round(sum(lngs) / len(lngs), 6),
                "cluster_size": len(members),
                "suspicious_count": suspicious_cnt,
                "avg_risk_score": avg_score,
            }
        )
    return clusters
