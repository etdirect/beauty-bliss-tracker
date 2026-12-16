# Handoff: login for the Design System Viewer

Read this before adding sign-in to the Design System Viewer. It was written from the real app code on 11 December 2026. Nothing in the apps or the database was changed.

The shared sign-in is email and password. The user list lives in the Promo Pricing Simulator. The other apps ask that app to check the password, then keep their own sign-in. Copy Inventory Consolidation. Do not copy the sales tracker: its database was opened, and its users table is username plus PIN.

The simulator database could not be opened from this computer. Its address is not saved in that app’s local settings. The table in section 3 is the exact SQL the simulator runs every time it starts. The code never adds more columns to `users` after that.

No passwords, password hashes, API keys, tokens, or real database addresses are included. Variable names only.

---

## 1. Which apps

| App | GitHub | What it does |
|---|---|---|
| Promo Pricing Simulator | https://github.com/etdirect/promo-pricing-simulator-v2 | Owns the users. Live site: `https://promo-pricing-simulator-v2-production.up.railway.app` |
| Product Content Engine | https://github.com/etdirect/product-content-engine | Asks the simulator to check the password. Live site: `https://product-content-engine-production.up.railway.app` |
| Inventory Consolidation | https://github.com/etdirect/InventoryConsolidation | Same check. This is the cleanest one to copy. |

The sales tracker (`https://github.com/etdirect/beauty-bliss-tracker`) is a different sign-in. Do not copy it for this job.

## 2. How login works

People type an email and a password.

The simulator stores the password with **bcryptjs** (a one-way hash, 10 rounds). The column is named `password`. Login compares the typed password with `bcryptjs.compareSync`. The email is trimmed and turned into lowercase before the lookup.

There is no “forgot password” page. A signed-in person can change their own password if they still know the old one, and the new one must be at least 6 characters. An admin can set a password from the user screen. Creating a user does not enforce that 6-character rule.

Wrong passwords are not counted and nobody is locked out. A bad email and a bad password both get the same message: “Invalid email or password”.

The simulator keeps the sign-in with **express-session**:

- Cookie name: `connect.sid` (the library default; the code never sets another name)
- Lasts 7 days
- `httpOnly: true` (the browser script cannot read it)
- `sameSite: "lax"`
- Secure-cookie is not turned on
- There is no “trust proxy” setting
- When `DATABASE_URL` is set, sessions sit in the Postgres table `session`. Otherwise they sit in memory and disappear on restart.

Logout on the simulator deletes that server session.

Product Content Engine and Inventory Consolidation do not use that cookie. After the simulator says the password is right, each app makes its own 7-day token and the browser stores it (`pce-token` or `ic-token`). Logout only deletes the token in that browser. A copied token still works until it expires. Changing a password does not cancel tokens already issued.

## 3. The users table

Schema: `public`. Table: `users`. This is the simulator’s startup SQL, from `promo-simulator/server/storage.ts`:

```sql
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL,
  name TEXT NOT NULL,
  team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
  role TEXT NOT NULL DEFAULT 'member'
);
```

Login uses `email` and `password`. `team_id` is not used to sign in. Teams also live in `user_teams`.

The role values the app understands are `admin`, `member`, and `cs`. The database does not enforce that list. `cs` means read-only inside the simulator only. Login itself accepts every role.

There is no active, disabled, or deleted flag. An admin removes a person by deleting the row.

Admins create people on the simulator’s admin screen (`client/src/pages/admin.tsx`). A first-run seed runs only when `users` is empty. The other apps do not create users.

## 4. How it is shared

The users sit in one Postgres database, in that one `users` table, owned by the simulator.

Each app still has its own sign-in. Signing in to one app does not sign you in to the others.

They are on separate `up.railway.app` addresses, not one company domain. A cookie cannot be shared across those addresses.

There is no shared package. Inventory Consolidation and Product Content Engine each contain their own copy of the “ask the simulator” code.

## 5. Settings the new app needs

For login, the new app needs:

- `PPS_URL` — the simulator’s public site address. Use the same address the other apps use.
- `JWT_SECRET` — a new long random string for this app only.
- `APP_ENV` — use `production` on Railway.

It does not need the simulator’s `SESSION_SECRET`, and it must not reuse another app’s `JWT_SECRET`. The same secret would let a token from one app work on another.

It does not need the simulator’s database address for login.

Give it a separate `DATABASE_URL` only for its own data, including the daily counter table. On Railway, attach a Postgres database in that app’s project and use the `DATABASE_URL` Railway fills in. Inside Railway that address is the internal one. Use the public address only from your own computer. The internal address does not work from a laptop, and it does not work from a different Railway project.

The Railway project screen was not opened. These apps do not automatically share variables. Set `PPS_URL` on the new service yourself.

## 6. Code

The password check and the session live in the simulator. The pattern to copy is Inventory Consolidation.

### Database connection

File: `promo-simulator/server/storage.ts`. There is no separate connection file.

```ts
function createStorage(): IStorage {
  if (process.env.DATABASE_URL) {
    const { Pool } = require("pg");
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    return new PgStorage(pool);
  }
  return new SqliteStorage();
}
```

### Session

File: `promo-simulator/server/routes.ts`. No trust-proxy and no secure-cookie setting exist in `server/index.ts`.

```ts
const sessionOptions: session.SessionOptions = {
  secret: process.env.SESSION_SECRET || "<fixed fallback in this file; do not copy it>",
  resave: false,
  saveUninitialized: false,
  cookie: {
    maxAge: 7 * 24 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: "lax",
  },
};
// If DATABASE_URL is set, store sessions in Postgres table "session".
// Otherwise they stay in memory.
```

### Login, logout, and who-am-I

Same file: `promo-simulator/server/routes.ts`.

```ts
app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ message: "Email and password are required" });
  }
  const user = await storage.getUserByEmail(email.toLowerCase().trim());
  if (!user) return res.status(401).json({ message: "Invalid email or password" });
  const valid = bcryptjs.compareSync(password, user.password);
  if (!valid) return res.status(401).json({ message: "Invalid email or password" });
  req.session.userId = user.id;
  const { password: _pw, ...safeUser } = user;
  return res.json({ user: safeUser });
});

app.post("/api/auth/logout", (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get("/api/auth/me", async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ message: "Not authenticated" });
  const user = await storage.getUser(req.session.userId);
  if (!user) return res.status(401).json({ message: "User not found" });
  const { password: _pw, ...safeUser } = user;
  return res.json({ user: safeUser });
});
```

### Block signed-out people

Same file.

```ts
async function requireAuth(req, res, next) {
  if (!req.session.userId) {
    return res.status(401).json({ message: "Not authenticated" });
  }
  next();
}
```

### Login page

`promo-simulator/client/src/pages/login.tsx` sends email and password to `/api/auth/login`. The smaller copy is `LoginScreen` in `InventoryConsolidation/frontend/src/App.jsx`.

### The copy to follow

File: `InventoryConsolidation/execution/auth.py`. It posts `{ email, password }` to `PPS_URL + /api/auth/login`. On success it issues this app’s own token. `get_current_user` rejects a missing or bad token.

The routes are in `InventoryConsolidation/main.py`:

- `POST /api/auth/login`
- `GET /api/auth/me`
- `POST /api/auth/logout`

The browser keeps the token in `ic-token` (`frontend/src/api.js`).

## 7. Safe use of the database

The code never creates a read-only database user. The simulator database could not be opened to look for one. A read-only user can be added later, with permission to read `public.users` only. The new app does not need that user if it asks the simulator to check the password.

Put the daily counter in the new app’s own database. Name it with the prefix `dsv_`, for example `dsv_ai_review_daily`. Simulator tables have no prefix (`users`, `teams`, `user_teams`, `session`, `products`, and the Shopify tables). `dsv_` will not clash with them. A read-only user cannot create that table, so it should not live in the users database.

## 8. Testing without a real password

Ask a simulator admin to create a user with an obvious test email, then use that account.

On your own computer only, Product Content Engine and Inventory Consolidation accept a fake login when `APP_ENV` is `development`: email `dev@supergo.com`, password `password`. That person is not in the database. The shortcut is skipped when `APP_ENV` is anything else. Do not turn it on in the live app.

Do not use the first-run admin account. That is a real person, and the seed password is only inserted when the user list is empty.

## 9. Traps

- This workspace’s sales tracker uses a username and a PIN. Its live `public.users` table has `username`, `pin`, and `is_active`. It is a different database.
- If `DATABASE_URL` is missing, the simulator falls back to a local file and an empty user list. Point `PPS_URL` at the live simulator.
- Emails are matched exactly after lowercase and trim. A mixed-case email typed in by hand in the database will fail.
- The database will store any role text. Login does not block `cs` or `member`. If this viewer should be admin-only, the new app has to check `role` itself.
- There is no disable switch. Deleting a user is permanent.
- There is no lockout and no password-reset email.
- Do not call the simulator login from the browser. That would also sign the person into the simulator. Call it from your server, as Inventory Consolidation does.
- Do not turn on a secure cookie unless you also trust the proxy. The simulator currently does neither. Adding only the secure flag behind Railway can make sign-in look successful while the cookie is never kept.
- Do not share `JWT_SECRET` with the other apps. Do not read `users` with `SELECT *` and send it back: the `password` column is the hash.
- Tokens already issued stay valid for up to 7 days after a password change or a browser logout.

## In plain terms

- Copy Inventory Consolidation’s sign-in. It asks the Promo Pricing Simulator whether the email and password are right.
- Give the new app its own `JWT_SECRET` and its own database. Set `PPS_URL` to the simulator’s public site.
- Put the daily AI-review count in a table named `dsv_...` in that new database.
- Test with a new test user, or with the fake development login on your own computer only.
