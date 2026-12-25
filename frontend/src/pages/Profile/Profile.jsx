import { useContext, useEffect, useMemo, useRef, useState } from "react";
import "./Profile.css";
import axios from "axios";
import { StoreContext } from "../../context/StoreContext";
import { formatPrice } from "../../utils/money";
import { useNavigate, useSearchParams } from "react-router-dom";

// Used when a restaurant has no coordinates
const DEFAULT_COORDS = { latitude: 26.9157, longitude: 75.8103 }; // Jaipur

const phaseClass = (phase) => {
  if (phase === "delivered") return "phase-delivered";
  if (phase === "delivering") return "phase-delivering";
  return "phase-at";
};

const loadLeaflet = () =>
  new Promise((resolve, reject) => {
    if (typeof window === "undefined") return reject(new Error("no window"));
    if (window.L) return resolve(window.L);
    const existing = document.querySelector('link[href*="leaflet"]');
    if (!existing) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
      document.head.appendChild(link);
    }
    const script = document.createElement("script");
    script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
    script.async = true;
    script.onload = () => resolve(window.L);
    script.onerror = () => reject(new Error("Leaflet failed to load"));
    document.body.appendChild(script);
  });

const LiveMap = ({ route, phase }) => {
  const mapRef = useRef(null);
  const mapInstance = useRef(null);
  const layerRefs = useRef({ driver: null, markers: [] });

  useEffect(() => {
    let cancelled = false;
    loadLeaflet()
      .then((L) => {
        if (cancelled) return;
        if (!mapInstance.current && mapRef.current) {
          mapInstance.current = L.map(mapRef.current, { zoomControl: false });
          L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
            maxZoom: 19,
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a>',
          }).addTo(mapInstance.current);
        }

        const map = mapInstance.current;
        if (!map) return;

        const { driver, markers } = layerRefs.current;
        if (driver) driver.remove();
        markers.forEach((m) => m.remove());
        layerRefs.current.markers = [];

        const driverPath = route.map((p) => [p.lat ?? p.latitude, p.lng ?? p.longitude]).filter(Boolean);

        if (driverPath.length >= 2) {
          layerRefs.current.driver = L.polyline(driverPath, {
            color: "#2563eb",
            weight: 5,
            opacity: 0.9,
          }).addTo(map);
        }

        const pickPos = (pathArr, frac) => {
          if (!pathArr.length) return null;
          if (pathArr.length === 1) return pathArr[0];
          const idx = Math.min(pathArr.length - 1, Math.max(0, Math.round((pathArr.length - 1) * frac)));
          return pathArr[idx];
        };
        const progress =
          phase === "delivered" ? 1 : phase === "delivering" ? 0.66 : 0;

        const driverPos = pickPos(driverPath, progress);

        const markerDefs = [];
        if (driverPath[0]) {
          markerDefs.push({ pos: driverPath[0], label: "Restaurant", color: "#22c55e", type: "restaurant", icon: "\u{1F37D}" });
        }
        if (driverPath[driverPath.length - 1]) {
          markerDefs.push({ pos: driverPath[driverPath.length - 1], label: "Customer", color: "#0ea5e9", type: "customer", icon: "\u{1F9CD}" });
        }
        if (driverPos) {
          markerDefs.push({ pos: driverPos, label: "Driver", color: "#2563eb", type: "driver", icon: "\u{1F69A}" });
        }

        markerDefs.forEach((m) => {
          const icon = L.divIcon({
            className: `route-marker marker-${m.type || "default"}`,
            html: `<div class="marker-dot" style="background:${m.color}"></div><span class="marker-icon">${m.icon || ""}</span><span class="route-label">${m.label}</span>`,
          });
          const inst = L.marker(m.pos, { icon }).addTo(map);
          layerRefs.current.markers.push(inst);
        });

        if (driverPath.length) {
          map.fitBounds(driverPath, { padding: [24, 24] });
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [route, phase]);

  return <div className="leaflet-map" ref={mapRef} aria-label="Live map" />;
};

const Profile = () => {
  const { token, url, userName, restaurants } = useContext(StoreContext);
  const [searchParams, setSearchParams] = useSearchParams();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(false);
  const [activeOrder, setActiveOrder] = useState(null);
  const [driverLatLng, setDriverLatLng] = useState([]);
  const navigate = useNavigate();

  const fetchOrders = async () => {
    if (!token) return;
    setLoading(true);
    try {
      const res = await axios.post(`${url}/api/order/userorders`, {}, { headers: { token } });
      const arr = Array.isArray(res.data?.data) ? res.data.data : [];
      setOrders(arr);
    } catch {
      setOrders([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (token) fetchOrders();
  }, [token]);

  useEffect(() => {
    if (!orders.length) return;
    const paramId = searchParams.get("orderId");
    let selected = orders.find((o) => (o?._id || "").toString() === paramId);
    if (!selected) {
      selected =
        orders.find((o) => (o?.deliveryPhase || "").includes("deliver")) ||
        orders[0];
    }
    setActiveOrder(selected || null);
    if (selected?._id) {
      setSearchParams({ orderId: selected._id });
    }
  }, [orders, searchParams, setSearchParams]);
  // Demo route: starts at the restaurant and ends a couple of kilometres away.
  const buildRoute = (order) => {
    const coords = restaurants.find((r) => r._id === order?.items?.[0]?.restaurantId)?.coords;
    const restaurant = coords?.lat ? { latitude: coords.lat, longitude: coords.lng } : DEFAULT_COORDS;
    const customer = { latitude: restaurant.latitude - 0.018, longitude: restaurant.longitude + 0.014 };
    const middle = { latitude: restaurant.latitude - 0.004, longitude: restaurant.longitude + 0.011 };
    return [restaurant, middle, customer];
  };

  useEffect(() => {
    if (!activeOrder) return;
    const routeFromOrder = Array.isArray(activeOrder.route) ? activeOrder.route : [];
    if (routeFromOrder.length >= 2 && routeFromOrder[0].lat !== undefined) {
      const normalizedRoute = routeFromOrder.map((p) => ({ latitude: p.lat, longitude: p.lng }));
      setDriverLatLng(normalizedRoute);
      return;
    }

    setDriverLatLng(buildRoute(activeOrder));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeOrder, restaurants]);

  const phase = useMemo(() => {
    const raw = (activeOrder?.deliveryPhase || activeOrder?.phase || "").toLowerCase();
    if (raw.includes("delivered")) return "delivered";
    if (raw.includes("deliver")) return "delivering";
    const status = (activeOrder?.status || "").toLowerCase();
    if (status.includes("delivered")) return "delivered";
    if (status.includes("deliver")) return "delivering";
    return "at_restaurant";
  }, [activeOrder]);

  const steps = [
    { key: "at_restaurant", label: "At restaurant" },
    { key: "delivering", label: "Delivering" },
    { key: "delivered", label: "Delivered" },
  ];
  const activeIndex = steps.findIndex((s) => s.key === phase);

  const shortId = (activeOrder?._id || "").slice(-6);
  const statusText = (() => {
    const s = (activeOrder?.status || "").toLowerCase();
    if (s.includes("awaiting")) return "Awaiting Payment";
    if (s.includes("cancelled")) return "Cancelled";
    if (s.includes("out for delivery")) return "Out For Delivery";
    if (s.includes("delivered")) return "Delivered";
    return "Food Processing";
  })();
  const statusClass = (() => {
    const s = (activeOrder?.status || "").toLowerCase();
    if (s.includes("out for delivery")) return "status-out";
    if (s.includes("delivered")) return "status-delivered";
    return "status-processing";
  })();

  const metrics = useMemo(() => {
    if (/awaiting|cancelled/i.test(activeOrder?.status || "")) return { eta: "--" };
    if (phase === "delivered") return { eta: "Delivered" };
    // A rough guide from the shop, the same one the assistant gives
    return { eta: activeOrder?.typicalTime || "--" };
  }, [phase, activeOrder]);

  if (!token) {
    return (
      <div className="profile-page">
        <div className="profile-card">
          <h2>Profile & Tracking</h2>
          <p>Please sign in to track your orders.</p>
          <button className="btn" onClick={() => navigate("/cart")}>Back to ordering</button>
        </div>
      </div>
    );
  }

  if (!orders.length) {
    return (
      <div className="profile-page">
        <div className="profile-card">
          <h2>Profile & Tracking</h2>
          <p>No orders yet. Place an order to start tracking.</p>
          <button className="btn" onClick={() => navigate("/cart")}>Back to ordering</button>
        </div>
      </div>
    );
  }

  return (
    <div className="profile-page">
      <div className="profile-header">
        <div>
          <p className="eyebrow">Account</p>
          <h2>Profile & Tracking</h2>
          <p className="muted">Pick an order to see its live route.</p>
        </div>
        <div className="header-actions">
          <button className="ghost-btn" onClick={fetchOrders} disabled={loading}>
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      <div className="profile-grid">
        <div className="profile-card">
          <div className="selector-row">
            <label htmlFor="orderSelect">Order</label>
            <select
              id="orderSelect"
              value={activeOrder?._id || ""}
              onChange={(e) => {
                const selected = orders.find((o) => o?._id === e.target.value) || null;
                setActiveOrder(selected);
                if (selected?._id) setSearchParams({ orderId: selected._id });
              }}
            >
              {orders.map((o) => (
                <option key={o._id} value={o._id}>
                  #{(o?._id || "").slice(-6)}
                </option>
              ))}
            </select>
          </div>

          <div className="badge-row">
            <span className={`status-pill ${statusClass}`}>{statusText}</span>
            {shortId && <span className="id-chip">#{shortId}</span>}
          </div>

          <div className="order-meta">
            <div>
              <p className="muted">Total</p>
              <strong>{activeOrder?.amount ? formatPrice(activeOrder.amount) : "--"}</strong>
            </div>
            <div>
              <p className="muted">Driver</p>
              <strong>{activeOrder?.driverId || "Unassigned"}</strong>
            </div>
          </div>
        </div>

        <div className="profile-card tracker-card">
          <div className="tracker-head">
            <div>
              <p className="muted">ETA</p>
              <h3>{metrics.eta}</h3>
            </div>
          </div>
          <div className="timeline">
            {steps.map((s, idx) => (
              <div className="step" key={s.key}>
                <div className={`step-dot ${idx <= activeIndex ? phaseClass(phase) : "step-pending"}`} />
                <p className="step-label">{s.label}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      <LiveMap
        route={driverLatLng}
        phase={phase}
      />
      <div className="legend">
        <span className="legend-item legend-restaurant">
          <span className="dot restaurant" aria-hidden /> Restaurant
        </span>
        <span className="legend-item legend-customer">
          <span className="dot customer" aria-hidden /> Customer
        </span>
        <span className="legend-item legend-driver">
          <span className="dot driver" aria-hidden /> Driver
        </span>
      </div>

      <div className="profile-card info-card">
        <h3>Account info</h3>
        <div className="info-grid">
          <div>
            <p className="muted">Name</p>
            <strong>{userName || "User"}</strong>
          </div>
          <div>
            <p className="muted">Orders</p>
            <strong>{orders.length}</strong>
          </div>
          <div>
            <p className="muted">ID</p>
            <strong>{shortId ? `#${shortId}` : "--"}</strong>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Profile;
