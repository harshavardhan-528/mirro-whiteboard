import { useEffect, useState } from "react";
import { X, Link2, Copy, Check, Trash2, Users, Loader2 } from "lucide-react";
import { API_BASE } from "../config";
import type { Role } from "../types";

type ShareableRole = Exclude<Role, "owner">;

interface ShareLink {
  id: string;
  boardId: string;
  token: string;
  role: ShareableRole;
  label: string;
  createdAt: number;
}

interface BoardMember {
  userId: string;
  name: string;
  email: string;
  role: Role;
  joinedAt: number;
}

interface ShareModalProps {
  boardId: string;
  token: string;
  role: Role;
  darkMode: boolean;
  onClose: () => void;
}

export default function ShareModal({ boardId, token, role, darkMode, onClose }: ShareModalProps) {
  const isOwner = role === "owner";
  const [shares, setShares] = useState<ShareLink[]>([]);
  const [members, setMembers] = useState<BoardMember[]>([]);
  const [newRole, setNewRole] = useState<ShareableRole>("editor");
  const [newLabel, setNewLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = async () => {
    setError(null);
    try {
      const mRes = await fetch(`${API_BASE}/api/boards/${boardId}/members`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (mRes.ok) {
        const mData = await mRes.json();
        setMembers(mData.members || []);
      }

      if (isOwner) {
        const sRes = await fetch(`${API_BASE}/api/boards/${boardId}/shares`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (sRes.ok) {
          const sData = await sRes.json();
          setShares(sData.shares || []);
        }
      }
    } catch {
      setError("Network error loading share settings.");
    }
  };

  useEffect(() => {
    void loadData();
  }, [boardId, token, isOwner]);

  const createShare = async () => {
    if (!isOwner) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/boards/${boardId}/shares`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ role: newRole, label: newLabel.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || `Failed (${res.status})`);
        return;
      }
      setNewLabel("");
      if (data.share) setShares((prev) => [data.share, ...prev]);
    } catch {
      setError("Network error creating share link.");
    } finally {
      setBusy(false);
    }
  };

  const revokeShare = async (shareId: string) => {
    if (!isOwner) return;
    try {
      const res = await fetch(`${API_BASE}/api/boards/${boardId}/shares/${shareId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      setShares((prev) => prev.filter((s) => s.id !== shareId));
    } catch {
      setError("Network error revoking link.");
    }
  };

  const copyShareUrl = async (share: ShareLink) => {
    const url = `${window.location.origin}${window.location.pathname}?share=${encodeURIComponent(share.token)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(share.id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      window.prompt("Copy this share link:", url);
    }
  };

  const updateMemberRole = async (userId: string, nextRole: ShareableRole) => {
    if (!isOwner) return;
    try {
      const res = await fetch(`${API_BASE}/api/boards/${boardId}/members/${userId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ role: nextRole }),
      });
      if (res.ok) {
        setMembers((prev) => prev.map((m) => (m.userId === userId ? { ...m, role: nextRole } : m)));
      }
    } catch {
      setError("Failed to update member role.");
    }
  };

  const removeMember = async (userId: string) => {
    if (!isOwner) return;
    try {
      const res = await fetch(`${API_BASE}/api/boards/${boardId}/members/${userId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setMembers((prev) => prev.filter((m) => m.userId !== userId));
      }
    } catch {
      setError("Failed to remove member.");
    }
  };

  const panelClass = darkMode
    ? "bg-slate-900 border-slate-700 text-slate-100"
    : "bg-white border-slate-200 text-slate-800";

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm flex items-center justify-center p-4"
      onMouseDown={onClose}
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className={`w-full max-w-lg rounded-2xl shadow-2xl border p-5 flex flex-col gap-4 ${panelClass}`}
      >
        <div className="flex items-center justify-between border-b border-slate-500/20 pb-2.5">
          <div className="flex items-center gap-2 font-bold text-sm">
            <Link2 size={16} className="text-indigo-500" /> Share & Members
          </div>
          <button onClick={onClose} className="opacity-50 hover:opacity-100">
            <X size={18} />
          </button>
        </div>

        {error && (
          <div className="text-xs px-3 py-2 rounded-xl border border-red-500/30 bg-red-500/10 text-red-500">
            {error}
          </div>
        )}

        {isOwner ? (
          <div className="flex flex-col gap-2">
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-55">
              Create Invite Link
            </div>
            <div className="flex flex-wrap sm:flex-nowrap gap-1.5">
              <input
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="Label (e.g. Design team)"
                className={`flex-1 min-w-[140px] px-2.5 py-1.5 rounded-xl border text-xs outline-none focus:ring-2 focus:ring-indigo-500 ${
                  darkMode ? "bg-slate-800 border-slate-600" : "bg-slate-50 border-slate-300"
                }`}
              />
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as ShareableRole)}
                className={`px-2.5 py-1.5 rounded-xl border text-xs outline-none ${
                  darkMode ? "bg-slate-800 border-slate-600" : "bg-slate-50 border-slate-300"
                }`}
              >
                <option value="editor">Editor</option>
                <option value="commenter">Commenter</option>
                <option value="viewer">Viewer</option>
              </select>
              <button
                onClick={() => void createShare()}
                disabled={busy}
                className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1 disabled:opacity-50"
              >
                {busy && <Loader2 size={12} className="animate-spin" />}
                Create
              </button>
            </div>

            {shares.length > 0 && (
              <div className="mt-1 max-h-40 overflow-y-auto flex flex-col gap-1.5">
                {shares.map((s) => (
                  <div
                    key={s.id}
                    className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs ${
                      darkMode ? "bg-slate-800/80 border-slate-700" : "bg-slate-50 border-slate-200"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{s.label || `${s.role} link`}</div>
                      <div className="text-[10px] opacity-60 capitalize">Role: {s.role}</div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => void copyShareUrl(s)}
                        className="flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-600/15 text-indigo-500 hover:bg-indigo-600/25 text-[11px] font-semibold"
                      >
                        {copiedId === s.id ? <Check size={12} /> : <Copy size={12} />}
                        {copiedId === s.id ? "Copied" : "Copy"}
                      </button>
                      <button
                        onClick={() => void revokeShare(s.id)}
                        className="p-1.5 rounded-lg text-red-500 hover:bg-red-500/15"
                        title="Revoke link"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs opacity-70">
            Only the board owner can create or revoke invite links.
          </p>
        )}

        <div className="flex flex-col gap-2 pt-2 border-t border-slate-500/20">
          <div className="text-[11px] font-bold uppercase tracking-wider opacity-55 flex items-center gap-1.5">
            <Users size={12} /> Members ({members.length})
          </div>
          {members.length === 0 ? (
            <p className="text-xs opacity-55 py-2">No signed-in members listed (demo or guest board).</p>
          ) : (
            <div className="max-h-44 overflow-y-auto flex flex-col gap-1.5">
              {members.map((m) => (
                <div
                  key={m.userId}
                  className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs ${
                    darkMode ? "bg-slate-800/60 border-slate-700" : "bg-slate-50 border-slate-200"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-semibold truncate">{m.name}</div>
                    <div className="text-[10px] opacity-60 truncate">{m.email}</div>
                  </div>
                  {isOwner && m.role !== "owner" ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <select
                        value={m.role}
                        onChange={(e) => void updateMemberRole(m.userId, e.target.value as ShareableRole)}
                        className={`px-2 py-1 rounded-lg border text-[11px] outline-none ${
                          darkMode ? "bg-slate-900 border-slate-600" : "bg-white border-slate-300"
                        }`}
                      >
                        <option value="editor">editor</option>
                        <option value="commenter">commenter</option>
                        <option value="viewer">viewer</option>
                      </select>
                      <button
                        onClick={() => void removeMember(m.userId)}
                        className="p-1 rounded-lg text-red-500 hover:bg-red-500/15"
                        title="Remove member"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ) : (
                    <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-500">
                      {m.role}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}