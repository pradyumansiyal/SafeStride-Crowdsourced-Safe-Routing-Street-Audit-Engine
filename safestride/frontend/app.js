import { loadReports, saveReport } from "/firebase-config.js";

const DANGER_TAGS = new Set(["unlit", "isolated", "harassment"]);
const SAFE_TAGS = new Set(["well_lit", "safe_haven"]);
const map = L.map("map", { zoomControl: false }).setView([28.36755, 77.31595], 17);
const nodeLayer = L.layerGroup().addTo(map);
const reportLayer = L.layerGroup().addTo(map);
const routeLayer = L.layerGroup().addTo(map);
const userLayer = L.layerGroup().addTo(map);

L.control.zoom({ position: "bottomright" }).addTo(map);
L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", {
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
  subdomains: "abcd",
  maxZoom: 20,
}).addTo(map);

const startSelect = document.getElementById("start-select");
const endSelect = document.getElementById("end-select");
const hourSlider = document.getElementById("hour-slider");
const hourLabel = document.getElementById("hour-label");
const findRouteButton = document.getElementById("find-route-btn");
const selectSafestButton = document.getElementById("select-safest-btn");
const startWalkButton = document.getElementById("start-walk-btn");
const walkStatus = document.getElementById("walk-status");
const routeMessage = document.getElementById("route-message");
const auditModal = document.getElementById("audit-modal");
const auditTag = document.getElementById("audit-tag");
const auditSeverity = document.getElementById("audit-severity");
const severityLabel = document.getElementById("severity-label");
const auditLocation = document.getElementById("audit-location");
const auditMessage = document.getElementById("audit-message");
const submitAuditButton = document.getElementById("submit-audit-btn");
const deviationAlert = document.getElementById("deviation-alert");
const deviationCoordinates = document.getElementById("deviation-coordinates");
const fastestCard = document.getElementById("fastest-card");
const safestCard = document.getElementById("safest-card");

let graph;
let reports = [];
let pendingAuditLocation;
let routeOptions;
let activeRouteKind = "fastest";
let activeRouteCoordinates = [];
let watchId;
let userMarker;

function formatHour(hour) {
  const time = new Date();
  time.setHours(Number(hour), 0, 0, 0);
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(time);
}

function setMessage(element, message, isError = false) {
  element.textContent = message;
  element.classList.toggle("message-error", isError);
}

function addNodeOptions(nodes) {
  const options = nodes.map((node) => {
    const option = document.createElement("option");
    option.value = node.id;
    option.textContent = node.name || node.id;
    return option;
  });
  for (const select of [startSelect, endSelect]) {
    select.replaceChildren(...options.map((option) => option.cloneNode(true)));
    select.disabled = false;
  }
  if (nodes.length > 1) endSelect.selectedIndex = nodes.length - 1;
}

function addNodeMarkers(nodes) {
  for (const node of nodes) {
    const marker = L.circleMarker([node.lat, node.lng], {
      radius: 4,
      color: "#b7c5ce",
      weight: 1,
      opacity: 0.58,
      fillColor: "#647583",
      fillOpacity: 0.8,
    });
    marker.bindTooltip(node.name || node.id, { direction: "top", offset: [0, -5] });
    nodeLayer.addLayer(marker);
  }
}

function renderReports() {
  reportLayer.clearLayers();
  for (const report of reports) {
    const latitude = Number(report.lat ?? report.latitude);
    const longitude = Number(report.lng ?? report.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;

    const tags = Array.isArray(report.tags) ? report.tags : [report.tag].filter(Boolean);
    const isSafe = tags.some((tag) => SAFE_TAGS.has(tag));
    const color = isSafe ? "#37dc91" : DANGER_TAGS.has(tags[0]) || tags.some((tag) => DANGER_TAGS.has(tag))
      ? "#ff5d63"
      : "#ff5d63";
    const marker = L.circleMarker([latitude, longitude], {
      radius: 7,
      color,
      weight: 2,
      fillColor: color,
      fillOpacity: 0.82,
    });
    const label = tags.map((tag) => String(tag).replaceAll("_", " ")).join(", ") || "Safety report";
    marker.bindTooltip(label, { direction: "top", offset: [0, -6] });
    reportLayer.addLayer(marker);
  }
}

function formatDistance(distance) {
  return distance >= 1000 ? `${(distance / 1000).toFixed(2)} km` : `${Math.round(distance)} m`;
}

function populateRouteCard(card, route) {
  const distance = card.querySelector('[data-metric="distance"]');
  const eta = card.querySelector('[data-metric="eta"]');
  const safety = card.querySelector('[data-metric="safety"]');
  distance.textContent = route ? formatDistance(route.distance_m) : "Unavailable";
  eta.textContent = route ? `${route.eta_min} min` : "Unavailable";
  safety.textContent = route ? `${Math.round(route.safety_score)} / 100` : "Unavailable";
}

function displayRoute(route, color, options = {}) {
  if (!route?.coordinates?.length) return null;
  const points = route.coordinates.map((point) => [Number(point.lat), Number(point.lng)]);
  if (points.some((point) => !point.every(Number.isFinite))) return null;
  return L.polyline(points, {
    color,
    weight: options.weight || 5,
    opacity: options.opacity || 0.9,
    dashArray: options.dashArray,
    lineCap: "round",
    lineJoin: "round",
  }).addTo(routeLayer);
}

function setActiveRoute(kind, shouldFit = false) {
  const route = routeOptions?.[kind];
  if (!route?.coordinates?.length) return false;
  activeRouteKind = kind;
  activeRouteCoordinates = route.coordinates.map(({ lat, lng }) => [Number(lat), Number(lng)]);
  fastestCard.classList.toggle("active-route", kind === "fastest");
  safestCard.classList.toggle("active-route", kind === "safest");
  walkStatus.textContent = `${kind === "safest" ? "Safest" : "Fastest"} route selected. Start your live walk when ready.`;
  if (shouldFit) {
    const bounds = L.latLngBounds(activeRouteCoordinates);
    if (bounds.isValid()) map.fitBounds(bounds.pad(0.18), { maxZoom: 18 });
  }
  return true;
}

async function findRoutes() {
  if (!graph || !startSelect.value || !endSelect.value) return;
  findRouteButton.disabled = true;
  setMessage(routeMessage, "Comparing routes…");
  try {
    const response = await fetch("/api/route", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        start_node: startSelect.value,
        end_node: endSelect.value,
        hour_of_day: Number(hourSlider.value),
        reports,
      }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.detail || `Route request failed (${response.status}).`);

    routeOptions = result;
    routeLayer.clearLayers();
    const fastest = displayRoute(result.fastest, "#ffad5c", { dashArray: "9 9", weight: 5 });
    const safest = displayRoute(result.safest, "#39d98a", { weight: 6 });
    populateRouteCard(fastestCard, result.fastest);
    populateRouteCard(safestCard, result.safest);

    const defaultKind = routeOptions[activeRouteKind] ? activeRouteKind
      : routeOptions.safest ? "safest" : "fastest";
    if (routeOptions[defaultKind]) {
      setActiveRoute(defaultKind, true);
      selectSafestButton.disabled = !routeOptions.safest;
      startWalkButton.disabled = false;
      setMessage(routeMessage, "");
    } else {
      activeRouteCoordinates = [];
      startWalkButton.disabled = true;
      selectSafestButton.disabled = true;
      setMessage(routeMessage, "No walkable route was found for these places.", true);
      walkStatus.textContent = "Choose different places and compare routes again.";
    }

    if (!fastest && result.fastest) throw new Error("The fastest route response contains invalid coordinates.");
    if (!safest && result.safest) throw new Error("The safest route response contains invalid coordinates.");
  } catch (error) {
    setMessage(routeMessage, error.message || "Unable to compare routes. Try again.", true);
  } finally {
    findRouteButton.disabled = !graph;
  }
}

function openAuditModal(location) {
  pendingAuditLocation = location;
  auditLocation.textContent = `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}`;
  setMessage(auditMessage, "");
  auditModal.hidden = false;
  document.getElementById("close-audit-btn").focus();
}

function closeAuditModal() {
  auditModal.hidden = true;
  pendingAuditLocation = undefined;
}

async function submitAudit() {
  if (!pendingAuditLocation) return;
  submitAuditButton.disabled = true;
  setMessage(auditMessage, "Saving your pin…");
  try {
    const saved = await saveReport({
      lat: pendingAuditLocation.lat,
      lng: pendingAuditLocation.lng,
      tag: auditTag.value,
      severity: Number(auditSeverity.value),
      hour_of_day: Number(hourSlider.value),
      created_at: new Date().toISOString(),
    });
    reports.push(saved);
    renderReports();
    closeAuditModal();
    await findRoutes();
  } catch (error) {
    setMessage(auditMessage, error.message || "Unable to save this report. Please try again.", true);
  } finally {
    submitAuditButton.disabled = false;
  }
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const radians = (degrees) => degrees * Math.PI / 180;
  const deltaLat = radians(lat2 - lat1);
  const deltaLng = radians(lng2 - lng1);
  const firstLat = radians(lat1);
  const secondLat = radians(lat2);
  const a = Math.sin(deltaLat / 2) ** 2
    + Math.cos(firstLat) * Math.cos(secondLat) * Math.sin(deltaLng / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function distanceToSegmentMeters(point, start, end) {
  const latitudeScale = Math.cos(point[0] * Math.PI / 180);
  const project = ([lat, lng]) => [
    (lng - point[1]) * Math.PI / 180 * latitudeScale,
    (lat - point[0]) * Math.PI / 180,
  ];
  const [startX, startY] = project(start);
  const [endX, endY] = project(end);
  const segmentX = endX - startX;
  const segmentY = endY - startY;
  const lengthSquared = segmentX ** 2 + segmentY ** 2;
  const fraction = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1,
    -(startX * segmentX + startY * segmentY) / lengthSquared));
  const closest = [
    point[0] + (startY + fraction * segmentY) * 180 / Math.PI,
    point[1] + (startX + fraction * segmentX) * 180 / Math.PI / latitudeScale,
  ];
  return haversineMeters(point[0], point[1], closest[0], closest[1]);
}

function distanceToActiveRoute(point) {
  if (activeRouteCoordinates.length === 1) {
    return haversineMeters(point[0], point[1], ...activeRouteCoordinates[0]);
  }
  let minimum = Infinity;
  for (let index = 0; index < activeRouteCoordinates.length - 1; index += 1) {
    minimum = Math.min(minimum, distanceToSegmentMeters(
      point,
      activeRouteCoordinates[index],
      activeRouteCoordinates[index + 1],
    ));
  }
  return minimum;
}

function handleLocation(position) {
  const { latitude, longitude, accuracy } = position.coords;
  const point = [latitude, longitude];
  const markerStyle = { radius: 7, color: "#fff", weight: 3, fillColor: "#52a8ff", fillOpacity: 1 };
  if (!userMarker) {
    userMarker = L.circleMarker(point, markerStyle).addTo(userLayer);
  } else {
    userMarker.setLatLng(point);
  }

  const routeDistance = distanceToActiveRoute(point);
  if (routeDistance > 75) {
    deviationCoordinates.textContent = `Your location: ${latitude.toFixed(5)}, ${longitude.toFixed(5)} · ${Math.round(routeDistance)} m from route`;
    deviationAlert.hidden = false;
    walkStatus.textContent = "Off route. Follow the map back to your selected route.";
  } else {
    deviationAlert.hidden = true;
    walkStatus.textContent = `On your ${activeRouteKind} route · GPS accuracy ±${Math.round(accuracy)} m`;
  }
}

function startLiveWalk() {
  if (watchId !== undefined) return;
  if (!navigator.geolocation) {
    walkStatus.textContent = "Live location is not available in this browser.";
    return;
  }
  if (activeRouteCoordinates.length < 1) {
    walkStatus.textContent = "Compare routes before starting a live walk.";
    return;
  }
  walkStatus.textContent = "Waiting for your location…";
  watchId = navigator.geolocation.watchPosition(
    handleLocation,
    (error) => {
      watchId = undefined;
      walkStatus.textContent = `Unable to access your location: ${error.message}`;
    },
    { enableHighAccuracy: true, maximumAge: 5_000, timeout: 15_000 },
  );
}

hourSlider.addEventListener("input", () => {
  hourLabel.textContent = formatHour(hourSlider.value);
});
auditSeverity.addEventListener("input", () => {
  severityLabel.textContent = `${auditSeverity.value} / 5`;
});
findRouteButton.addEventListener("click", findRoutes);
selectSafestButton.addEventListener("click", () => setActiveRoute("safest", true));
startWalkButton.addEventListener("click", startLiveWalk);
submitAuditButton.addEventListener("click", submitAudit);
document.getElementById("close-audit-btn").addEventListener("click", closeAuditModal);
document.getElementById("cancel-audit-btn").addEventListener("click", closeAuditModal);
auditModal.addEventListener("click", (event) => {
  if (event.target === auditModal) closeAuditModal();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !auditModal.hidden) closeAuditModal();
});
map.on("click", (event) => openAuditModal({ lat: event.latlng.lat, lng: event.latlng.lng }));

async function initialize() {
  hourLabel.textContent = formatHour(hourSlider.value);
  try {
    const [graphResponse, storedReports] = await Promise.all([
      fetch("/api/graph"),
      loadReports(),
    ]);
    if (!graphResponse.ok) throw new Error(`Graph request failed (${graphResponse.status}).`);
    graph = await graphResponse.json();
    if (!Array.isArray(graph.nodes) || graph.nodes.length === 0) {
      throw new Error("The street graph does not contain any places.");
    }

    reports = storedReports;
    addNodeOptions(graph.nodes);
    addNodeMarkers(graph.nodes);
    renderReports();
    findRouteButton.disabled = false;
    if (graph.nodes.length > 1) await findRoutes();
  } catch (error) {
    setMessage(routeMessage, error.message || "Unable to load the street map.", true);
    startSelect.disabled = true;
    endSelect.disabled = true;
    findRouteButton.disabled = true;
  }
}

initialize();
