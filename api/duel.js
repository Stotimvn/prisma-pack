import {
  ensureSchema,
  getSql,
  getAuthUser,
  readJsonBody,
  pickRandomDuelModifier,
  resolveDuelRound,
  filterUnlockedDuelCards,
  dealBalancedDuelHand,
  computeCardBasePower,
  DUEL_MODIFIERS,
  createNotification
} from './_lib/db.js';

function formatDuelForUser(duel, viewerId, p1User, p2User, extra = {}) {
  const isP1 = Number(duel.p1_id) === Number(viewerId);
  const myUser = isP1 ? p1User : p2User;
  const oppUser = isP1 ? p2User : p1User;
  const myCardUid = isP1 ? duel.p1_card_uid : duel.p2_card_uid;
  const oppCardUid = isP1 ? duel.p2_card_uid : duel.p1_card_uid;
  const myCard = isP1 ? duel.p1_card_json : duel.p2_card_json;
  const oppCard = isP1 ? duel.p2_card_json : duel.p1_card_json;
  const myPower = isP1 ? duel.p1_power : duel.p2_power;
  const oppPower = isP1 ? duel.p2_power : duel.p1_power;
  const myScore = isP1 ? Number(duel.p1_score || 0) : Number(duel.p2_score || 0);
  const oppScore = isP1 ? Number(duel.p2_score || 0) : Number(duel.p1_score || 0);
  const myStakeUid = isP1 ? duel.p1_stake_uid : duel.p2_stake_uid;
  const oppStakeUid = isP1 ? duel.p2_stake_uid : duel.p1_stake_uid;
  const myStakeJson = isP1 ? duel.p1_stake_json : duel.p2_stake_json;
  const oppStakeJson = isP1 ? duel.p2_stake_json : duel.p1_stake_json;
  const stakesRevealed = Boolean(duel.p1_stake_uid && duel.p2_stake_uid);

  const rawHand = isP1 ? duel.p1_hand_json : duel.p2_hand_json;
  const myHand = Array.isArray(rawHand) ? rawHand : null;
  const myHandPower = myHand ? myHand.reduce((acc, c) => acc + computeCardBasePower(c, 'classic').power, 0) : null;
  const isResolved = duel.status === 'resolved';
  const roundNum = Number(duel.round_number) || 1;
  const isMatchOver = Boolean(duel.is_match_over) || duel.phase === 'ended' || myScore >= 2 || oppScore >= 2;
  const matchWinnerId = duel.match_winner_id ? Number(duel.match_winner_id) : null;

  return {
    id: duel.id,
    format: duel.format || 'three_cards',
    status: duel.status,
    phase: duel.phase || 'stake',
    roundNumber: roundNum,
    targetWins: 2,
    isMatchOver,
    myHand,
    myHandPower,
    modifier: duel.modifier || 'classic',
    isChallenger: isP1,
    myScore,
    oppScore,
    myStakeReady: Boolean(myStakeUid),
    oppStakeReady: Boolean(oppStakeUid),
    stakesRevealed,
    myStake: myStakeJson || null,
    oppStake: stakesRevealed || isMatchOver ? (oppStakeJson || null) : null,
    stakeTransferred: Boolean(duel.stake_transferred),
    consecutiveDraws: Number(duel.consecutive_draws || 0),
    roundStartedAt: duel.round_started_at || duel.updated_at,
    turnLimitSec: 45,
    myCommitted: Boolean(myCardUid),
    oppCommitted: Boolean(oppCardUid),
    myCard: myCard || null,
    // Карта соперника скрыта, пока раунд не завершён!
    oppCard: isResolved ? (oppCard || null) : null,
    myPower: isResolved ? myPower : null,
    oppPower: isResolved ? oppPower : null,
    winnerId: duel.winner_id ? Number(duel.winner_id) : null,
    matchWinnerId,
    iWon: isResolved && duel.winner_id ? Number(duel.winner_id) === Number(viewerId) : false,
    iWonMatch: isMatchOver && matchWinnerId ? matchWinnerId === Number(viewerId) : false,
    isDraw: isResolved && !duel.winner_id && !isMatchOver,
    resultNote: isResolved || duel.status === 'cancelled' ? (duel.result_note || '') : '',
    updatedAt: duel.updated_at,
    me: {
      id: myUser.id,
      username: myUser.username,
      nickname: myUser.nickname,
      avatar: myUser.avatar,
      cardsCount: Array.isArray(myUser.cards_json) ? myUser.cards_json.length : 0
    },
    opponent: {
      id: oppUser.id,
      username: oppUser.username,
      nickname: oppUser.nickname,
      avatar: oppUser.avatar,
      cardsCount: Array.isArray(oppUser.cards_json) ? oppUser.cards_json.length : 0
    },
    ...extra
  };
}

async function fetchDuelWithUsers(sql, duelId) {
  const rows = await sql`SELECT * FROM duels WHERE id = ${duelId} LIMIT 1`;
  const duel = rows[0];
  if (!duel) return null;
  const users = await sql`
    SELECT id, username, nickname, avatar, cards_json, duel_locked_ids_json
    FROM users
    WHERE id IN (${duel.p1_id}, ${duel.p2_id})
  `;
  const p1 = users.find((u) => Number(u.id) === Number(duel.p1_id));
  const p2 = users.find((u) => Number(u.id) === Number(duel.p2_id));
  if (!p1 || !p2) return null;
  return { duel, p1, p2 };
}

function buildStakeTransferQueries(sql, duel, winnerId, loserId, p1User, p2User) {
  if (duel.stake_transferred) return { queries: [], transferred: false };
  const loserIsP1 = Number(loserId) === Number(duel.p1_id);
  const loserStakeUid = loserIsP1 ? duel.p1_stake_uid : duel.p2_stake_uid;
  if (!loserStakeUid) return { queries: [], transferred: false };

  const winnerUser = Number(winnerId) === Number(duel.p1_id) ? p1User : p2User;
  const loserUser = loserIsP1 ? p1User : p2User;
  const winnerCards = Array.isArray(winnerUser?.cards_json) ? [...winnerUser.cards_json] : [];
  const loserCards = Array.isArray(loserUser?.cards_json) ? [...loserUser.cards_json] : [];

  const idx = loserCards.findIndex((c) => String(c?.uid) === String(loserStakeUid));
  if (idx === -1) return { queries: [], transferred: false };

  const [stolen] = loserCards.splice(idx, 1);
  winnerCards.unshift({ ...stolen, uid: Date.now() + Math.random() });

  return {
    transferred: true,
    queries: [
      sql`UPDATE users SET cards_json = ${JSON.stringify(loserCards)}::jsonb, progress_version = progress_version + 1 WHERE id = ${loserId}`,
      sql`UPDATE users SET cards_json = ${JSON.stringify(winnerCards)}::jsonb, progress_version = progress_version + 1 WHERE id = ${winnerId}`
    ]
  };
}

export default async function handler(req, res) {
  try {
    await ensureSchema();
    const user = await getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Нужно войти в профиль' });

    const sql = getSql();

    // Чистим протухшие приглашения старше 5 минут
    await sql`
      UPDATE duels
      SET status = 'cancelled', phase = 'ended', is_match_over = TRUE, updated_at = NOW()
      WHERE status = 'pending' AND updated_at < NOW() - INTERVAL '5 minutes'
    `;

    if (req.method === 'GET') {
      const mode = req.query?.mode ? String(req.query.mode) : '';
      const duelId = req.query?.id ? Number(req.query.id) : 0;

      if (mode === 'stats') {
        const [duelRows, userRows] = await Promise.all([
          sql`
            SELECT p1_id, p2_id, p1_score, p2_score, winner_id, match_winner_id,
                   stake_transferred, format, updated_at
            FROM duels
            WHERE (format = 'three_cards' AND status = 'resolved' AND is_match_over = TRUE AND match_winner_id IS NOT NULL)
               OR (format <> 'three_cards' AND (p1_score > 0 OR p2_score > 0))
            ORDER BY updated_at DESC
            LIMIT 5000
          `,
          sql`
            SELECT id, username, nickname, avatar
            FROM users
          `
        ]);

        const userMap = new Map(userRows.map((u) => [Number(u.id), u]));
        const statsByUser = new Map();
        const getStat = (uid) => {
          const id = Number(uid);
          if (!statsByUser.has(id)) {
            statsByUser.set(id, { wins: 0, losses: 0, cardsWon: 0, streak: 0, streakBroken: false });
          }
          return statsByUser.get(id);
        };

        const h2h = {};
        const meId = Number(user.id);

        for (const d of duelRows) {
          const p1 = Number(d.p1_id);
          const p2 = Number(d.p2_id);
          const st1 = getStat(p1);
          const st2 = getStat(p2);
          const isThreeCards = d.format === 'three_cards';
          let wId = 0;

          if (isThreeCards) {
            wId = Number(d.match_winner_id);
            if (wId === p1) {
              st1.wins += 1;
              st2.losses += 1;
              if (d.stake_transferred) st1.cardsWon += 1;
            } else if (wId === p2) {
              st2.wins += 1;
              st1.losses += 1;
              if (d.stake_transferred) st2.cardsWon += 1;
            }
          } else {
            // Старые дуэли «Классика» считали победы по раундам.
            // Восстанавливаем эту статистику и суммируем с текущими победами «Трёх карт».
            const s1 = Number(d.p1_score) || 0;
            const s2 = Number(d.p2_score) || 0;
            st1.wins += s1;
            st1.losses += s2;
            st2.wins += s2;
            st2.losses += s1;
            wId = d.winner_id
              ? Number(d.winner_id)
              : (s1 > s2 ? p1 : (s2 > s1 ? p2 : 0));
          }

          if (wId) {
            if (!st1.streakBroken) {
              if (wId === p1) st1.streak += 1;
              else st1.streakBroken = true;
            }
            if (!st2.streakBroken) {
              if (wId === p2) st2.streak += 1;
              else st2.streakBroken = true;
            }
          }

          if (p1 === meId || p2 === meId) {
            const oppId = p1 === meId ? p2 : p1;
            if (!h2h[oppId]) h2h[oppId] = { myWins: 0, oppWins: 0 };
            if (isThreeCards) {
              if (wId === meId) h2h[oppId].myWins += 1;
              else if (wId === oppId) h2h[oppId].oppWins += 1;
            } else {
              h2h[oppId].myWins += p1 === meId ? Number(d.p1_score) || 0 : Number(d.p2_score) || 0;
              h2h[oppId].oppWins += p1 === meId ? Number(d.p2_score) || 0 : Number(d.p1_score) || 0;
            }
          }
        }

        const myStat = statsByUser.get(meId) || { wins: 0, losses: 0, cardsWon: 0, streak: 0 };
        const myTotal = myStat.wins + myStat.losses;
        const myStats = {
          wins: myStat.wins,
          losses: myStat.losses,
          winrate: myTotal > 0 ? Math.round((myStat.wins / myTotal) * 100) : 0,
          streak: myStat.streak,
          cardsWon: myStat.cardsWon
        };

        const topDuelists = Array.from(statsByUser.entries())
          .map(([uid, st]) => {
            const u = userMap.get(uid);
            if (!u || st.wins <= 0) return null;
            const total = st.wins + st.losses;
            return {
              id: u.id,
              username: u.username,
              nickname: u.nickname,
              avatar: u.avatar,
              wins: st.wins,
              losses: st.losses,
              winrate: total > 0 ? Math.round((st.wins / total) * 100) : 0,
              streak: st.streak
            };
          })
          .filter(Boolean)
          .sort((a, b) => (b.wins - a.wins) || (b.winrate - a.winrate) || (b.streak - a.streak))
          .slice(0, 10)
          .map((item, idx) => ({ ...item, rank: idx + 1 }));

        return res.status(200).json({ myStats, h2h, topDuelists });
      }

      if (mode === 'invites') {
        const incomingRows = await sql`
          SELECT d.id, d.modifier, d.created_at,
                 u.id AS from_id, u.username AS from_username, u.nickname AS from_nickname, u.avatar AS from_avatar,
                 jsonb_array_length(u.cards_json) AS from_cards_count
          FROM duels d
          JOIN users u ON u.id = d.p1_id
          WHERE d.p2_id = ${user.id} AND d.status = 'pending'
          ORDER BY d.created_at DESC
          LIMIT 5
        `;

        const activeRows = await sql`
          SELECT d.id, d.status, d.p1_id, d.p2_id, d.updated_at,
                 u1.username AS p1_username, u1.nickname AS p1_nickname, u1.avatar AS p1_avatar,
                 u2.username AS p2_username, u2.nickname AS p2_nickname, u2.avatar AS p2_avatar
          FROM duels d
          JOIN users u1 ON u1.id = d.p1_id
          JOIN users u2 ON u2.id = d.p2_id
          WHERE (d.p1_id = ${user.id} OR d.p2_id = ${user.id})
            AND d.status IN ('active', 'pending')
            AND d.is_match_over = FALSE
            AND d.updated_at > NOW() - INTERVAL '15 minutes'
          ORDER BY d.updated_at DESC
          LIMIT 1
        `;

        const act = activeRows[0] || null;
        let activeDuelOpp = null;
        if (act) {
          const amP1 = Number(act.p1_id) === Number(user.id);
          activeDuelOpp = amP1
            ? { username: act.p2_username, nickname: act.p2_nickname, avatar: act.p2_avatar }
            : { username: act.p1_username, nickname: act.p1_nickname, avatar: act.p1_avatar };
        }

        return res.status(200).json({
          invites: incomingRows.map((r) => ({
            id: r.id,
            modifier: r.modifier,
            createdAt: r.created_at,
            from: {
              id: r.from_id,
              username: r.from_username,
              nickname: r.from_nickname,
              avatar: r.from_avatar,
              cardsCount: Number(r.from_cards_count) || 0
            }
          })),
          activeDuelId: act ? act.id : null,
          activeDuelStatus: act ? act.status : null,
          activeDuelIsChallenger: act ? Number(act.p1_id) === Number(user.id) : false,
          activeDuelOpponent: activeDuelOpp
        });
      }

      if (!duelId) {
        return res.status(400).json({ error: 'Не указан ID дуэли' });
      }

      const bundle = await fetchDuelWithUsers(sql, duelId);
      if (!bundle) return res.status(404).json({ error: 'Дуэль не найдена' });
      const { duel, p1, p2 } = bundle;
      if (Number(duel.p1_id) !== Number(user.id) && Number(duel.p2_id) !== Number(user.id)) {
        return res.status(403).json({ error: 'Нет доступа к этой дуэли' });
      }

      const myUser = Number(duel.p1_id) === Number(user.id) ? p1 : p2;
      const extra = duel.is_match_over || duel.status === 'resolved'
        ? { myCards: Array.isArray(myUser.cards_json) ? myUser.cards_json : [] }
        : {};
      return res.status(200).json({ duel: formatDuelForUser(duel, user.id, p1, p2, extra) });
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const action = String(body.action || '');

      if (action === 'invite' || action === 'rematch') {
        let targetUsername = String(body.username || '').trim().toLowerCase().replace(/^@/, '');
        if (action === 'rematch' && !targetUsername && body.duelId) {
          const prevBundle = await fetchDuelWithUsers(sql, Number(body.duelId));
          if (!prevBundle) return res.status(404).json({ error: 'Прошлая дуэль не найдена' });
          const amP1 = Number(prevBundle.duel.p1_id) === Number(user.id);
          const amP2 = Number(prevBundle.duel.p2_id) === Number(user.id);
          if (!amP1 && !amP2) return res.status(403).json({ error: 'Нет доступа' });
          targetUsername = amP1 ? prevBundle.p2.username : prevBundle.p1.username;
        }
        if (!targetUsername) return res.status(400).json({ error: 'Укажи друга' });
        if (targetUsername === user.username) return res.status(400).json({ error: 'С собой дуэль невозможна' });

        const targets = await sql`
          SELECT id, username, nickname, avatar, cards_json, duel_locked_ids_json
          FROM users WHERE username = ${targetUsername} LIMIT 1
        `;
        const target = targets[0];
        if (!target) return res.status(404).json({ error: 'Друг не найден' });

        const rel = await sql`
          SELECT status FROM friendships
          WHERE user_id = ${user.id} AND friend_id = ${target.id} AND status = 'accepted'
          LIMIT 1
        `;
        if (rel.length === 0) {
          return res.status(403).json({ error: 'Сначала добавь игрока в друзья' });
        }

        const myUnlocked = filterUnlockedDuelCards(user.cards_json, user.duel_locked_ids_json);
        const oppUnlocked = filterUnlockedDuelCards(target.cards_json, target.duel_locked_ids_json);
        if (myUnlocked.length < 3) {
          return res.status(400).json({ error: 'Для дуэли нужно минимум 3 незащищённые карты (без 🛡)' });
        }
        if (oppUnlocked.length < 3) {
          return res.status(400).json({ error: 'У друга меньше 3 доступных карт для дуэли' });
        }

        // Отменяем прошлые незакрытые вызовы между этой парой
        await sql`
          UPDATE duels
          SET status = 'cancelled', phase = 'ended', is_match_over = TRUE, updated_at = NOW()
          WHERE status IN ('pending', 'active')
            AND ((p1_id = ${user.id} AND p2_id = ${target.id}) OR (p1_id = ${target.id} AND p2_id = ${user.id}))
        `;

        const mod = pickRandomDuelModifier();
        const modObj = DUEL_MODIFIERS.find((m) => m.id === mod);
        const created = await sql`
          INSERT INTO duels (p1_id, p2_id, status, format, phase, round_number, modifier, is_match_over)
          VALUES (${user.id}, ${target.id}, 'pending', 'three_cards', 'stake', 1, ${mod}, FALSE)
          RETURNING *
        `;
        await createNotification(sql, {
          userId: target.id,
          actorId: user.id,
          type: action === 'rematch' ? 'duel_rematch' : 'duel_invite',
          title: action === 'rematch' ? `${user.nickname} зовёт на реванш!` : `${user.nickname} зовёт в «Три карты»`,
          body: modObj ? `Правило: ${modObj.title}` : 'До 2 побед',
          meta: { duelId: created[0].id, username: user.username }
        });
        return res.status(200).json({
          duel: formatDuelForUser(created[0], user.id, user, target)
        });
      }

      if (action === 'accept') {
        const duelId = Number(body.duelId);
        if (!duelId) return res.status(400).json({ error: 'Неверный ID дуэли' });

        const preBundle = await fetchDuelWithUsers(sql, duelId);
        if (!preBundle || preBundle.duel.status !== 'pending' || Number(preBundle.duel.p2_id) !== Number(user.id)) {
          return res.status(400).json({ error: 'Приглашение уже устарело или отменено' });
        }

        const p1Unlocked = filterUnlockedDuelCards(preBundle.p1.cards_json, preBundle.p1.duel_locked_ids_json);
        const p2Unlocked = filterUnlockedDuelCards(preBundle.p2.cards_json, preBundle.p2.duel_locked_ids_json);
        if (p1Unlocked.length < 3 || p2Unlocked.length < 3) {
          return res.status(400).json({ error: 'У одного из игроков меньше 3 незащищённых карт для дуэли' });
        }

        // Раздаём обоим по 3 случайные незащищённые карты со сбалансированной суммарной силой ~600
        const p1Dealt = dealBalancedDuelHand(preBundle.p1.cards_json, 600, 3, preBundle.p1.duel_locked_ids_json);
        const p2Dealt = dealBalancedDuelHand(preBundle.p2.cards_json, 600, 3, preBundle.p2.duel_locked_ids_json);

        const updated = await sql`
          UPDATE duels
          SET status = 'active',
              format = 'three_cards',
              phase = 'stake',
              p1_hand_json = ${JSON.stringify(p1Dealt.hand)}::jsonb,
              p2_hand_json = ${JSON.stringify(p2Dealt.hand)}::jsonb,
              round_started_at = NOW(),
              updated_at = NOW()
          WHERE id = ${duelId} AND p2_id = ${user.id} AND status = 'pending'
          RETURNING *
        `;
        if (!updated[0]) {
          return res.status(400).json({ error: 'Приглашение уже устарело или отменено' });
        }
        const bundle = await fetchDuelWithUsers(sql, duelId);
        await createNotification(sql, {
          userId: bundle.duel.p1_id,
          actorId: user.id,
          type: 'duel_accept',
          title: `${user.nickname} принял(а) дуэль`,
          body: 'Выбирай ставку из 3 карт',
          meta: { duelId, username: user.username }
        });
        return res.status(200).json({
          duel: formatDuelForUser(bundle.duel, user.id, bundle.p1, bundle.p2)
        });
      }

      if (action === 'decline' || action === 'cancel') {
        const duelId = Number(body.duelId);
        if (!duelId) return res.status(400).json({ error: 'Неверный ID дуэли' });
        const nextStatus = action === 'decline' ? 'declined' : 'cancelled';
        await sql`
          UPDATE duels
          SET status = ${nextStatus}, phase = 'ended', is_match_over = TRUE, updated_at = NOW()
          WHERE id = ${duelId}
            AND (p1_id = ${user.id} OR p2_id = ${user.id})
            AND status IN ('pending', 'active', 'resolved')
            AND is_match_over = FALSE
        `;
        return res.status(200).json({ ok: true });
      }

      if (action === 'stake') {
        const duelId = Number(body.duelId);
        const cardUid = String(body.cardUid || '');
        if (!duelId || !cardUid) return res.status(400).json({ error: 'Выбери карту в ставку' });

        const initial = await fetchDuelWithUsers(sql, duelId);
        if (!initial) return res.status(404).json({ error: 'Дуэль не найдена' });
        const { duel } = initial;
        if (duel.status !== 'active' || duel.phase !== 'stake') {
          return res.status(400).json({ error: 'Фаза выбора ставки уже завершена' });
        }

        const isP1 = Number(duel.p1_id) === Number(user.id);
        const isP2 = Number(duel.p2_id) === Number(user.id);
        if (!isP1 && !isP2) return res.status(403).json({ error: 'Нет доступа' });

        const myHand = Array.isArray(isP1 ? duel.p1_hand_json : duel.p2_hand_json)
          ? (isP1 ? duel.p1_hand_json : duel.p2_hand_json)
          : [];
        const pickedCard = myHand.find((c) => String(c?.uid) === cardUid);
        if (!pickedCard) {
          return res.status(400).json({ error: 'Выбери карту из выданной руки на этот матч' });
        }

        const snapJson = JSON.stringify(pickedCard);
        const stakeRows = isP1
          ? await sql`
              UPDATE duels
              SET p1_stake_uid = ${cardUid},
                  p1_stake_json = ${snapJson}::jsonb,
                  updated_at = NOW()
              WHERE id = ${duelId} AND status = 'active' AND phase = 'stake' AND p1_id = ${user.id} AND p1_stake_uid IS NULL
              RETURNING *
            `
          : await sql`
              UPDATE duels
              SET p2_stake_uid = ${cardUid},
                  p2_stake_json = ${snapJson}::jsonb,
                  updated_at = NOW()
              WHERE id = ${duelId} AND status = 'active' AND phase = 'stake' AND p2_id = ${user.id} AND p2_stake_uid IS NULL
              RETURNING *
            `;

        if (stakeRows[0] && stakeRows[0].p1_stake_uid && stakeRows[0].p2_stake_uid) {
          // Оба выбрали ставки — открываем ставки и начинаем раунд 1
          await sql`
            UPDATE duels
            SET phase = 'round', round_started_at = NOW(), updated_at = NOW()
            WHERE id = ${duelId} AND status = 'active' AND phase = 'stake'
          `;
        }

        const finalBundle = await fetchDuelWithUsers(sql, duelId);
        return res.status(200).json({
          duel: formatDuelForUser(finalBundle.duel, user.id, finalBundle.p1, finalBundle.p2)
        });
      }

      if (action === 'commit') {
        const duelId = Number(body.duelId);
        const cardUid = String(body.cardUid || '');
        if (!duelId || !cardUid) return res.status(400).json({ error: 'Выбери карту для хода' });

        const initial = await fetchDuelWithUsers(sql, duelId);
        if (!initial) return res.status(404).json({ error: 'Дуэль не найдена' });
        const { duel } = initial;
        if (duel.status !== 'active' || duel.phase !== 'round') {
          return res.status(400).json({ error: duel.phase === 'stake' ? 'Сначала оба игрока должны выбрать ставку' : 'Раунд уже завершён или отменён' });
        }

        const isP1 = Number(duel.p1_id) === Number(user.id);
        const isP2 = Number(duel.p2_id) === Number(user.id);
        if (!isP1 && !isP2) return res.status(403).json({ error: 'Нет доступа' });

        const myHand = Array.isArray(isP1 ? duel.p1_hand_json : duel.p2_hand_json)
          ? (isP1 ? duel.p1_hand_json : duel.p2_hand_json)
          : [];
        const playedCard = myHand.find((c) => String(c?.uid) === cardUid);
        if (!playedCard) {
          return res.status(400).json({ error: 'Выбери одну из оставшихся карт в руке' });
        }
        const nextHand = myHand.filter((c) => String(c?.uid) !== cardUid);
        const nextHandJson = JSON.stringify(nextHand);
        const snapJson = JSON.stringify(playedCard);

        const commitRows = isP1
          ? await sql`
              UPDATE duels
              SET p1_card_uid = ${cardUid},
                  p1_card_json = ${snapJson}::jsonb,
                  p1_hand_json = ${nextHandJson}::jsonb,
                  updated_at = NOW()
              WHERE id = ${duelId} AND status = 'active' AND phase = 'round' AND p1_id = ${user.id} AND p1_card_uid IS NULL
              RETURNING *
            `
          : await sql`
              UPDATE duels
              SET p2_card_uid = ${cardUid},
                  p2_card_json = ${snapJson}::jsonb,
                  p2_hand_json = ${nextHandJson}::jsonb,
                  updated_at = NOW()
              WHERE id = ${duelId} AND status = 'active' AND phase = 'round' AND p2_id = ${user.id} AND p2_card_uid IS NULL
              RETURNING *
            `;

        if (!commitRows[0]) {
          const latest = await fetchDuelWithUsers(sql, duelId);
          const myLatest = Number(latest.duel.p1_id) === Number(user.id) ? latest.p1 : latest.p2;
          return res.status(200).json({
            duel: formatDuelForUser(latest.duel, user.id, latest.p1, latest.p2, {
              myCards: latest.duel.status === 'resolved' ? (Array.isArray(myLatest.cards_json) ? myLatest.cards_json : []) : undefined
            })
          });
        }

        const afterCommit = commitRows[0];

        if (afterCommit.p1_card_uid && afterCommit.p2_card_uid) {
          const lockRows = await sql`
            UPDATE duels
            SET status = 'resolving', updated_at = NOW()
            WHERE id = ${duelId} AND status = 'active' AND phase = 'round'
            RETURNING *
          `;

          if (lockRows[0]) {
            const lockedDuel = lockRows[0];
            const freshUsers = await sql`
              SELECT id, username, nickname, avatar, cards_json
              FROM users
              WHERE id IN (${lockedDuel.p1_id}, ${lockedDuel.p2_id})
            `;
            const u1 = freshUsers.find((u) => Number(u.id) === Number(lockedDuel.p1_id));
            const u2 = freshUsers.find((u) => Number(u.id) === Number(lockedDuel.p2_id));

            const resObj = resolveDuelRound(lockedDuel.p1_card_json, lockedDuel.p2_card_json, lockedDuel.modifier);
            let outcome = resObj.outcome;
            let note = resObj.note;
            let nextDraws = Number(lockedDuel.consecutive_draws || 0);
            let nextP1Hand = Array.isArray(lockedDuel.p1_hand_json) ? [...lockedDuel.p1_hand_json] : [];
            let nextP2Hand = Array.isArray(lockedDuel.p2_hand_json) ? [...lockedDuel.p2_hand_json] : [];

            if (outcome === 0) {
              // При ничьей обе сыгранные карты возвращаются в руку!
              if (lockedDuel.p1_card_json) nextP1Hand.push(lockedDuel.p1_card_json);
              if (lockedDuel.p2_card_json) nextP2Hand.push(lockedDuel.p2_card_json);
              nextDraws += 1;
              if (nextDraws >= 3) {
                outcome = Math.random() < 0.5 ? 1 : 2;
                nextDraws = 0;
                note = '3 ничьи подряд — очко разыграно случайно';
              }
            } else {
              nextDraws = 0;
            }

            let winnerId = null;
            let nextP1Score = Number(lockedDuel.p1_score || 0);
            let nextP2Score = Number(lockedDuel.p2_score || 0);
            if (outcome === 1) {
              winnerId = Number(lockedDuel.p1_id);
              nextP1Score += 1;
            } else if (outcome === 2) {
              winnerId = Number(lockedDuel.p2_id);
              nextP2Score += 1;
            }

            const isMatchOver = nextP1Score >= 2 || nextP2Score >= 2;
            const matchWinnerId = isMatchOver ? (nextP1Score >= 2 ? Number(lockedDuel.p1_id) : Number(lockedDuel.p2_id)) : null;
            const matchLoserId = matchWinnerId
              ? (matchWinnerId === Number(lockedDuel.p1_id) ? Number(lockedDuel.p2_id) : Number(lockedDuel.p1_id))
              : null;

            const txQueries = [];
            let stakeTransferred = Boolean(lockedDuel.stake_transferred);
            if (isMatchOver && matchWinnerId && matchLoserId) {
              const xfer = buildStakeTransferQueries(sql, lockedDuel, matchWinnerId, matchLoserId, u1, u2);
              txQueries.push(...xfer.queries);
              if (xfer.transferred) stakeTransferred = true;
            }

            const nextPhase = isMatchOver ? 'ended' : 'round';
            txQueries.push(sql`
              UPDATE duels
              SET status = 'resolved',
                  phase = ${nextPhase},
                  is_match_over = ${isMatchOver},
                  p1_power = ${resObj.p1Power},
                  p2_power = ${resObj.p2Power},
                  winner_id = ${winnerId},
                  match_winner_id = ${matchWinnerId},
                  p1_score = ${nextP1Score},
                  p2_score = ${nextP2Score},
                  p1_hand_json = ${JSON.stringify(nextP1Hand)}::jsonb,
                  p2_hand_json = ${JSON.stringify(nextP2Hand)}::jsonb,
                  consecutive_draws = ${nextDraws},
                  stake_transferred = ${stakeTransferred},
                  result_note = ${note},
                  updated_at = NOW()
              WHERE id = ${duelId}
            `);

            await sql.transaction(txQueries);
          }
        }

        const finalBundle = await fetchDuelWithUsers(sql, duelId);
        const myFinal = Number(finalBundle.duel.p1_id) === Number(user.id) ? finalBundle.p1 : finalBundle.p2;
        const extra = finalBundle.duel.status === 'resolved'
          ? { myCards: Array.isArray(myFinal.cards_json) ? myFinal.cards_json : [] }
          : {};
        return res.status(200).json({
          duel: formatDuelForUser(finalBundle.duel, user.id, finalBundle.p1, finalBundle.p2, extra)
        });
      }

      if (action === 'next_round') {
        const duelId = Number(body.duelId);
        if (!duelId) return res.status(400).json({ error: 'Неверный ID дуэли' });

        const bundle = await fetchDuelWithUsers(sql, duelId);
        if (!bundle) return res.status(404).json({ error: 'Дуэль не найдена' });
        const { duel } = bundle;
        if (Number(duel.p1_id) !== Number(user.id) && Number(duel.p2_id) !== Number(user.id)) {
          return res.status(403).json({ error: 'Нет доступа' });
        }
        if (duel.is_match_over || duel.phase === 'ended' || Number(duel.p1_score || 0) >= 2 || Number(duel.p2_score || 0) >= 2) {
          return res.status(400).json({ error: 'Матч уже завершён' });
        }

        // Правило матча НЕ меняем между раундами!
        await sql`
          UPDATE duels
          SET status = 'active',
              phase = 'round',
              round_number = round_number + 1,
              p1_card_uid = NULL,
              p2_card_uid = NULL,
              p1_card_json = NULL,
              p2_card_json = NULL,
              p1_power = NULL,
              p2_power = NULL,
              winner_id = NULL,
              result_note = NULL,
              round_started_at = NOW(),
              updated_at = NOW()
          WHERE id = ${duelId} AND status = 'resolved' AND is_match_over = FALSE
        `;

        const updatedBundle = await fetchDuelWithUsers(sql, duelId);
        return res.status(200).json({
          duel: formatDuelForUser(updatedBundle.duel, user.id, updatedBundle.p1, updatedBundle.p2)
        });
      }

      if (action === 'surrender' || action === 'timeout') {
        const duelId = Number(body.duelId);
        if (!duelId) return res.status(400).json({ error: 'Неверный ID дуэли' });
        const bundle = await fetchDuelWithUsers(sql, duelId);
        if (!bundle) return res.status(404).json({ error: 'Дуэль не найдена' });
        const { duel, p1, p2 } = bundle;
        const isP1 = Number(duel.p1_id) === Number(user.id);
        const isP2 = Number(duel.p2_id) === Number(user.id);
        if (!isP1 && !isP2) return res.status(403).json({ error: 'Нет доступа' });

        if (duel.is_match_over || (duel.status !== 'active' && duel.status !== 'resolved')) {
          return res.status(200).json({ duel: formatDuelForUser(duel, user.id, p1, p2) });
        }

        if (action === 'surrender') {
          // Сдача сразу завершает весь матч и отдаёт ставку сдавшегося сопернику
          const winnerId = isP1 ? Number(duel.p2_id) : Number(duel.p1_id);
          const loserId = Number(user.id);
          const note = `${user.nickname} сдался`;
          const xfer = buildStakeTransferQueries(sql, duel, winnerId, loserId, p1, p2);
          const txQueries = [
            ...xfer.queries,
            sql`
              UPDATE duels
              SET status = 'resolved',
                  phase = 'ended',
                  is_match_over = TRUE,
                  winner_id = ${winnerId},
                  match_winner_id = ${winnerId},
                  stake_transferred = ${Boolean(duel.stake_transferred || xfer.transferred)},
                  result_note = ${note},
                  updated_at = NOW()
              WHERE id = ${duelId} AND is_match_over = FALSE
            `
          ];
          await sql.transaction(txQueries);
          const b2 = await fetchDuelWithUsers(sql, duelId);
          const myB2 = Number(b2.duel.p1_id) === Number(user.id) ? b2.p1 : b2.p2;
          return res.status(200).json({
            duel: formatDuelForUser(b2.duel, user.id, b2.p1, b2.p2, {
              myCards: Array.isArray(myB2.cards_json) ? myB2.cards_json : []
            })
          });
        }

        // Таймаут (только из active)
        if (duel.status !== 'active') {
          return res.status(200).json({ duel: formatDuelForUser(duel, user.id, p1, p2) });
        }
        const startedMs = new Date(duel.round_started_at || duel.updated_at).getTime();
        if (Date.now() - startedMs < 43000) {
          return res.status(400).json({ error: 'Время хода ещё не вышло' });
        }

        if (duel.phase === 'stake') {
          // Если время выбора ставки вышло — отменяем матч без передачи карт
          await sql`
            UPDATE duels
            SET status = 'cancelled',
                phase = 'ended',
                is_match_over = TRUE,
                result_note = 'Время выбора ставки вышло — матч отменён',
                updated_at = NOW()
            WHERE id = ${duelId} AND status = 'active' AND phase = 'stake'
          `;
          const b2 = await fetchDuelWithUsers(sql, duelId);
          return res.status(200).json({ duel: formatDuelForUser(b2.duel, user.id, b2.p1, b2.p2) });
        }

        const p1Committed = Boolean(duel.p1_card_uid);
        const p2Committed = Boolean(duel.p2_card_uid);
        if (!p1Committed && !p2Committed) {
          await sql`
            UPDATE duels
            SET status = 'cancelled',
                phase = 'ended',
                is_match_over = TRUE,
                result_note = 'Никто не сходил — матч отменён',
                updated_at = NOW()
            WHERE id = ${duelId} AND status = 'active'
          `;
          const b2 = await fetchDuelWithUsers(sql, duelId);
          return res.status(200).json({ duel: formatDuelForUser(b2.duel, user.id, b2.p1, b2.p2) });
        }

        // Раунд выигрывает ТОТ, кто сделал ход (никогда не даём очко тому, кто не ставил карту!)
        const winnerId = p1Committed ? Number(duel.p1_id) : Number(duel.p2_id);
        const loserId = p1Committed ? Number(duel.p2_id) : Number(duel.p1_id);
        const nextP1Score = Number(duel.p1_score || 0) + (p1Committed ? 1 : 0);
        const nextP2Score = Number(duel.p2_score || 0) + (p2Committed ? 1 : 0);
        const isMatchOver = nextP1Score >= 2 || nextP2Score >= 2;
        const matchWinnerId = isMatchOver ? winnerId : null;

        const txQueries = [];
        let stakeTransferred = Boolean(duel.stake_transferred);
        if (isMatchOver) {
          const xfer = buildStakeTransferQueries(sql, duel, winnerId, loserId, p1, p2);
          txQueries.push(...xfer.queries);
          if (xfer.transferred) stakeTransferred = true;
        }
        txQueries.push(sql`
          UPDATE duels
          SET status = 'resolved',
              phase = ${isMatchOver ? 'ended' : 'round'},
              is_match_over = ${isMatchOver},
              winner_id = ${winnerId},
              match_winner_id = ${matchWinnerId},
              p1_score = ${nextP1Score},
              p2_score = ${nextP2Score},
              stake_transferred = ${stakeTransferred},
              result_note = 'Победа в раунде по таймеру',
              updated_at = NOW()
          WHERE id = ${duelId} AND status = 'active'
        `);

        await sql.transaction(txQueries);
        const b2 = await fetchDuelWithUsers(sql, duelId);
        const myB2 = Number(b2.duel.p1_id) === Number(user.id) ? b2.p1 : b2.p2;
        return res.status(200).json({
          duel: formatDuelForUser(b2.duel, user.id, b2.p1, b2.p2, {
            myCards: Array.isArray(myB2.cards_json) ? myB2.cards_json : []
          })
        });
      }

      return res.status(400).json({ error: 'Неизвестное действие' });
    }

    return res.status(405).json({ error: 'Метод не поддерживается' });
  } catch (err) {
    console.error('duel api error:', err);
    return res.status(500).json({ error: 'Ошибка сервера дуэли' });
  }
}
