# PMO System

## Run with Docker

Requires Docker and Docker Compose.

```bash
cp .env.example .env
```

Set both `PMO_SECRET_KEY` and `PMO_POSTGRES_PASSWORD` in `.env` to random
secrets. Generate each one with
`python3 -c 'import secrets; print(secrets.token_hex(32))'`.

```bash
docker compose up -d --build
```

Open http://localhost:8000. API documentation is at http://localhost:8000/docs.
Set `PMO_PORT` in `.env` to use a different host port.

The first startup creates sample data and an administrator account:

- Email: `rana@opex.com.sa`
- Password: the `PMO_SEED_PASSWORD` value (local default: `Pmo@2026`)

The application is bound to localhost. Change the seeded credentials before
making it available to other users.

```bash
docker compose ps
docker compose logs -f app
docker compose down
```

PostgreSQL data is stored in the `pmo_postgres_data` Docker volume and survives
container rebuilds and `docker compose down`. PostgreSQL is available only to
the application over the internal Compose network; it is not published on the
host. `docker compose down -v` deletes the database volume.

## Run without Docker

Needs Python 3.11 to 3.13. Uses a local SQLite file: `bash start-local.sh`

## Deploy with Neon and Render

1. In Neon, create a project in Frankfurt and copy the **direct** connection
   string (its host has no `-pooler`; tenant isolation uses session settings).
2. In Render, choose New > Blueprint and select this repo. Paste the string as
   `PMO_DATABASE_URL`.
3. After the first deploy, read `PMO_SEED_PASSWORD` in Render's Environment tab
   and sign in as `rana@opex.com.sa`. The client portal account is
   `client@nitc.gov.sa` with `PMO_SEED_CLIENT_PASSWORD`.

Files uploaded to the app (logos, proofs) are on the server's temporary disk and
are lost on each redeploy or restart. Database data stays in Neon.
