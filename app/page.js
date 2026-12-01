"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  History,
  Lock,
  LogOut,
  Package,
  RefreshCw,
  Search,
  Trash2,
  Truck,
  Upload,
  X,
} from "lucide-react";

const STATUS_BADGES = {
  DELIVERED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  OUT_FOR_DELIVERY: "bg-sky-50 text-sky-700 border-sky-200",
  IN_TRANSIT: "bg-blue-50 text-blue-700 border-blue-200",
  PICKUP_SCHEDULED: "bg-indigo-50 text-indigo-700 border-indigo-200",
  UNDELIVERED: "bg-amber-50 text-amber-800 border-amber-200",
  RTO: "bg-rose-50 text-rose-700 border-rose-200",
  CANCELLED: "bg-slate-100 text-slate-600 border-slate-200",
  NOT_FOUND: "bg-red-50 text-red-700 border-red-200",
  PENDING: "bg-slate-100 text-slate-700 border-slate-200",
};

function formatDate(val) {
  if (!val) return "—";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatINR(val) {
  const num = Number(val) || 0;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(num);
}

function getCourierTrackUrl(shipment) {
  const courier = (shipment.courier || "").toLowerCase();
  if (courier.includes("delhivery") && !courier.includes("bigship")) {
    return `https://www.delhivery.com/track-v2/package/${encodeURIComponent(shipment.trackingId)}`;
  }
  if (shipment.awb && /^\d{13,15}$/.test(String(shipment.awb))) {
    return `https://www.delhivery.com/track-v2/package/${encodeURIComponent(shipment.awb)}`;
  }
  return `https://app.bigship.direct/shipment-tracking`;
}

export default function HomePage() {
  const [authChecked, setAuthChecked] = useState(false);
  const [user, setUser] = useState(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);

  const [shipments, setShipments] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [toast, setToast] = useState(null);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [courierFilter, setCourierFilter] = useState("ALL");
  const [selectedShipment, setSelectedShipment] = useState(null);
  const [logsModalOpen, setLogsModalOpen] = useState(false);
  const [logs, setLogs] = useState([]);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef(null);

  const showToast = useCallback((message, type = "info") => {
    setToast({ message, type });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 5000);
  }, []);

  const loadShipments = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/shipments", { cache: "no-store" });
      if (res.status === 401) {
        setUser(null);
        return;
      }
      const data = await res.json();
      if (data.ok) {
        setShipments(data.shipments || []);
        setSummary(data.summary || null);
      }
    } catch (err) {
      showToast(err.message || "Failed to load shipments", "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/auth/me", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (data.authenticated) {
            setUser(data.user);
            await loadShipments();
          }
        }
      } finally {
        setAuthChecked(true);
      }
    })();
  }, [loadShipments]);

  async function handleLogin(e) {
    e.preventDefault();
    setLoggingIn(true);
    setLoginError("");
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setLoginError(data.error || "Invalid credentials");
        return;
      }
      setUser(data.user);
      setPassword("");
      await loadShipments();
    } catch {
      setLoginError("Network error while logging in.");
    } finally {
      setLoggingIn(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    setUser(null);
    setShipments([]);
    setSummary(null);
  }

  async function handleExcelFile(file) {
    if (!file) return;
    setUploading(true);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const sheetName =
        wb.SheetNames.find((n) => n.trim().toUpperCase() === "DATA") || wb.SheetNames[0];
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: "" });
      if (!rows.length) {
        showToast("No rows found in the selected Excel/CSV file.", "error");
        return;
      }
      const res = await fetch("/api/shipments/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileName: file.name, rows, autoTrack: true }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        showToast(data.error || "Upload failed", "error");
        return;
      }
      const changesCount = data.trackSummary?.updated || 0;
      showToast(
        `Saved ${data.totalRows} shipments (${data.inserted} new, ${data.updated} updated). Synced & updated ${changesCount} status(es).`,
        "success"
      );
      await loadShipments();
    } catch (err) {
      showToast(err.message || "Could not parse Excel file", "error");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleSync(forceAll = false, trackingIds = null) {
    setSyncing(true);
    try {
      const res = await fetch("/api/track", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ forceAll, trackingIds }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        showToast(data.error || "Tracking sync failed", "error");
        return;
      }
      const s = data.summary || {};
      showToast(
        `Checked ${s.checked || 0} shipment(s) — ${s.updated || 0} status change(s) saved to MongoDB.`,
        "success"
      );
      await loadShipments();
    } catch (err) {
      showToast(err.message || "Sync failed", "error");
    } finally {
      setSyncing(false);
    }
  }

  async function handleDelete(trackingId) {
    if (!confirm(`Remove tracking ID ${trackingId} from MongoDB?`)) return;
    const res = await fetch(`/api/shipments?trackingId=${encodeURIComponent(trackingId)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      showToast(`Removed ${trackingId}`, "info");
      if (selectedShipment?.trackingId === trackingId) setSelectedShipment(null);
      await loadShipments();
    }
  }

  async function openLogsModal() {
    setLogsModalOpen(true);
    const res = await fetch("/api/logs", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setLogs(data.logs || []);
    }
  }

  function exportCsv() {
    const headers = ["S.NO", "NAME", "STATE", "AMOUNT", "TRACKING ID", "COURIER", "AWB", "LR", "STATUS", "REMARKS", "DELIVERY DATE", "LAST CHECKED"];
    const lines = [headers.join(",")];
    for (const s of filteredShipments) {
      const row = [
        s.sno,
        `"${String(s.name || "").replace(/"/g, '""')}"`,
        `"${String(s.state || "").replace(/"/g, '""')}"`,
        s.amount || 0,
        `"${s.trackingId}"`,
        `"${s.courier || ""}"`,
        `"${s.awb || ""}"`,
        `"${s.lrNumber || ""}"`,
        `"${s.status || ""}"`,
        `"${String(s.remarks || "").replace(/"/g, '""')}"`,
        `"${s.deliveryDate || ""}"`,
        `"${s.lastCheckedAt || ""}"`,
      ];
      lines.push(row.join(","));
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cargo-tracking-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const filteredShipments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return shipments.filter((s) => {
      if (statusFilter !== "ALL") {
        if (statusFilter === "IN_TRANSIT_GROUP") {
          if (!["IN_TRANSIT", "OUT_FOR_DELIVERY", "PICKUP_SCHEDULED"].includes(s.statusCategory)) {
            return false;
          }
        } else if (statusFilter === "ATTENTION_GROUP") {
          if (!["UNDELIVERED", "RTO", "CANCELLED", "NOT_FOUND"].includes(s.statusCategory)) {
            return false;
          }
        } else if (s.statusCategory !== statusFilter) {
          return false;
        }
      }
      if (courierFilter !== "ALL") {
        if (!(s.courier || "").toLowerCase().includes(courierFilter.toLowerCase())) {
          return false;
        }
      }
      if (!q) return true;
      return (
        String(s.name || "").toLowerCase().includes(q) ||
        String(s.trackingId || "").toLowerCase().includes(q) ||
        String(s.awb || "").toLowerCase().includes(q) ||
        String(s.lrNumber || "").toLowerCase().includes(q) ||
        String(s.state || "").toLowerCase().includes(q) ||
        String(s.status || "").toLowerCase().includes(q)
      );
    });
  }, [shipments, search, statusFilter, courierFilter]);

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="flex items-center gap-2 text-slate-600 text-sm font-medium">
          <RefreshCw className="w-4 h-4 animate-spin" />
          Checking session...
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 p-4">
        <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 p-8">
          <div className="flex items-center gap-3 mb-6">
            <div className="w-11 h-11 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-md">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900">Cargo Tracker Agent</h1>
              <p className="text-xs text-slate-500">Protected MongoDB + Courier Tracking Portal</p>
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                User ID
              </label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter user ID"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full px-3.5 py-2.5 pr-10 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {loginError && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700 font-medium">
                {loginError}
              </div>
            )}

            <button
              type="submit"
              disabled={loggingIn}
              className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-semibold shadow-sm transition cursor-pointer"
            >
              {loggingIn ? "Signing in..." : "Sign In"}
            </button>
          </form>

          <div className="mt-6 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <span>Delhivery + Bigship Live Agent</span>
            <a
              href="/tracker.html"
              className="text-indigo-600 hover:underline font-medium inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              Portable HTML
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm">
              <Truck className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold text-slate-900">Cargo Tracker Agent</h1>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  MongoDB Connected
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Last Agent Sync:{" "}
                <span className="font-medium text-slate-700">
                  {summary?.lastAgentRun?.ranAt ? formatDate(summary.lastAgentRun.ranAt) : "Not synced yet"}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/tracker.html"
              download="tracker.html"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition"
            >
              <Download className="w-3.5 h-3.5 text-indigo-600" />
              Download 1-File HTML
            </a>
            <button
              onClick={openLogsModal}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer"
            >
              <Activity className="w-3.5 h-3.5 text-indigo-600" />
              Agent Logs
            </button>
            <button
              onClick={() => handleSync(false)}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-xs font-semibold text-white shadow-sm transition cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
              {syncing ? "Tracking..." : "Track Active Now"}
            </button>
            <button
              onClick={() => handleSync(true)}
              disabled={syncing}
              title="Re-check all shipments including Delivered"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-60 text-xs font-semibold text-indigo-700 transition cursor-pointer"
            >
              Force Check All
            </button>
            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-rose-50 hover:text-rose-700 text-xs font-semibold text-slate-600 transition cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Logout
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Toast */}
        {toast && (
          <div
            className={`rounded-xl px-4 py-3 text-sm font-medium border flex items-center justify-between shadow-sm ${
              toast.type === "error"
                ? "bg-red-50 border-red-200 text-red-800"
                : toast.type === "success"
                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                : "bg-indigo-50 border-indigo-200 text-indigo-800"
            }`}
          >
            <span>{toast.message}</span>
            <button onClick={() => setToast(null)} className="ml-4 opacity-60 hover:opacity-100">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
              <span>TOTAL SHIPMENTS</span>
              <Package className="w-4 h-4 text-indigo-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900">{summary?.total ?? 0}</div>
            <div className="mt-1 text-xs text-slate-500">
              Total Value: <span className="font-semibold text-slate-700">{formatINR(summary?.totalAmount)}</span>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
              <span>DELIVERED</span>
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-emerald-700">{summary?.delivered ?? 0}</div>
            <div className="mt-1 text-xs text-slate-500">Completed deliveries</div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
              <span>IN TRANSIT / ACTIVE</span>
              <Truck className="w-4 h-4 text-blue-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-blue-700">{summary?.inTransit ?? 0}</div>
            <div className="mt-1 text-xs text-slate-500">Auto-tracked by agent</div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
              <span>PENDING / ATTENTION</span>
              <AlertTriangle className="w-4 h-4 text-amber-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-amber-700">
              {(summary?.attention ?? 0) + (summary?.pending ?? 0)}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {summary?.attention ?? 0} NDR/RTO · {summary?.pending ?? 0} Pending
            </div>
          </div>
        </div>

        {/* Excel Upload Zone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const f = e.dataTransfer?.files?.[0];
            if (f) handleExcelFile(f);
          }}
          className={`rounded-2xl border-2 border-dashed p-5 transition flex flex-col sm:flex-row items-center justify-between gap-4 ${
            dragActive
              ? "border-indigo-500 bg-indigo-50/70"
              : "border-slate-300 bg-white hover:border-indigo-400"
          }`}
        >
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Upload Excel / CSV (`DATA FILE.xlsx`)
              </h2>
              <p className="text-xs text-slate-500">
                Data saves permanently in MongoDB &amp; immediately syncs Delhivery + Bigship statuses.
                {summary?.lastUpload && (
                  <span className="ml-1 text-slate-600 font-medium">
                    (Last file: {summary.lastUpload.fileName})
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => handleExcelFile(e.target.files?.[0])}
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold shadow-sm transition cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              {uploading ? "Uploading & Tracking..." : "Choose Excel File"}
            </button>
          </div>
        </div>

        {/* Filters & Table */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
              <div className="relative flex-1 max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search party name, tracking ID, state, status..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 bg-white"
              >
                <option value="ALL">All Statuses</option>
                <option value="DELIVERED">Delivered</option>
                <option value="IN_TRANSIT_GROUP">In Transit / OFD / Pickup</option>
                <option value="ATTENTION_GROUP">Undelivered / RTO / Not Found</option>
                <option value="PENDING">Pending Sync</option>
              </select>

              <select
                value={courierFilter}
                onChange={(e) => setCourierFilter(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 bg-white"
              >
                <option value="ALL">All Couriers</option>
                <option value="Delhivery">Delhivery</option>
                <option value="Bigship">Bigship</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 font-medium">
                Showing {filteredShipments.length} of {shipments.length}
              </span>
              <button
                onClick={exportCsv}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">#</th>
                  <th className="py-3 px-4">Party / Invoice</th>
                  <th className="py-3 px-4">State</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4">Tracking ID</th>
                  <th className="py-3 px-4">Courier</th>
                  <th className="py-3 px-4">Live Status</th>
                  <th className="py-3 px-4">Remarks / Location</th>
                  <th className="py-3 px-4">Updated</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {loading && !shipments.length ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-500">
                      Loading shipments from MongoDB...
                    </td>
                  </tr>
                ) : !filteredShipments.length ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-500">
                      No shipments found. Upload your Excel file above to get started.
                    </td>
                  </tr>
                ) : (
                  filteredShipments.map((s) => {
                    const badgeCls = STATUS_BADGES[s.statusCategory] || STATUS_BADGES.PENDING;
                    return (
                      <tr
                        key={s.trackingId}
                        onClick={() => setSelectedShipment(s)}
                        className="hover:bg-indigo-50/40 transition cursor-pointer"
                      >
                        <td className="py-3 px-4 font-semibold text-slate-500">{s.sno}</td>
                        <td className="py-3 px-4 font-semibold text-slate-900 max-w-[230px]">
                          <div className="truncate" title={s.name}>
                            {s.name}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap">{s.state || "—"}</td>
                        <td className="py-3 px-4 text-right font-semibold text-slate-800 whitespace-nowrap">
                          {formatINR(s.amount)}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-700 whitespace-nowrap">
                          <div>{s.trackingId}</div>
                          {s.awb && s.awb !== s.trackingId && (
                            <div className="text-[10px] text-slate-400">AWB: {s.awb}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-slate-700 whitespace-nowrap">{s.courier || "—"}</td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold border ${badgeCls}`}>
                            {s.status || "Pending"}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-600 max-w-[220px]">
                          <div className="truncate" title={s.remarks || ""}>
                            {s.remarks || "—"}
                          </div>
                          {s.location && (
                            <div className="text-[10px] text-slate-400 truncate">{s.location}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-slate-500 whitespace-nowrap">
                          <div>{formatDate(s.eventTime || s.deliveryDate || s.lastCheckedAt)}</div>
                        </td>
                        <td
                          className="py-3 px-4 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1">
                            <button
                              title="Refresh this shipment"
                              onClick={() => handleSync(true, [s.trackingId])}
                              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-indigo-600 cursor-pointer"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                            </button>
                            <a
                              href={getCourierTrackUrl(s)}
                              target="_blank"
                              rel="noreferrer"
                              title="Open on courier portal"
                              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-indigo-600"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                            <button
                              title="Delete shipment"
                              onClick={() => handleDelete(s.trackingId)}
                              className="p-1.5 rounded-lg hover:bg-rose-50 text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </main>

      {/* Shipment Detail & Timeline Modal */}
      {selectedShipment && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSelectedShipment(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-xl w-full max-h-[85vh] overflow-y-auto shadow-2xl border border-slate-200 p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-100">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-600">
                  Shipment #{selectedShipment.sno}
                </span>
                <h3 className="text-lg font-bold text-slate-900 mt-0.5">{selectedShipment.name}</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Tracking ID: <span className="font-mono font-semibold text-slate-700">{selectedShipment.trackingId}</span>
                  {selectedShipment.awb && selectedShipment.awb !== selectedShipment.trackingId && (
                    <span className="ml-2">· AWB: {selectedShipment.awb}</span>
                  )}
                </p>
              </div>
              <button
                onClick={() => setSelectedShipment(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 py-4 text-xs">
              <div className="bg-slate-50 rounded-xl p-3">
                <div className="text-slate-500">Current Status</div>
                <div className="font-bold text-slate-900 mt-1">{selectedShipment.status}</div>
              </div>
              <div className="bg-slate-50 rounded-xl p-3">
                <div className="text-slate-500">Courier</div>
                <div className="font-bold text-slate-900 mt-1">{selectedShipment.courier || "—"}</div>
              </div>
              <div className="bg-slate-50 rounded-xl p-3">
                <div className="text-slate-500">State / Destination</div>
                <div className="font-bold text-slate-900 mt-1">
                  {selectedShipment.location || selectedShipment.state || "—"}
                </div>
              </div>
              <div className="bg-slate-50 rounded-xl p-3">
                <div className="text-slate-500">Invoice Amount</div>
                <div className="font-bold text-slate-900 mt-1">{formatINR(selectedShipment.amount)}</div>
              </div>
            </div>

            <div className="mt-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5 mb-3">
                <History className="w-3.5 h-3.5 text-indigo-600" />
                Status Change History
              </h4>
              <div className="space-y-3">
                {(selectedShipment.history || [])
                  .slice()
                  .reverse()
                  .map((h, i) => (
                    <div key={i} className="flex gap-3 text-xs border-l-2 border-indigo-200 pl-3 py-0.5">
                      <div className="flex-1">
                        <div className="font-semibold text-slate-900">{h.status}</div>
                        {h.remarks && <div className="text-slate-600 mt-0.5">{h.remarks}</div>}
                        <div className="text-[11px] text-slate-400 mt-1 flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {formatDate(h.eventTime || h.recordedAt)}
                          {h.location ? ` · ${h.location}` : ""}
                        </div>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Agent Logs Modal */}
      {logsModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLogsModalOpen(false)}
        >
          <div
            className="bg-white rounded-2xl max-w-2xl w-full max-h-[85vh] overflow-y-auto shadow-2xl border border-slate-200 p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Activity className="w-4 h-4 text-indigo-600" />
                Automated Agent Sync Logs
              </h3>
              <button
                onClick={() => setLogsModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              {!logs.length ? (
                <p className="text-xs text-slate-500 py-8 text-center">No agent runs recorded yet.</p>
              ) : (
                logs.map((log, i) => (
                  <div key={i} className="rounded-xl border border-slate-200 p-3.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-800 uppercase">{log.source}</span>
                      <span className="text-slate-500">{formatDate(log.ranAt)}</span>
                    </div>
                    <div className="mt-1 text-slate-600">
                      Checked <strong>{log.checked}</strong> · Updated <strong>{log.updated}</strong>
                      {log.note ? ` · ${log.note}` : ""}
                    </div>
                    {log.changes?.length > 0 && (
                      <ul className="mt-2 space-y-1 text-[11px] bg-slate-50 rounded-lg p-2">
                        {log.changes.map((c, idx) => (
                          <li key={idx} className="text-slate-700">
                            <span className="font-mono font-semibold">{c.trackingId}</span> ({c.name}):{" "}
                            <span className="text-slate-500">{c.fromStatus}</span> →{" "}
                            <span className="font-semibold text-emerald-700">{c.toStatus}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
