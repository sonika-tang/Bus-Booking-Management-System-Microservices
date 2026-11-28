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

- **Email** must be unique. A duplicate returns `409 EMAIL_TAKEN`.
- **Password** must be at least 8 characters. Store bcrypt hashes only, and never return or log passwords.
- **Phone** is required, because Booking copies it onto the ticket.
- A wrong email or password at login returns `401 INVALID_CREDENTIALS`.
- Tokens follow the format in [00_Common.md §4](00_Common.md). They're signed with `JWT_SECRET`, which every service shares.
- The migration seeds the admin account from `ADMIN_EMAIL` and `ADMIN_PASSWORD`.

## Environment variables

`JWT_EXPIRES_IN=8h`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, plus the shared variables.
