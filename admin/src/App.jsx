import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import Navbar from "./components/Navbar/Navbar";
import Sidebar from "./components/Sidebar/Sidebar";
import Add from "./pages/Add/Add";
import List from "./pages/List/List";
import Orders from "./pages/Orders/Orders";
import Refunds from "./pages/Refunds/Refunds";
import Dashboard from "./pages/Dashboard/Dashboard";
import Login from "./pages/Login/Login";
import { ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import useAuth, { buildAuthHeaders } from "./auth/useAuth.jsx";
import useUI from "./ui/useUI.jsx";

const App = () => {
  const url = import.meta.env.VITE_API_URL || "http://localhost:5000";
  const { token, role, logout } = useAuth();
  const { t } = useUI();
  const { pathname } = useLocation();
  const [pendingRefunds, setPendingRefunds] = useState(0);

  // Keeps the number beside "Refunds" current, so an owner notices a new request.
  const refreshPending = useCallback(async () => {
    if (!token) return;
    try {
      const res = await axios.get(`${url}/api/refund/pending-count`, { headers: buildAuthHeaders(token) });
      setPendingRefunds(res.data.count);
    } catch {
      setPendingRefunds(0);
    }
  }, [url, token]);

  useEffect(() => {
    refreshPending();
    const timer = setInterval(refreshPending, 60000);
    return () => clearInterval(timer);
  }, [refreshPending, pathname]);

  if (!token) {
    return (
      <>
        <ToastContainer />
        <Login url={url} />
      </>
    );
  }

  const allowedRoles = ["admin", "restaurantOwner"];
  if (!allowedRoles.includes(role)) {
    return (
      <>
        <ToastContainer />
        <div className="unauthorized">
          <div className="unauth-card">
            <p className="unauth-title">{t("noPermission")}</p>
            <p className="unauth-sub">Please sign in with an admin or restaurant owner account.</p>
            <button onClick={logout}>{t("loginAgain")}</button>
          </div>
        </div>
      </>
    );
  }

  return (
    <div className="admin-app">
      <ToastContainer />
      <Navbar />
      <div className="app-content">
        <Sidebar role={role} pendingRefunds={pendingRefunds} />
        <div className="app-main">
          <Routes>
            <Route path="/add" element={<Add url={url} />} />
            <Route path="/list" element={<List url={url} />} />
            <Route path="/orders" element={<Orders url={url} />} />
            <Route path="/refunds" element={<Refunds url={url} onChange={refreshPending} />} />
            <Route path="/dashboard" element={<Dashboard url={url} />} />
            <Route path="*" element={<Navigate to="/list" replace />} />
          </Routes>
        </div>
      </div>
    </div>
  );
};

export default App;
