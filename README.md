# SafeStride — Crowdsourced Pedestrian Safe-Routing & Street Audit Engine

SafeStride is a pedestrian navigation and urban safety web application that computes the **safest walking route** alongside the **fastest route**. Instead of optimizing purely for physical distance, SafeStride weights street segments using time-of-day risk multipliers, verified safe havens, and crowdsourced street-level safety audits—paired with a real-time GPS off-route watchdog.

---

## Key Features

* **Dual-Route Comparison (Fastest vs. Safest):** Runs a custom **A\* pathfinding engine** twice over a walkable street graph to compare pure shortest-distance routing against risk-weighted safe routing, displaying distance, ETA, and a normalized safety score (0–100).
* **Crowdsourced Street Micro-Audits:** Users can click any location on the map to pin structured safety tags (`unlit`, `isolated`, `harassment`, `well_lit`, `safe_haven`) with severity ratings (1–5).
* **Exponential Time-Decay Scoring:** Recent reports carry higher routing penalties, while older incidents decay automatically over time so streets are not permanently blacklisted by stale data.
* **Live Route-Deviation Watchdog:** Streams browser coordinates via the Geolocation API during active walks and uses **Haversine geometry** to trigger an alert banner if the user drifts more than **75 meters** off the selected path.
* **Offline-Resilient Persistence:** Syncs community reports with **Firebase Firestore** and seamlessly falls back to `localStorage` when running locally without cloud credentials.
* **Automated Geo-Spoofing E2E Tests:** Includes a **Playwright** test suite that mocks live browser GPS streams to verify route comparison, audit pinning, and off-route deviation alerts.

---

## Routing & Scoring Model

For every walkable street segment $e$ of length $d_e$ (in meters), SafeStride computes traversal cost $W_e$ as:

$$W_e = d_e \times \max\left(0.5,\; 1.0 + M_t \cdot P_{\text{danger}} - B_{\text{safe}}\right)$$

* **Time-of-Day Multiplier ($M_t$):** Scales danger penalties by $2.2\times$ during night hours (`20:00` – `05:00`) and $1.0\times$ during daytime.
* **Time-Decay Weighting:** Each nearby report's severity decays via $\text{decay} = e^{-0.03 \cdot \Delta t}$, where $\Delta t$ is hours elapsed since submission.
* **Admissible Heuristic:** Clamping the edge multiplier at `0.5` guarantees that $h(n) = 0.5 \times \text{Haversine}(n, \text{goal})$ never overestimates true path cost, preserving A\* optimality.

---

## Tech Stack

* **Frontend:** HTML5, CSS3, Vanilla JavaScript (ES6+), Leaflet.js (OpenStreetMap)
* **Backend:** Python 3.10+, FastAPI, Uvicorn (`heapq` A\* implementation)
* **Database:** Firebase Firestore (with automatic `localStorage` fallback)
* **Testing:** Playwright (`@playwright/test` with mocked geolocation contexts)

---

## Project Structure

```text
safestride/
├── backend/
│   ├── main.py              # FastAPI server & REST endpoints (/api/graph, /api/route)
│   ├── astar.py             # Haversine geometry, time-decay risk scoring, A* engine
│   ├── graph_data.json      # Walkable neighborhood node-edge graph
│   └── requirements.txt     # Python dependencies
├── frontend/
│   ├── index.html           # Map UI, route comparison cards, audit modal, walk HUD
│   ├── styles.css           # High-contrast night-mode interface
│   ├── firebase-config.js   # Firestore adapter with localStorage fallback
│   └── app.js               # Leaflet rendering, pin sync, live GPS watchdog
└── tests/
    └── safestride.spec.js   # Playwright E2E tests with mocked GPS streams
```

---

## Getting Started

### 1. Start the FastAPI Routing Backend
```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

### 2. Launch the Frontend
```bash
cd frontend
python -m http.server 5500
```
Open `http://localhost:5500` in your browser. *(Optional: Add your Firebase Web App credentials in `frontend/firebase-config.js` to enable cloud persistence.)*

### 3. Run Playwright E2E Tests
```bash
npx playwright test
```
