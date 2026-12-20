import { ensureSchema, getSql, getAuthUser, readJsonBody } from './_lib/db.js';

export default async function handler(req, res) {
  try {
    await ensureSchema();
    const user = await getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Нужно войти в профиль' });

    const sql = getSql();

    if (req.method === 'GET') {
      const targetUsername = req.query?.username ? String(req.query.username).trim().toLowerCase() : null;

      // Просмотр карточек подтверждённого друга
      if (targetUsername) {
        const rows = await sql`
          SELECT id, username, nickname, avatar, cards_json, created_at
          FROM users WHERE username = ${targetUsername} LIMIT 1
        `;
        const friend = rows[0];
        if (!friend) return res.status(404).json({ error: 'Пользователь не найден' });

        if (friend.id !== user.id) {
          const rel = await sql`
            SELECT status FROM friendships
            WHERE user_id = ${user.id} AND friend_id = ${friend.id} AND status = 'accepted'
            LIMIT 1
          `;
          if (rel.length === 0) {
            return res.status(403).json({ error: 'Сначала добавь человека в друзья и дождись подтверждения' });
          }
        }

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

      // Принятые друзья
      const friends = await sql`
        SELECT u.id, u.username, u.nickname, u.avatar,
               jsonb_array_length(u.cards_json) AS cards_count
        FROM friendships f
        JOIN users u ON u.id = f.friend_id
        WHERE f.user_id = ${user.id} AND f.status = 'accepted'
        ORDER BY f.created_at DESC
      `;

      // Входящие заявки в друзья
      const incoming = await sql`
        SELECT u.id, u.username, u.nickname, u.avatar
        FROM friendships f
        JOIN users u ON u.id = f.user_id
        WHERE f.friend_id = ${user.id} AND f.status = 'pending'
        ORDER BY f.created_at DESC
      `;

      // Исходящие заявки
      const outgoing = await sql`
        SELECT u.id, u.username, u.nickname, u.avatar
        FROM friendships f
        JOIN users u ON u.id = f.friend_id
        WHERE f.user_id = ${user.id} AND f.status = 'pending'
        ORDER BY f.created_at DESC
      `;

      const mapRow = (r) => ({
        id: r.id,
        username: r.username,
        nickname: r.nickname,
        avatar: r.avatar,
        cardsCount: Number(r.cards_count) || 0
      });

      return res.status(200).json({
        friends: friends.map(mapRow),
        incoming: incoming.map(mapRow),
        outgoing: outgoing.map(mapRow)
      });
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const action = body.action;
      const targetUsername = String(body.username || '').trim().toLowerCase().replace(/^@/, '');

      if (!targetUsername) {
        return res.status(400).json({ error: 'Введи логин друга' });
      }
      if (targetUsername === user.username) {
        return res.status(400).json({ error: 'Себя добавить нельзя' });
      }

      const rows = await sql`
        SELECT id, username, nickname, avatar, jsonb_array_length(cards_json) AS cards_count
        FROM users WHERE username = ${targetUsername} LIMIT 1
      `;
      const target = rows[0];
      if (!target) {
        return res.status(404).json({ error: 'Такого пользователя нет' });
      }

      if (action === 'add') {
        // Если уже есть встречная заявка — сразу подтверждаем дружбу
        const reverse = await sql`
          SELECT status FROM friendships
          WHERE user_id = ${target.id} AND friend_id = ${user.id}
          LIMIT 1
        `;
        if (reverse[0]?.status === 'accepted') {
          return res.status(200).json({ status: 'accepted', message: 'Вы уже в друзьях' });
        }
        if (reverse[0]?.status === 'pending') {
          await sql`
            UPDATE friendships SET status = 'accepted'
            WHERE user_id = ${target.id} AND friend_id = ${user.id}
          `;
          await sql`
            INSERT INTO friendships (user_id, friend_id, status)
            VALUES (${user.id}, ${target.id}, 'accepted')
            ON CONFLICT (user_id, friend_id) DO UPDATE SET status = 'accepted'
          `;
          return res.status(200).json({ status: 'accepted', message: `@${target.username} теперь в друзьях!` });
        }

        const existing = await sql`
          SELECT status FROM friendships
          WHERE user_id = ${user.id} AND friend_id = ${target.id}
          LIMIT 1
        `;
        if (existing[0]?.status === 'accepted') {
          return res.status(200).json({ status: 'accepted', message: 'Вы уже в друзьях' });
        }

        await sql`
          INSERT INTO friendships (user_id, friend_id, status)
          VALUES (${user.id}, ${target.id}, 'pending')
          ON CONFLICT (user_id, friend_id) DO NOTHING
        `;
        return res.status(200).json({ status: 'pending', message: `Заявка отправлена @${target.username}` });
      }

      if (action === 'accept') {
        const updated = await sql`
          UPDATE friendships SET status = 'accepted'
          WHERE user_id = ${target.id} AND friend_id = ${user.id} AND status = 'pending'
          RETURNING user_id
        `;
        if (updated.length === 0) {
          return res.status(404).json({ error: 'Заявка не найдена' });
        }
        await sql`
          INSERT INTO friendships (user_id, friend_id, status)
          VALUES (${user.id}, ${target.id}, 'accepted')
          ON CONFLICT (user_id, friend_id) DO UPDATE SET status = 'accepted'
        `;
        return res.status(200).json({ ok: true });
      }

      if (action === 'decline') {
        await sql`
          DELETE FROM friendships
          WHERE user_id = ${target.id} AND friend_id = ${user.id} AND status = 'pending'
        `;
        return res.status(200).json({ ok: true });
      }

      if (action === 'remove') {
        await sql`
          DELETE FROM friendships
          WHERE (user_id = ${user.id} AND friend_id = ${target.id})
             OR (user_id = ${target.id} AND friend_id = ${user.id})
        `;
        return res.status(200).json({ ok: true });
      }

      return res.status(400).json({ error: 'Неизвестное действие' });
    }

    return res.status(405).json({ error: 'Метод не поддерживается' });
  } catch (err) {
    console.error('friends error:', err);
    return res.status(500).json({ error: 'Ошибка сервера друзей' });
  }
}
