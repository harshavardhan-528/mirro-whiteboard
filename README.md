# Mirro — Collaborative AI Whiteboard

A real-time, offline-first collaborative whiteboard built with **React, TypeScript, Yjs (CRDT), WebSockets, IndexedDB, and Express**, featuring an asynchronous **AI Facilitator**, **live named cursors**, **anchored comments**, and **server-side RBAC**.

## Features
- **Infinite Canvas:** Pan, zoom, drag, edit, delete, undo/redo, and shapes (`sticky`, `rect`, `ellipse`, `text`, `frame`, `connector`).
- **Real-Time CRDT Sync & Offline Support:** Conflict-free sync across browser tabs/users via Yjs over WebSockets, persisted locally with `y-indexeddb`.
- **Async AI Facilitator:**
  - **Cluster Sticky Notes:** Groups notes into labeled theme frames.
  - **Text -> Diagram:** Converts prompts like `Client -> API Gateway -> Redis -> Database` into editable nodes and connectors.
  - **Summarize Board:** Generates an action-items summary sticky note.
  - Every AI operation lands as a single CRDT transaction (synced live and 1-click undoable).
- **Live Presence & Comments:** Throttled named cursors, active peer avatars, and anchored comment pins with resolve actions.
- **Role Switcher & Server-Side RBAC:** Interactive demo bar to toggle between `owner`, `editor`, `commenter`, and `viewer` JWT tokens.

## Quick Start

### 1. Start the Backend (`server/`)
```bash
cd server
npm install
npx tsx src/index.ts
## Live Deployment
- Frontend (Vercel): https://mirro-whiteboard-woad.vercel.app
- Backend (Render): https://mirro-server-kom0.onrender.com
- WebSocket: wss://mirro-server-kom0.onrender.com/ws

## Environment Variables
### Server (`server/`)
- `PORT` (default `4000`)
- `JWT_SECRET`
- `DATABASE_URL` (PostgreSQL / Neon)
- `ENABLE_EVAL_HOOKS` (`true` to enable `POST /api/eval/session`)
- `ALLOWED_ORIGINS` (comma-separated frontend origins)
- Optional LLM fallback: `LLM_API_URL`, `LLM_API_KEY`, `LLM_MODEL`

### Client (`client/`)
- `VITE_API_URL`
- `VITE_WS_URL`

## Eval & Roles
- `POST /api/eval/session` (when `ENABLE_EVAL_HOOKS=true`) issues `board_id`, `owner_token`, `editor_token`, `commenter_token`, and `viewer_token`.
- Roles enforce RBAC and cross-board isolation across object CRUD, comments, versions, and AI jobs.
