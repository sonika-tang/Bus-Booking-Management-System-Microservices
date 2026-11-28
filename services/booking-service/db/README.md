# db/

`init/*.sql` runs **once**, in file-name order, the first time this service's MySQL container starts with an empty volume.

- Only this service's tables. No foreign keys to another service's database.
- After changing a file, reset your local data with `docker compose down -v`. This deletes **all** local databases.
- For a later change, add a new numbered file (`002_add_index.sql`) instead of editing one others already ran.
- The conventions are listed at the top of `init/001_init.sql`.
