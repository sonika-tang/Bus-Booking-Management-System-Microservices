# Identity & User Service

| | |
|---|---|
| **Owner** | Member 1 — Oeng Gechty |
| **Port** | 3001 |
| **Database** | `identity_db` |
| **Gateway prefixes** | `/api/auth/`, `/api/users/` |
| **Calls** | No other service |
| **Called by** | Booking |

Shared rules are in [00_Common.md](00_Common.md).

## Endpoints

| Method | Path | Auth | P | Purpose |
|---|---|---|---|---|
| POST | `/api/auth/register` | Public | P1 | Register a passenger |
| POST | `/api/auth/login` | Public | P1 | Log in and receive a token |
| GET | `/api/users/me` | Any role | P1 | Current user's profile |
| GET | `/api/users/:userId` | ADMIN | P2 | Any user's profile |
| GET | `/internal/users/:userId` | Internal key | P1 | Called by Booking to copy name and phone |

## Requests and responses

| Endpoint | Request body | Response |
|---|---|---|
| Register | `{ fullName, email, phone, password }` | `201` User |
| Login | `{ email, password }` | `200 { accessToken, tokenType: "Bearer", expiresIn: 28800, user: User }` |
| Me, `users/:userId`, internal | — | `200` User |

**User object**
```json
{
  "userId": "3f6c2a9e-8b41-4d2a-9c11-2e5f7a0b6d13",
  "fullName": "Sok Dara",
  "email": "dara@example.com",
  "phone": "012345678",
  "role": "PASSENGER",
  "createdAt": "2026-12-01T02:10:00Z"
}
```

## Rules

- **Email** must be unique, without regard to letter case: it's stored lowercase. Accents count, so `josé@x.com` and `jose@x.com` are different emails. A duplicate returns `409 EMAIL_TAKEN`.
- **Password** must be 8 characters to 72 bytes (bcrypt ignores anything longer). Store bcrypt hashes only, and never return or log passwords.
- **Phone** is required, because Booking copies it onto the ticket: spaces and `+` are removed, then it must be 8–15 digits, and it's stored as those digits (`+855 12 345 678` is stored as `85512345678`).
- **Full name** is required, 1–255 characters. Both limits fit within what Booking accepts when it copies a passenger (255 and 32).
- **Role** can't be chosen: registration always creates a `PASSENGER`.
- A wrong email or password at login returns `401 INVALID_CREDENTIALS`.
- Tokens follow the format in [00_Common.md §4](00_Common.md). They're signed with `JWT_SECRET`, which every service shares.
- Identity seeds the admin account at startup from `ADMIN_EMAIL` and `ADMIN_PASSWORD`, if that email isn't registered yet. An existing account is never changed. Registering with `ADMIN_EMAIL` returns `409 EMAIL_TAKEN`, even before the seed has run.

## Environment variables

`JWT_EXPIRES_IN=8h`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, plus the shared variables.
