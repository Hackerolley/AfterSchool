# AfterSchool

Backend implementation for the multi-tenant online school management system in the supplied architecture blueprint. The current release covers the blueprint's Phase 1–4 milestone: foundation, authentication, user management, and academic structure.

## Applications

- **Frontend:** [client/README.md](./client/README.md) — React/Vite sign-in and role-based school dashboards.
- **Backend:** [server/README.md](./server/README.md) — API setup, environment configuration, tenant provisioning, and the endpoint reference.

## Real-time chat

The school workspace includes persisted one-to-one messaging for teachers and their actively enrolled students, and for school admins and teachers. The API uses Socket.IO with the existing session cookie; chats are scoped to an organization and authorized against active memberships and class enrollments.

In development, Vite proxies `/socket.io` to the API on port 4000. For a deployed frontend, set `VITE_API_URL` and `VITE_SOCKET_URL` to the API server's origin (for example, `https://api.example.com`) and allow the frontend origin in the server's `CLIENT_ORIGINS` setting. Production API and socket requests use that same API origin so the session cookie is shared by both connections; when omitted, both use `https://afterschool-k7up.onrender.com`.
