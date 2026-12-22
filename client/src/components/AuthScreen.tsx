import React, { useState } from "react";
import { Sparkles, ArrowRight, Loader2, Play } from "lucide-react";
import { API_BASE } from "../config";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  createdAt: number;
}

interface AuthScreenProps {
  darkMode: boolean;
  onAuthSuccess: (token: string, user: AuthUser) => void;
  onTryDemo: () => Promise<void>;
  demoBusy: boolean;
  shareError?: string | null;
}

export default function AuthScreen({
  darkMode,
  onAuthSuccess,
  onTryDemo,
  demoBusy,
  shareError,
}: AuthScreenProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/register";
      const body = mode === "login" ? { email, password } : { name, email, password };
      const res = await fetch(`${API_BASE}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || `Request failed (${res.status})`);
        return;
      }
      onAuthSuccess(data.token, data.user);
    } catch {
      setError("Network error. Is the backend server running?");
    } finally {
      setBusy(false);
    }
  };

  const cardClass = darkMode
    ? "bg-slate-900 border-slate-700/80 text-slate-100"
    : "bg-white border-slate-200 text-slate-800";

  const inputClass = darkMode
    ? "bg-slate-800 border-slate-700 text-slate-100 placeholder:text-slate-500"
    : "bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400";

  return (
    <div
      className={`min-h-screen w-screen flex items-center justify-center p-4 ${
        darkMode ? "bg-slate-950 text-slate-100" : "bg-[#F4F6FA] text-slate-800"
      }`}
      style={{
        backgroundImage: darkMode
          ? "radial-gradient(rgba(148,163,184,0.16) 1px, transparent 1px)"
          : "radial-gradient(#cbd5e1 1px, transparent 1px)",
        backgroundSize: "24px 24px",
      }}
    >
      <div className={`w-full max-w-md rounded-2xl border shadow-2xl p-6 flex flex-col gap-5 ${cardClass}`}>
        <div className="flex flex-col items-center text-center gap-1.5">
          <div className="flex items-center gap-2 font-extrabold tracking-tight text-xl">
            <span className="w-3 h-3 rounded-full bg-indigo-600 inline-block" />
            Mirro Whiteboard
          </div>
          <p className="text-xs opacity-65">
            Real-time collaborative canvas with CRDT sync & AI Facilitator
          </p>
        </div>

        {shareError && (
          <div className="text-xs px-3 py-2 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300">
            {shareError}
          </div>
        )}

        <div className={`grid grid-cols-2 p-1 rounded-xl ${darkMode ? "bg-slate-800" : "bg-slate-100"}`}>
          <button
            type="button"
            onClick={() => { setMode("login"); setError(null); }}
            className={`py-1.5 rounded-lg text-xs font-semibold transition ${
              mode === "login"
                ? darkMode
                  ? "bg-slate-700 text-white shadow-sm"
                  : "bg-white text-slate-900 shadow-sm"
                : "opacity-60 hover:opacity-100"
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => { setMode("register"); setError(null); }}
            className={`py-1.5 rounded-lg text-xs font-semibold transition ${
              mode === "register"
                ? darkMode
                  ? "bg-slate-700 text-white shadow-sm"
                  : "bg-white text-slate-900 shadow-sm"
                : "opacity-60 hover:opacity-100"
            }`}
          >
            Create Account
          </button>
        </div>

        <form onSubmit={submit} className="flex flex-col gap-3">
          {mode === "register" && (
            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-semibold opacity-75">Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                className={`px-3 py-2 rounded-xl border text-xs outline-none focus:ring-2 focus:ring-indigo-500 ${inputClass}`}
              />
            </div>
          )}

          <div className="flex flex-col gap-1">
            <label className="text-[11px] font-semibold opacity-75">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className={`px-3 py-2 rounded-xl border text-xs outline-none focus:ring-2 focus:ring-indigo-500 ${inputClass}`}
            />
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-[11px] font-semibold opacity-75">Password</label>
            <input
              type="password"
              required
              minLength={mode === "register" ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === "register" ? "At least 8 characters" : "Enter password"}
              className={`px-3 py-2 rounded-xl border text-xs outline-none focus:ring-2 focus:ring-indigo-500 ${inputClass}`}
            />
          </div>

          {error && (
            <div className="text-xs px-3 py-2 rounded-xl border border-red-500/30 bg-red-500/10 text-red-500">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy || demoBusy}
            className="mt-1 flex items-center justify-center gap-1.5 w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow transition disabled:opacity-50"
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <ArrowRight size={14} />}
            {mode === "login" ? "Sign In" : "Create Account"}
          </button>
        </form>

        <div className="flex items-center gap-3 text-[10px] uppercase tracking-wider opacity-45">
          <div className="h-px flex-1 bg-current" />
          <span>or</span>
          <div className="h-px flex-1 bg-current" />
        </div>

        <button
          type="button"
          onClick={() => void onTryDemo()}
          disabled={busy || demoBusy}
          className={`flex items-center justify-center gap-2 w-full py-2.5 rounded-xl border text-xs font-semibold transition disabled:opacity-50 ${
            darkMode
              ? "border-slate-700 bg-slate-800/80 hover:bg-slate-800 text-indigo-300"
              : "border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700"
          }`}
        >
          {demoBusy ? <Loader2 size={14} className="animate-spin" /> : <Play size={13} />}
          Try Demo Board (No Account Needed)
          <Sparkles size={13} />
        </button>
      </div>
    </div>
  );
}