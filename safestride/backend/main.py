import json
from pathlib import Path
from typing import Any, Dict, List

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

if __package__:
    from .astar import find_routes
else:
    from astar import find_routes


BACKEND_DIR = Path(__file__).resolve().parent
GRAPH_FILE = BACKEND_DIR / "graph_data.json"
FRONTEND_DIR = BACKEND_DIR.parent / "frontend"

app = FastAPI(title="SafeStride API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


class RouteRequest(BaseModel):
    start_node: str
    end_node: str
    hour_of_day: int = Field(ge=0, le=23)
    reports: List[Dict[str, Any]] = Field(default_factory=list)


@app.get("/api/graph")
def get_graph() -> Dict[str, Any]:
    with GRAPH_FILE.open("r", encoding="utf-8") as graph_file:
        return json.load(graph_file)


@app.post("/api/route")
def get_route(request: RouteRequest) -> Dict[str, Any]:
    try:
        return find_routes(
            request.start_node,
            request.end_node,
            request.hour_of_day,
            request.reports,
        )
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error


if (FRONTEND_DIR / "index.html").is_file():
    from fastapi.staticfiles import StaticFiles

    app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)