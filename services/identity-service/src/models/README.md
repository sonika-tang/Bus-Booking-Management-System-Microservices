# models/

SQL for **this service's own database**. It's the only folder that imports `config/db.js`.

```js
const { pool } = require('../config/db');

async function findById(id) {
  const [rows] = await pool.query('SELECT * FROM trips WHERE trip_id = ?', [id]); // always ? placeholders
  return rows[0] || null;
}
```

- Never build SQL by joining strings, because it opens the door to SQL injection.
- When several writes must succeed together, use a transaction: `pool.getConnection()` → `beginTransaction` → `commit` / `rollback` → `release`.
- Return the rows as they are. Mapping them to API objects happens in `services/`.
