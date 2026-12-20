import { ensureSchema, getSql, getAuthUser, readJsonBody } from './_lib/db.js';

export default async function handler(req, res) {
  try {
    await ensureSchema();
    const user = await getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Нужно войти в аккаунт' });

    const sql = getSql();

    if (req.method === 'GET') {
      const targetUsername = req.query?.username ? String(req.query.username).trim().toLowerCase() : null;

      // Просмотр карточек конкретного друга
      if (targetUsername) {
        const rows = await sql`
          SELECT id, username, nickname, avatar, cards_json, created_at
          FROM users WHERE username = ${targetUsername} LIMIT 1
        `;
        const friend = rows[0];
        if (!friend) return res.status(404).json({ error: 'Пользователь не найден' });
        return res.status(200).json({
          friend: {
            id: friend.id,
            username: friend.username,
            nickname: friend.nickname,
            avatar: friend.avatar,
            cards: Array.isArray(friend.cards_json) ? friend.cards_json : [],
            createdAt: friend.created_at
          }
        });
      }

      // Список добавленных друзей
      const friends = await sql`
        SELECT u.id, u.username, u.nickname, u.avatar,
               jsonb_array_length(u.cards_json) AS cards_count
        FROM friendships f
        JOIN users u ON u.id = f.friend_id
        WHERE f.user_id = ${user.id}
        ORDER BY f.created_at DESC
      `;
      return res.status(200).json({
        friends: friends.map((f) => ({
          id: f.id,
          username: f.username,
          nickname: f.nickname,
          avatar: f.avatar,
          cardsCount: Number(f.cards_count) || 0
        }))
      });
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const action = body.action;
      const targetUsername = String(body.username || '').trim().toLowerCase().replace(/^@/, '');

      if (!targetUsername) {
        return res.status(400).json({ error: 'Укажите логин друга' });
      }
      if (targetUsername === user.username) {
        return res.status(400).json({ error: 'Нельзя добавить самого себя' });
      }

      const rows = await sql`
        SELECT id, username, nickname, avatar, jsonb_array_length(cards_json) AS cards_count
        FROM users WHERE username = ${targetUsername} LIMIT 1
      `;
      const target = rows[0];
      if (!target) {
        return res.status(404).json({ error: 'Пользователь с таким логином не найден' });
      }

      if (action === 'add') {
        await sql`
          INSERT INTO friendships (user_id, friend_id)
          VALUES (${user.id}, ${target.id})
          ON CONFLICT DO NOTHING
        `;
        return res.status(200).json({
          friend: {
            id: target.id,
            username: target.username,
            nickname: target.nickname,
            avatar: target.avatar,
            cardsCount: Number(target.cards_count) || 0
          }
        });
      }

      if (action === 'remove') {
        await sql`
          DELETE FROM friendships WHERE user_id = ${user.id} AND friend_id = ${target.id}
        `;
        return res.status(200).json({ ok: true });
      }

      return res.status(400).json({ error: 'Неизвестное действие' });
    }

    return res.status(405).json({ error: 'Метод не поддерживается' });
  } catch (err) {
    console.error('friends error:', err);
    return res.status(500).json({ error: 'Ошибка работы со списком друзей' });
  }
}
