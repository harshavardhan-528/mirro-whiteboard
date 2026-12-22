import React, { useEffect, useState } from "react";
import {
  Plus,
  Trash2,
  LogOut,
  Users,
  Layers,
  Loader2,
  Sun,
  Moon,
  LayoutGrid,
} from "lucide-react";
import { API_BASE } from "../config";
import type { Role } from "../types";
import type { AuthUser } from "./AuthScreen";

export interface BoardSummary {
  id: string;
  title: string;
  role: Role;
  ownerId: string | null;
  objectCount: number;
  memberCount: number;
  createdAt: number;
  updatedAt: number;
}

interface DashboardProps {
  user: AuthUser;
  userToken: string;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onOpenBoard: (board: BoardSummary) => void;
  onSignOut: () => void;
}

export default function Dashboard({
  user,
  userToken,
  darkMode,
  onToggleDarkMode,
  onOpenBoard,
  onSignOut,
}: DashboardProps) {
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [newTitle, setNewTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadBoards = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/boards`, {
        headers: { Authorization: `Bearer ${userToken}` },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || `Failed to load boards (${res.status})`);
        return;
      }
      const data = await res.json();
      setBoards(data.boards || []);
    } catch {
      setError("Network error loading boards.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadBoards();
  }, [userToken]);

  const handleCreate = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const title = newTitle.trim() || "Untitled Board";
      const res = await fetch(`${API_BASE}/api/boards`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userToken}`,
        },
        body: JSON.stringify({ title }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || `Create failed (${res.status})`);
        return;
      }
      setNewTitle("");
      if (data.board) {
        setBoards((prev) => [data.board, ...prev]);
        onOpenBoard(data.board);
      }
    } catch {
      setError("Network error creating board.");
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (e: React.MouseEvent, board: BoardSummary) => {
    e.stopPropagation();
    if (!window.confirm(`Delete "${board.title}" permanently?`)) return;
    try {
      const res = await fetch(`${API_BASE}/api/boards/${board.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${userToken}` },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || `Delete failed (${res.status})`);
        return;
      }
      setBoards((prev) => prev.filter((b) => b.id !== board.id));
    } catch {
      setError("Network error deleting board.");
    }
  };

  const cardClass = darkMode
    ? "bg-slate-900 border-slate-800 hover:border-indigo-500/70"
    : "bg-white border-slate-200 hover:border-indigo-400";

  return (
    <div
      className={`min-h-screen w-screen ${
        darkMode ? "bg-slate-950 text-slate-100" : "bg-[#F4F6FA] text-slate-800"
      }`}
    >
      <header
        className={`h-14 px-6 border-b flex items-center justify-between ${
          darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-200"
        }`}
      >
        <div className="flex items-center gap-2 font-extrabold tracking-tight text-base">
          <span className="w-2.5 h-2.5 rounded-full bg-indigo-600 inline-block" />
          Mirro
          <span className="ml-1 text-[11px] font-medium opacity-55">Boards</span>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-medium opacity-75 hidden sm:inline">
            {user.name} · {user.email}
          </span>
          <button
            onClick={onToggleDarkMode}
            className={`p-2 rounded-lg border transition ${
              darkMode ? "border-slate-700 hover:bg-slate-800" : "border-slate-200 hover:bg-slate-50"
            }`}
            title="Toggle Dark Mode"
          >
            {darkMode ? <Sun size={14} /> : <Moon size={14} />}
          </button>
          <button
            onClick={onSignOut}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition ${
              darkMode
                ? "border-slate-700 hover:bg-slate-800 text-slate-200"
                : "border-slate-200 hover:bg-slate-50 text-slate-700"
            }`}
          >
            <LogOut size={13} /> Sign Out
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-8 flex flex-col gap-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
              <LayoutGrid size={22} className="text-indigo-500" /> Your Boards
            </h1>
            <p className="text-xs opacity-65 mt-0.5">
              Create, organize, and share collaborative whiteboards with role-based access.
            </p>
          </div>

          <form onSubmit={handleCreate} className="flex items-center gap-2">
            <input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="New board title..."
              className={`px-3 py-2 rounded-xl border text-xs outline-none focus:ring-2 focus:ring-indigo-500 w-52 ${
                darkMode ? "bg-slate-900 border-slate-700" : "bg-white border-slate-300"
              }`}
            />
            <button
              type="submit"
              disabled={creating}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow disabled:opacity-50"
            >
              {creating ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
              New Board
            </button>
          </form>
        </div>

        {error && (
          <div className="text-xs px-4 py-2.5 rounded-xl border border-red-500/30 bg-red-500/10 text-red-500">
            {error}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-20 opacity-60 gap-2 text-xs">
            <Loader2 size={16} className="animate-spin" /> Loading boards...
          </div>
        ) : boards.length === 0 ? (
          <div
            className={`rounded-2xl border border-dashed p-14 text-center flex flex-col items-center gap-3 ${
              darkMode ? "border-slate-700 bg-slate-900/40" : "border-slate-300 bg-white/60"
            }`}
          >
            <LayoutGrid size={28} className="opacity-40" />
            <div className="text-sm font-semibold">No boards yet</div>
            <p className="text-xs opacity-60 max-w-xs">
              Create your first board above to start sketching diagrams, stickies, and AI workflows.
            </p>
            <button
              onClick={() => void handleCreate()}
              className="mt-1 flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow"
            >
              <Plus size={14} /> Create First Board
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {boards.map((b) => (
              <div
                key={b.id}
                onClick={() => onOpenBoard(b)}
                className={`group rounded-2xl border p-4 shadow-sm hover:shadow-md transition cursor-pointer flex flex-col gap-3 ${cardClass}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="font-bold text-sm truncate">{b.title}</div>
                  <span
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full capitalize shrink-0 ${
                      b.role === "owner"
                        ? "bg-indigo-500/15 text-indigo-500"
                        : b.role === "editor"
                        ? "bg-emerald-500/15 text-emerald-500"
                        : "bg-slate-500/15 opacity-75"
                    }`}
                  >
                    {b.role}
                  </span>
                </div>

                <div className="flex items-center gap-3 text-[11px] opacity-65">
                  <span className="flex items-center gap-1">
                    <Layers size={12} /> {b.objectCount} objs
                  </span>
                  <span className="flex items-center gap-1">
                    <Users size={12} /> {b.memberCount}
                  </span>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-500/15 text-[10px] opacity-60">
                  <span>Updated {new Date(b.updatedAt).toLocaleDateString()}</span>
                  {b.role === "owner" && (
                    <button
                      onClick={(e) => void handleDelete(e, b)}
                      className="p-1 rounded-lg text-red-500 opacity-0 group-hover:opacity-100 hover:bg-red-500/15 transition"
                      title="Delete board"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}