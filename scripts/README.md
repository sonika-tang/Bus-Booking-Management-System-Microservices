# scripts/

Helper scripts for the team. Deployment scripts are in `infrastructure/scripts/`.

| Script | Who uses it | What it does |
|---|---|---|
| `dev-token.js` | Everyone | `node scripts/dev-token.js PASSENGER\|ADMIN [userId]` prints a login token signed with `JWT_SECRET` from `.env`, so protected endpoints can be tested before Identity's login works. **Development only.** |
| `check-shared-files.sh` | CI, the pre-push hook and Member 5 | Fails if a shared template file is missing from a service or differs between services |
