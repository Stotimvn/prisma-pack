import { randomUUID } from 'node:crypto';
import { ensureSchema, getSql, getAuthUser, getAuthUserLight, readJsonBody, sanitizeUser, getUtcDayString, computeCollectionScore, createNotification, getActiveGiftTimestamps, GIFT_LIMIT_COUNT, GIFT_WINDOW_MS, extractCollectionBadges } from './_lib/db.js';
import { OPEN_SERIES_ORDER, PACK_ALBUM_CAPACITY, compareCardCopiesBestFirst, getCardSeriesById } from './_lib/economy.js';

export default async function handler(req, res) {
  try {
    await ensureSchema();
    const sql = getSql();

    if (req.method === 'GET') {
      const user = await getAuthUserLight(req);
      if (!user) return res.status(401).json({ error: 'Нужно войти в профиль' });
      const targetUsername = req.query?.username ? String(req.query.username).trim().toLowerCase() : null;

      // Просмотр профиля игрока (и альбома, если это друг или свой профиль)
      if (targetUsername) {
        const rows = await sql`
          SELECT id, username, nickname, avatar, cards_json, showcase_json, daily_streak, claimed_collections_json, created_at
          FROM users WHERE username = ${targetUsername} LIMIT 1
        `;
        const target = rows[0];
        if (!target) return res.status(404).json({ error: 'Пользователь не найден' });

        let relation = 'none';
        if (target.id === user.id) {
          relation = 'self';
        } else {
          const [outRel, inRel] = await Promise.all([
            sql`SELECT status FROM friendships WHERE user_id = ${user.id} AND friend_id = ${target.id} LIMIT 1`,
            sql`SELECT status FROM friendships WHERE user_id = ${target.id} AND friend_id = ${user.id} LIMIT 1`
          ]);
          if (outRel[0]?.status === 'accepted') relation = 'friend';
          else if (outRel[0]?.status === 'pending') relation = 'pending_out';
          else if (inRel[0]?.status === 'pending') relation = 'pending_in';
        }

        const rawCards = Array.isArray(target.cards_json) ? target.cards_json : [];
        const cards = rawCards.filter((c) => c && OPEN_SERIES_ORDER.includes(getCardSeriesById(c.id)));
        const stats = computeCollectionScore(cards);
        const showcase = (Array.isArray(target.showcase_json) ? target.showcase_json : [])
          .filter((s) => s && OPEN_SERIES_ORDER.includes(getCardSeriesById(typeof s === 'string' ? s : s.id)))
          .slice(0, 3);
        const canViewAlbum = relation === 'self' || relation === 'friend';

        return res.status(200).json({
          friend: {
            id: target.id,
            username: target.username,
            nickname: target.nickname,
            avatar: target.avatar,
            relation,
            cardsCount: cards.length,
            uniqueCards: stats.uniqueCards,
            score: stats.score,
            chromeCount: stats.chromeCount,
            goldCount: stats.goldCount,
            dailyStreak: Number(target.daily_streak) || 0,
            collectionBadges: extractCollectionBadges(target.claimed_collections_json),
            showcase,
            cards: canViewAlbum ? cards : [],
            canViewAlbum,
            createdAt: target.created_at
          }
        });
      }

      // Принятые друзья, входящие и исходящие заявки — параллельно
      const [friends, incoming, outgoing] = await Promise.all([
        sql`
          SELECT u.id, u.username, u.nickname, u.avatar, u.cards_json, u.claimed_collections_json
          FROM friendships f
          JOIN users u ON u.id = f.friend_id
          WHERE f.user_id = ${user.id} AND f.status = 'accepted'
          ORDER BY f.created_at DESC
        `,
        sql`
          SELECT u.id, u.username, u.nickname, u.avatar, u.claimed_collections_json
          FROM friendships f
          JOIN users u ON u.id = f.user_id
          WHERE f.friend_id = ${user.id} AND f.status = 'pending'
          ORDER BY f.created_at DESC
        `,
        sql`
          SELECT u.id, u.username, u.nickname, u.avatar, u.claimed_collections_json
          FROM friendships f
          JOIN users u ON u.id = f.friend_id
          WHERE f.user_id = ${user.id} AND f.status = 'pending'
          ORDER BY f.created_at DESC
        `
      ]);

      const countOpenCards = (cardsJson) => (Array.isArray(cardsJson) ? cardsJson : [])
        .filter((c) => c && OPEN_SERIES_ORDER.includes(getCardSeriesById(c.id))).length;
      const mapRow = (r) => ({
        id: r.id,
        username: r.username,
        nickname: r.nickname,
        avatar: r.avatar,
        cardsCount: countOpenCards(r.cards_json),
        collectionBadges: extractCollectionBadges(r.claimed_collections_json)
      });

      return res.status(200).json({
        friends: friends.map(mapRow),
        incoming: incoming.map(mapRow),
        outgoing: outgoing.map(mapRow)
      });
    }

    if (req.method === 'POST') {
      const user = await getAuthUser(req);
      if (!user) return res.status(401).json({ error: 'Нужно войти в профиль' });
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
            WITH accepted_in AS (
              UPDATE friendships SET status = 'accepted'
              WHERE user_id = ${target.id} AND friend_id = ${user.id}
            )
            INSERT INTO friendships (user_id, friend_id, status)
            VALUES (${user.id}, ${target.id}, 'accepted')
            ON CONFLICT (user_id, friend_id) DO UPDATE SET status = 'accepted'
          `;
          await createNotification(sql, {
            userId: target.id,
            actorId: user.id,
            type: 'friend_accept',
            title: `${user.nickname} принял(а) заявку`,
            body: 'Теперь вы друзья',
            meta: { username: user.username }
          });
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
        if (existing[0]?.status !== 'pending') {
          await createNotification(sql, {
            userId: target.id,
            actorId: user.id,
            type: 'friend_request',
            title: `${user.nickname} хочет в друзья`,
            body: `@${user.username}`,
            meta: { username: user.username }
          });
        }
        return res.status(200).json({ status: 'pending', message: `Заявка отправлена @${target.username}` });
      }

      if (action === 'accept') {
        const updated = await sql`
          WITH accepted AS (
            UPDATE friendships SET status = 'accepted'
            WHERE user_id = ${target.id} AND friend_id = ${user.id} AND status = 'pending'
            RETURNING user_id
          ), mirrored AS (
            INSERT INTO friendships (user_id, friend_id, status)
            SELECT ${user.id}, ${target.id}, 'accepted' FROM accepted
            ON CONFLICT (user_id, friend_id) DO UPDATE SET status = 'accepted'
          )
          SELECT user_id FROM accepted
        `;
        if (updated.length === 0) {
          return res.status(404).json({ error: 'Заявка не найдена' });
        }
        await createNotification(sql, {
          userId: target.id,
          actorId: user.id,
          type: 'friend_accept',
          title: `${user.nickname} принял(а) заявку`,
          body: `@${user.username} теперь в друзьях`,
          meta: { username: user.username }
        });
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

      if (action === 'gift-card') {
        const progressVersion = body.progressVersion !== undefined && body.progressVersion !== null
          && Number.isFinite(Number(body.progressVersion))
          ? Math.max(0, Math.floor(Number(body.progressVersion)))
          : -1;
        const expectedUserId = body.userId !== undefined ? Number(body.userId) : null;
        if (Number.isFinite(expectedUserId) && expectedUserId !== Number(user.id)) {
          return res.status(409).json({
            conflict: true,
            error: 'Сессия изменилась',
            user: sanitizeUser(user)
          });
        }
        const operationId = typeof body.operationId === 'string' && body.operationId.length <= 64
          ? body.operationId : null;
        const alreadySent = (state) => operationId && state?.last_progress_operation === operationId
          && Number(state.progress_version) === progressVersion + 1;
        const respondSent = (state) => res.status(200).json({
          ok: true, message: `Карта отправлена @${target.username}`, user: sanitizeUser(state)
        });
        if (alreadySent(user)) return respondSent(user);
        const GIFT_MIN_ACCOUNT_AGE_MS = 30 * 60 * 1000;
        const createdMs = user.created_at ? new Date(user.created_at).getTime() : 0;
        if (createdMs && Date.now() - createdMs < GIFT_MIN_ACCOUNT_AGE_MS) {
          const leftMin = Math.max(1, Math.ceil((GIFT_MIN_ACCOUNT_AGE_MS - (Date.now() - createdMs)) / 60000));
          return res.status(403).json({ error: `Подарки доступны через 30 мин после регистрации (осталось ${leftMin} мин)` });
        }

        const today = getUtcDayString(0);
        const recentGifts = getActiveGiftTimestamps(user.gift_history_json);
        if (recentGifts.length >= GIFT_LIMIT_COUNT) {
          const waitMs = Math.max(60000, recentGifts[0] + GIFT_WINDOW_MS - Date.now());
          const waitHrs = Math.ceil(waitMs / (60 * 60 * 1000));
          const waitText = waitHrs >= 24 ? `${Math.ceil(waitHrs / 24)} дн.` : `${waitHrs} ч.`;
          return res.status(400).json({ error: `Лимит ${GIFT_LIMIT_COUNT} подарков за 3 дня исчерпан. Новый слот через ${waitText}` });
        }

        const rel = await sql`
          SELECT status FROM friendships
          WHERE user_id = ${user.id} AND friend_id = ${target.id} AND status = 'accepted'
          LIMIT 1
        `;
        if (rel.length === 0) {
          return res.status(403).json({ error: 'Сначала добавь человека в друзья' });
        }

        const cardId = String(body.cardId || '').trim();
        if (!OPEN_SERIES_ORDER.includes(getCardSeriesById(cardId))) {
          return res.status(400).json({ error: 'Карты этой серии пока нельзя дарить' });
        }
        const senderCards = Array.isArray(user.cards_json) ? [...user.cards_json] : [];
        const matchingIndices = [];
        for (let i = 0; i < senderCards.length; i++) {
          if (senderCards[i] && senderCards[i].id === cardId) matchingIndices.push(i);
        }
        if (matchingIndices.length < 2) {
          return res.status(400).json({ error: 'Можно подарить только дубликат — последняя копия остаётся в альбоме' });
        }

        // Отдаём незащищённую копию с наименьшей ценностью (Обычная > Хром > Золото, выше float)
        const senderLocked = new Set(Array.isArray(user.duel_locked_ids_json) ? user.duel_locked_ids_json.map(String) : []);
        matchingIndices.sort((ia, ib) => {
          const lockA = senderLocked.has(String(senderCards[ia].uid)) ? 1 : 0;
          const lockB = senderLocked.has(String(senderCards[ib].uid)) ? 1 : 0;
          if (lockA !== lockB) return lockA - lockB;
          return compareCardCopiesBestFirst(senderCards[ib], senderCards[ia]);
        });
        const removeIdx = matchingIndices[0];
        const sourceUid = String(senderCards[removeIdx].uid);
        const giftedCard = { ...senderCards[removeIdx], uid: randomUUID(), giftedBy: user.nickname };
        senderCards.splice(removeIdx, 1);

        const nextGiftHistory = [...recentGifts, Date.now()];
        const updatedSender = await sql`
          WITH players AS MATERIALIZED (
            SELECT id, progress_version, jsonb_array_length(cards_json) AS cards_len FROM users
            WHERE id IN (${user.id}, ${target.id})
            ORDER BY id FOR NO KEY UPDATE
          ), eligible AS (
            SELECT sender.id AS sender_id, recipient.id AS recipient_id
            FROM players sender CROSS JOIN players recipient
            WHERE sender.id = ${user.id} AND recipient.id = ${target.id}
              AND sender.progress_version = ${progressVersion}
              AND recipient.cards_len < ${PACK_ALBUM_CAPACITY}
              AND NOT EXISTS (
                SELECT 1 FROM duels d
                WHERE NOT d.is_match_over AND d.status IN ('active', 'resolved', 'resolving')
                  AND ((d.p1_id = sender.id AND d.p1_stake_uid = ${sourceUid})
                    OR (d.p2_id = sender.id AND d.p2_stake_uid = ${sourceUid}))
              )
          ), updated AS (
            UPDATE users u
            SET cards_json = CASE WHEN u.id = e.sender_id
                  THEN ${JSON.stringify(senderCards)}::jsonb
                  ELSE ${JSON.stringify([giftedCard])}::jsonb || u.cards_json END,
                last_gift_date = CASE WHEN u.id = e.sender_id THEN ${today} ELSE u.last_gift_date END,
                gift_history_json = CASE WHEN u.id = e.sender_id
                  THEN ${JSON.stringify(nextGiftHistory)}::jsonb ELSE u.gift_history_json END,
                last_progress_operation = CASE WHEN u.id = e.sender_id
                  THEN ${operationId} ELSE u.last_progress_operation END,
                progress_version = u.progress_version + 1
            FROM eligible e
            WHERE u.id IN (e.sender_id, e.recipient_id)
            RETURNING u.*
          )
          SELECT * FROM updated WHERE id = ${user.id}
        `;
        if (!updatedSender[0]) {
          const fresh = await getAuthUser(req);
          if (alreadySent(fresh)) return respondSent(fresh);
          const recipientCheck = await sql`SELECT jsonb_array_length(cards_json)::int AS cnt FROM users WHERE id = ${target.id} LIMIT 1`;
          if ((recipientCheck[0]?.cnt || 0) >= PACK_ALBUM_CAPACITY) {
            return res.status(400).json({ error: `У @${target.username} переполнен альбом (${PACK_ALBUM_CAPACITY} карт)` });
          }
          return res.status(409).json({
            conflict: true,
            error: 'Прогресс изменился — попробуй ещё раз',
            user: fresh ? sanitizeUser(fresh) : null
          });
        }
        await createNotification(sql, {
          userId: target.id,
          actorId: user.id,
          type: 'gift',
          title: `${user.nickname} подарил(а) карту`,
          body: giftedCard.name || cardId,
          meta: { username: user.username, cardId, cardUid: giftedCard.uid }
        });

        return res.status(200).json({
          ok: true,
          message: `Карта «${giftedCard.name || cardId}» отправлена @${target.username}`,
          user: sanitizeUser(updatedSender[0])
        });
      }

      return res.status(400).json({ error: 'Неизвестное действие' });
    }

    return res.status(405).json({ error: 'Метод не поддерживается' });
  } catch (err) {
    if (err?.statusCode === 400 || err?.statusCode === 413) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('friends error:', err);
    return res.status(500).json({ error: 'Ошибка сервера друзей' });
  }
}
