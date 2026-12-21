const rawApiUrl = (import.meta.env.VITE_API_URL as string | undefined)?.trim() || "";
export const API_BASE = rawApiUrl.replace(/\/+$/, "");

const rawWsUrl = (import.meta.env.VITE_WS_URL as string | undefined)?.trim() || "";

export function getWsUrl(boardId: string, token: string): string {
  const params = `boardId=${encodeURIComponent(boardId)}&token=${encodeURIComponent(token)}`;
  if (rawWsUrl) {
    const clean = rawWsUrl.replace(/\/+$/, "");
    const wsEndpoint = clean.endsWith("/ws") ? clean : `${clean}/ws`;
    return `${wsEndpoint}?${params}`;
  }
  if (API_BASE) {
    const wsOrigin = API_BASE.replace(/^https/i, "wss").replace(/^http/i, "ws");
    return `${wsOrigin}/ws?${params}`;
  }
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws?${params}`;
}