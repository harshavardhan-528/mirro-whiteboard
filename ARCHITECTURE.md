# Mirro — System Architecture

## 1. Overview
Mirro is a real-time, offline-capable collaborative whiteboard powered by **Yjs CRDTs**, **WebSockets**, and an asynchronous **AI Facilitator**. It uses a monorepo layout:

- `client/`: React + TypeScript + Vite + Tailwind CSS infinite canvas with Yjs and `y-indexeddb`.
- `server/`: Express + `ws` Node.js backend managing JWT-based RBAC, binary CRDT room sync, ephemeral cursor presence, REST evaluation hooks, and the async AI job queue.

## 2. Data Model & CRDT Synchronization
Each board corresponds to an isolated `Y.Doc` room on the server and an IndexedDB database (`mirro-<boardId>`) in the browser.

- **`objects` (`Y.Map<BoardObject>`):** Stores `sticky`, `rect`, `ellipse`, `text`, `frame`, and `connector` items with coordinates (`x`, `y`), dimensions (`w`, `h`), text content, and styling.
- **`comments` (`Y.Map<CommentPin>`):** Stores anchored comment pins linked to canvas coordinates so comments sync live and persist offline.
- **Undo/Redo:** `Y.UndoManager([yObjects, yComments])` tracks local edits. AI Facilitator updates execute inside a single `doc.transact(..., "ai-facilitator")` call so an entire AI-generated diagram or clustering pass reverts with one Undo.

### WebSocket Protocol Multiplexing
The `/ws` endpoint handles two message types on a single connection:
1. **Binary frames (`Yjs`):** State updates are verified against the sender's JWT role (`owner` or `editor` only) before being applied via `Y.applyUpdate`.
2. **Text frames (`JSON`):** Lightweight, ephemeral cursor presence updates (`{ type: "cursor", userId, name, color, x, y }`) are relayed directly to peers without polluting the CRDT history.

## 3. Role-Based Access Control (RBAC)
Every request (REST and WebSocket) authenticates with a signed JWT containing `{ userId, boardId, role, name }`.

| Role | Read Board | Live Cursors | Comments | Edit Objects & AI |
| :--- | :---: | :---: | :---: | :---: |
| **owner** | Yes | Yes | Yes | Yes |
| **editor** | Yes | Yes | Yes | Yes |
| **commenter** | Yes | Yes | Yes | No |
| **viewer** | Yes | Yes | No | No |

## 4. Asynchronous AI Facilitator
Long-running AI actions (`cluster`, `diagram`, `summary`) run asynchronously so the canvas stays responsive:

1. `POST /api/boards/:board_id/ai` validates `owner`/`editor` permissions and returns `202 Accepted` with a `jobId`.
2. The server processes the task (`clusterStickies`, `textToDiagram`, or `summarizeBoard`) while updating job progress (`queued` -> `running` -> `done`).
3. The client polls `GET /api/boards/:board_id/ai/:job_id` to render live progress.
4. On completion, all resulting objects are committed as one CRDT transaction and broadcast to every connected client.
## Persistence, AI Undo & Production Topology
- PostgreSQL stores board state, comments, async AI jobs, and `board_versions` snapshots (`DATABASE_URL`).
- Yjs CRDT sync over `/ws?boardId=...&token=...` pairs with `y-indexeddb` for offline edits and reconnect merges.
- AI facilitator (`cluster`, `diagram`, `summary`) supports client-side **Undo AI** rollback alongside `rule` fallback mode when LLM vars are unset.
- Production runs on Render (`mirro-server-kom0`) with `ALLOWED_ORIGINS` locked to Vercel (`mirro-whiteboard-woad.vercel.app`) and a 10-minute keep-alive ping.
