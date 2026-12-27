import { ensureSchema, getSql, getAuthUserLight, readJsonBody } from './_lib/db.js';

export default async function handler(req, res) {
  try {
    await ensureSchema();
    const user = await getAuthUserLight(req);
    if (!user) return res.status(401).json({ error: 'Нужно войти в профиль' });

    const sql = getSql();

    if (req.method === 'GET') {
      const [rows, unreadRows] = await Promise.all([
        sql`
          SELECT n.id, n.type, n.title, n.body, n.meta_json, n.is_read, n.created_at,
                 u.username AS actor_username, u.nickname AS actor_nickname, u.avatar AS actor_avatar
          FROM notifications n
          LEFT JOIN users u ON u.id = n.actor_id
          WHERE n.user_id = ${user.id}
            AND n.type NOT IN ('duel_result', 'duel_decline', 'duel_rematch')
          ORDER BY n.created_at DESC
          LIMIT 30
        `,
        sql`
          SELECT COUNT(*)::int AS cnt
          FROM notifications
          WHERE user_id = ${user.id}
            AND is_read = FALSE
            AND type NOT IN ('duel_result', 'duel_decline', 'duel_rematch')
        `
      ]);

      return res.status(200).json({
        unreadCount: Number(unreadRows[0]?.cnt || 0),
        notifications: rows.map((r) => ({
          id: r.id,
          type: r.type,
          title: r.title,
          body: r.body || '',
          meta: r.meta_json || {},
          isRead: Boolean(r.is_read),
          createdAt: r.created_at,
          actor: r.actor_username
            ? {
                username: r.actor_username,
                nickname: r.actor_nickname,
                avatar: r.actor_avatar
              }
            : null
        }))
      });
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const action = String(body.action || '');

      if (action === 'read-all') {
        await sql`
          UPDATE notifications
          SET is_read = TRUE
          WHERE user_id = ${user.id} AND is_read = FALSE
        `;
        return res.status(200).json({ ok: true, unreadCount: 0 });
      }

      if (action === 'read') {
        const id = Number(body.id);
        if (!Number.isInteger(id) || id <= 0 || id > 2147483647) {
          return res.status(400).json({ error: 'Неверный ID' });
        }
        await sql`
          UPDATE notifications
          SET is_read = TRUE
          WHERE id = ${id} AND user_id = ${user.id}
        `;
        const unreadRows = await sql`
          SELECT COUNT(*)::int AS cnt
          FROM notifications
          WHERE user_id = ${user.id}
            AND is_read = FALSE
            AND type NOT IN ('duel_result', 'duel_decline', 'duel_rematch')
        `;
        return res.status(200).json({ ok: true, unreadCount: Number(unreadRows[0]?.cnt || 0) });
      }

      return res.status(400).json({ error: 'Неизвестное действие' });
    }

    return res.status(405).json({ error: 'Метод не поддерживается' });
  } catch (err) {
    if (err?.statusCode === 400 || err?.statusCode === 413) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('notifications error:', err);
    return res.status(500).json({ error: 'Ошибка сервера уведомлений' });
  }
}
