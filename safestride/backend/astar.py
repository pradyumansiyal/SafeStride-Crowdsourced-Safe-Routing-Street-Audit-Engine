import heapq
import json
import math
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple


_GRAPH_PATH = Path(__file__).with_name("graph_data.json")
with _GRAPH_PATH.open("r", encoding="utf-8") as _graph_file:
    GRAPH_DATA = json.load(_graph_file)

_NODES = {node["id"]: node for node in GRAPH_DATA["nodes"]}
_DANGER_WEIGHTS = {"unlit": 0.45, "isolated": 0.35, "harassment": 0.6}
_SAFE_WEIGHTS = {"well_lit": 0.3, "safe_haven": 0.4}


def haversine_meters(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Return the great-circle distance between two latitude/longitude points."""
    earth_radius_m = 6_371_000
    lat1_rad, lat2_rad = math.radians(lat1), math.radians(lat2)
    delta_lat = math.radians(lat2 - lat1)
    delta_lng = math.radians(lng2 - lng1)
    a = (
        math.sin(delta_lat / 2) ** 2
        + math.cos(lat1_rad) * math.cos(lat2_rad) * math.sin(delta_lng / 2) ** 2
    )
    return 2 * earth_radius_m * math.asin(math.sqrt(min(1.0, a)))


def _report_location(report: Dict[str, Any]) -> Optional[Tuple[float, float]]:
    try:
        latitude = report.get("lat", report.get("latitude"))
        longitude = report.get("lng", report.get("longitude"))
        if latitude is None or longitude is None:
            return None
        return float(latitude), float(longitude)
    except (TypeError, ValueError):
        return None


def _report_tags(report: Dict[str, Any]) -> Iterable[str]:
    tags = report.get("tags", report.get("tag", []))
    if isinstance(tags, str):
        return (tags,)
    if isinstance(tags, (list, tuple, set)):
        return (tag for tag in tags if isinstance(tag, str))
    return ()


def _edge_report_effects(
    edge: Dict[str, Any], reports: Iterable[Dict[str, Any]]
) -> Tuple[float, float]:
    start, end = _NODES[edge["from"]], _NODES[edge["to"]]
    midpoint_lat = (start["lat"] + end["lat"]) / 2
    midpoint_lng = (start["lng"] + end["lng"]) / 2
    danger_effect = 0.0
    safe_effect = 0.0

    for report in reports:
        location = _report_location(report)
        if location is None:
            continue
        if haversine_meters(midpoint_lat, midpoint_lng, *location) > 80:
            continue
        try:
            hours_elapsed = max(0.0, float(report.get("hours_elapsed", 0.0)))
        except (TypeError, ValueError):
            hours_elapsed = 0.0
        decay = math.exp(-0.03 * hours_elapsed)
        for tag in _report_tags(report):
            danger_effect += _DANGER_WEIGHTS.get(tag, 0.0) * decay
            safe_effect += _SAFE_WEIGHTS.get(tag, 0.0) * decay

    return danger_effect, safe_effect


def _edge_cost_multiplier(
    edge: Dict[str, Any],
    hour_of_day: int,
    reports: Iterable[Dict[str, Any]],
) -> float:
    danger_effect, safe_effect = _edge_report_effects(edge, reports)
    lighting = min(1.0, max(0.0, float(edge.get("base_lighting", 0.5))))
    multiplier = (
        1.5
        - 1.1 * lighting
        - (0.15 if edge.get("has_cctv", False) else 0.0)
        + danger_effect
        - safe_effect
    )
    time_multiplier = 2.2 if hour_of_day >= 20 or hour_of_day <= 5 else 1.0
    return time_multiplier * max(0.5, multiplier)


def score_edge(
    edge: Dict[str, Any],
    hour_of_day: int,
    reports: Iterable[Dict[str, Any]],
) -> float:
    """Return the weighted traversal cost of an edge in meters."""
    start, end = _NODES[edge["from"]], _NODES[edge["to"]]
    distance = haversine_meters(start["lat"], start["lng"], end["lat"], end["lng"])
    return distance * _edge_cost_multiplier(edge, hour_of_day, reports)


def _edge_safety_score(
    edge: Dict[str, Any], reports: Iterable[Dict[str, Any]]
) -> float:
    danger_effect, safe_effect = _edge_report_effects(edge, reports)
    lighting = min(1.0, max(0.0, float(edge.get("base_lighting", 0.5))))
    score = 0.2 + 0.8 * lighting
    score += 0.12 if edge.get("has_cctv", False) else 0.0
    score += safe_effect - danger_effect
    return min(100.0, max(0.0, score * 100))


def _adjacency() -> Dict[str, List[Dict[str, Any]]]:
    graph: Dict[str, List[Dict[str, Any]]] = {node_id: [] for node_id in _NODES}
    for edge in GRAPH_DATA["edges"]:
        if not edge.get("walkable", True):
            continue
        graph[edge["from"]].append(edge)
        graph[edge["to"]].append(
            {**edge, "from": edge["to"], "to": edge["from"]}
        )
    return graph


def _find_path(
    start_id: str,
    end_id: str,
    hour_of_day: int,
    reports: List[Dict[str, Any]],
    optimize_risk: bool,
) -> Optional[List[str]]:
    graph = _adjacency()
    distances: Dict[str, float] = {start_id: 0.0}
    previous: Dict[str, str] = {}
    queue: List[Tuple[float, float, str]] = []

    def heuristic(node_id: str) -> float:
        if not optimize_risk:
            scale = 1.0
        else:
            # Every weighted edge costs at least half its physical distance.
            scale = 0.5
        node, destination = _NODES[node_id], _NODES[end_id]
        return scale * haversine_meters(
            node["lat"], node["lng"], destination["lat"], destination["lng"]
        )

    heapq.heappush(queue, (heuristic(start_id), 0.0, start_id))
    while queue:
        _, current_cost, current_id = heapq.heappop(queue)
        if current_cost > distances.get(current_id, math.inf):
            continue
        if current_id == end_id:
            path = [end_id]
            while path[-1] != start_id:
                path.append(previous[path[-1]])
            return list(reversed(path))

        for edge in graph[current_id]:
            next_id = edge["to"]
            start, end = _NODES[current_id], _NODES[next_id]
            distance = haversine_meters(
                start["lat"], start["lng"], end["lat"], end["lng"]
            )
            step_cost = (
                score_edge(edge, hour_of_day, reports) if optimize_risk else distance
            )
            candidate = current_cost + step_cost
            if candidate < distances.get(next_id, math.inf):
                distances[next_id] = candidate
                previous[next_id] = current_id
                heapq.heappush(queue, (candidate + heuristic(next_id), candidate, next_id))
    return None


def _format_route(path: List[str], reports: List[Dict[str, Any]]) -> Dict[str, Any]:
    coordinates = [
        {"lat": _NODES[node_id]["lat"], "lng": _NODES[node_id]["lng"]}
        for node_id in path
    ]
    edge_lookup = {
        frozenset((edge["from"], edge["to"])): edge for edge in GRAPH_DATA["edges"]
    }
    total_distance = 0.0
    weighted_safety = 0.0
    for from_id, to_id in zip(path, path[1:]):
        start, end = _NODES[from_id], _NODES[to_id]
        edge = edge_lookup[frozenset((from_id, to_id))]
        distance = haversine_meters(
            start["lat"], start["lng"], end["lat"], end["lng"]
        )
        total_distance += distance
        weighted_safety += distance * _edge_safety_score(edge, reports)

    return {
        "path": path,
        "coordinates": coordinates,
        "distance_m": round(total_distance, 1),
        "eta_min": round(total_distance / 80, 1),
        "safety_score": round(weighted_safety / total_distance, 1)
        if total_distance
        else 100.0,
    }


def find_routes(
    start_id: str,
    end_id: str,
    hour_of_day: int,
    reports: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Optional[Dict[str, Any]]]:
    """Find distance-optimal and risk-optimal walkable routes."""
    if start_id not in _NODES:
        raise ValueError(f"Unknown start node: {start_id}")
    if end_id not in _NODES:
        raise ValueError(f"Unknown end node: {end_id}")
    if not 0 <= hour_of_day <= 23:
        raise ValueError("hour_of_day must be between 0 and 23")
    report_list = reports or []
    fastest_path = _find_path(start_id, end_id, hour_of_day, report_list, False)
    safest_path = _find_path(start_id, end_id, hour_of_day, report_list, True)
    return {
        "fastest": _format_route(fastest_path, report_list)
        if fastest_path
        else None,
        "safest": _format_route(safest_path, report_list)
        if safest_path
        else None,
    }