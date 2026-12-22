import {
  ensureSchema,
  getSql,
  getAuthUser,
  readJsonBody,
  pickRandomDuelModifier,
  resolveDuelRound,
  dealBalancedDuelHand,
  computeCardBasePower,
  DUEL_MODIFIERS,
  DUEL_CARD_COOLDOWN_MS,
  getActiveDuelCooldowns,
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
  const myCooldownUid = isP1 ? (duel.p1_cooldown_uid || null) : (duel.p2_cooldown_uid || null);
  const rawHand = isP1 ? duel.p1_hand_json : duel.p2_hand_json;
  const myHand = Array.isArray(rawHand) ? rawHand : null;
  const myHandPower = myHand ? myHand.reduce((acc, c) => acc + computeCardBasePower(c, 'classic').power, 0) : null;
  const isResolved = duel.status === 'resolved';
  const roundNum = Number(duel.round_number) || 1;
  const maxRounds = 5;
  const isMatchOver = isResolved && (roundNum >= maxRounds || (myHand && myHand.length === 0));

  return {
    id: duel.id,
    status: duel.status,
    roundNumber: roundNum,
    maxRounds,
    isMatchOver,
    myHand,
    myHandPower,
    modifier: duel.modifier || 'classic',
    isChallenger: isP1,
    myScore,
    oppScore,
    myComebackBonus: oppScore - myScore >= 2 ? 85 : 0,
    oppComebackBonus: myScore - oppScore >= 2 ? 85 : 0,
    myCooldownUid,
    myCooldowns: getActiveDuelCooldowns(myUser.duel_cooldowns_json),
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
    iWon: isResolved && duel.winner_id ? Number(duel.winner_id) === Number(viewerId) : false,
    isDraw: isResolved && !duel.winner_id,
    resultNote: isResolved ? (duel.result_note || '') : '',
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
    SELECT id, username, nickname, avatar, cards_json, duel_cooldowns_json, duel_locked_ids_json
    FROM users
    WHERE id IN (${duel.p1_id}, ${duel.p2_id})
  `;
  const p1 = users.find((u) => Number(u.id) === Number(duel.p1_id));
  const p2 = users.find((u) => Number(u.id) === Number(duel.p2_id));
  if (!p1 || !p2) return null;
  return { duel, p1, p2 };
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
      SET status = 'cancelled', updated_at = NOW()
      WHERE status = 'pending' AND updated_at < NOW() - INTERVAL '5 minutes'
    `;

    if (req.method === 'GET') {
      const mode = req.query?.mode ? String(req.query.mode) : '';
      const duelId = req.query?.id ? Number(req.query.id) : 0;

      if (mode === 'stats') {
        const [duelRows, userRows] = await Promise.all([
          sql`
            SELECT p1_id, p2_id, p1_score, p2_score, winner_id, status, updated_at
            FROM duels
            WHERE (p1_score > 0 OR p2_score > 0)
            ORDER BY updated_at DESC
            LIMIT 500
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
            statsByUser.set(id, { wins: 0, losses: 0, streak: 0, streakBroken: false });
          }
          return statsByUser.get(id);
        };

        const h2h = {};
        const meId = Number(user.id);

        for (const d of duelRows) {
          const p1 = Number(d.p1_id);
          const p2 = Number(d.p2_id);
          const s1 = Number(d.p1_score || 0);
          const s2 = Number(d.p2_score || 0);
          const st1 = getStat(p1);
          const st2 = getStat(p2);
          st1.wins += s1;
          st1.losses += s2;
          st2.wins += s2;
          st2.losses += s1;

          const wId = d.winner_id ? Number(d.winner_id) : (s1 > s2 ? p1 : (s2 > s1 ? p2 : 0));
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
            const myS = p1 === meId ? s1 : s2;
            const oppS = p1 === meId ? s2 : s1;
            if (!h2h[oppId]) h2h[oppId] = { myWins: 0, oppWins: 0 };
            h2h[oppId].myWins += myS;
            h2h[oppId].oppWins += oppS;
          }
        }

        const myStat = statsByUser.get(meId) || { wins: 0, losses: 0, streak: 0 };
        const myTotal = myStat.wins + myStat.losses;
        const myStats = {
          wins: myStat.wins,
          losses: myStat.losses,
          winrate: myTotal > 0 ? Math.round((myStat.wins / myTotal) * 100) : 0,
          streak: myStat.streak,
          cardsWon: myStat.wins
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
      const extra = duel.status === 'resolved'
        ? { myCards: Array.isArray(myUser.cards_json) ? myUser.cards_json : [] }
        : {};
      return res.status(200).json({ duel: formatDuelForUser(duel, user.id, p1, p2, extra) });
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const action = String(body.action || '');

      if (action === 'invite') {
        const targetUsername = String(body.username || '').trim().toLowerCase().replace(/^@/, '');
        if (!targetUsername) return res.status(400).json({ error: 'Укажи друга' });
        if (targetUsername === user.username) return res.status(400).json({ error: 'С собой дуэль невозможна' });

        const targets = await sql`
          SELECT id, username, nickname, avatar, cards_json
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

        const myCards = Array.isArray(user.cards_json) ? user.cards_json : [];
        const oppCards = Array.isArray(target.cards_json) ? target.cards_json : [];
        if (myCards.length < 1) {
          return res.status(400).json({ error: 'У тебя нет карт для ставки' });
        }
        if (oppCards.length < 1) {
          return res.status(400).json({ error: 'У друга пока нет карт для дуэли' });
        }

        // Отменяем прошлые незакрытые вызовы между этой парой
        await sql`
          UPDATE duels
          SET status = 'cancelled', updated_at = NOW()
          WHERE status IN ('pending', 'active')
            AND ((p1_id = ${user.id} AND p2_id = ${target.id}) OR (p1_id = ${target.id} AND p2_id = ${user.id}))
        `;

        const mod = pickRandomDuelModifier();
        const modObj = DUEL_MODIFIERS.find((m) => m.id === mod);
        const created = await sql`
          INSERT INTO duels (p1_id, p2_id, status, round_number, modifier)
          VALUES (${user.id}, ${target.id}, 'pending', 1, ${mod})
          RETURNING *
        `;
        await createNotification(sql, {
          userId: target.id,
          actorId: user.id,
          type: 'duel_invite',
          title: `${user.nickname} зовёт на дуэль`,
          body: modObj ? `Правило: ${modObj.title}` : 'Раунд 1',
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

        // Раздаём обоим игрокам по 5 случайных карт из коллекции (кроме защищённых от дуэли) со сбалансированной силой ~1000
        const p1Dealt = dealBalancedDuelHand(preBundle.p1.cards_json, 1000, 5, preBundle.p1.duel_locked_ids_json);
        const p2Dealt = dealBalancedDuelHand(preBundle.p2.cards_json, 1000, 5, preBundle.p2.duel_locked_ids_json);

        const updated = await sql`
          UPDATE duels
          SET status = 'active',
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
          body: 'Выбирай карту для раунда 1',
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
          SET status = ${nextStatus}, updated_at = NOW()
          WHERE id = ${duelId}
            AND (p1_id = ${user.id} OR p2_id = ${user.id})
            AND status IN ('pending', 'active', 'resolved')
        `;
        return res.status(200).json({ ok: true });
      }

      if (action === 'commit') {
        const duelId = Number(body.duelId);
        const cardUid = String(body.cardUid || '');
        if (!duelId || !cardUid) return res.status(400).json({ error: 'Выбери карту для ставки' });

        const initial = await fetchDuelWithUsers(sql, duelId);
        if (!initial) return res.status(404).json({ error: 'Дуэль не найдена' });
        const { duel } = initial;
        if (duel.status !== 'active') {
          return res.status(400).json({ error: 'Раунд уже завершён или отменён' });
        }

        const isP1 = Number(duel.p1_id) === Number(user.id);
        const isP2 = Number(duel.p2_id) === Number(user.id);
        if (!isP1 && !isP2) return res.status(403).json({ error: 'Нет доступа' });

        const myUser = isP1 ? initial.p1 : initial.p2;
        const myCards = Array.isArray(myUser.cards_json) ? myUser.cards_json : [];
        const ownedCard = myCards.find((c) => String(c?.uid) === cardUid);
        if (!ownedCard) {
          return res.status(400).json({ error: 'Эта карта больше не в твоей коллекции' });
        }

        const myCooldownUid = isP1 ? duel.p1_cooldown_uid : duel.p2_cooldown_uid;
        if (myCards.length > 1 && myCooldownUid && String(myCooldownUid) === cardUid) {
          return res.status(400).json({ error: 'Эта карта отдыхает 1 раунд после прошлой игры' });
        }
        const myTimeCooldowns = getActiveDuelCooldowns(myUser.duel_cooldowns_json);
        if (myCards.length > 1 && myTimeCooldowns[cardUid] && myTimeCooldowns[cardUid] > Date.now()) {
          const leftSec = Math.ceil((myTimeCooldowns[cardUid] - Date.now()) / 1000);
          const m = Math.floor(leftSec / 60);
          const s = leftSec % 60;
          return res.status(400).json({ error: `Карта на КД ещё ${m}:${String(s).padStart(2, '0')}` });
        }

        const myDealtHand = Array.isArray(isP1 ? duel.p1_hand_json : duel.p2_hand_json)
          ? (isP1 ? duel.p1_hand_json : duel.p2_hand_json)
          : null;
        if (myDealtHand && !myDealtHand.some((c) => String(c?.uid) === cardUid)) {
          return res.status(400).json({ error: 'Выбери одну из 5 выданных карт на этот матч' });
        }
        const nextHand = myDealtHand ? myDealtHand.filter((c) => String(c?.uid) !== cardUid) : null;
        const nextHandJson = nextHand ? JSON.stringify(nextHand) : null;

        const snapJson = JSON.stringify(ownedCard);
        const commitRows = isP1
          ? await sql`
              UPDATE duels
              SET p1_card_uid = ${cardUid},
                  p1_card_json = ${snapJson}::jsonb,
                  p1_hand_json = COALESCE(${nextHandJson}::jsonb, p1_hand_json),
                  updated_at = NOW()
              WHERE id = ${duelId} AND status = 'active' AND p1_id = ${user.id} AND p1_card_uid IS NULL
              RETURNING *
            `
          : await sql`
              UPDATE duels
              SET p2_card_uid = ${cardUid},
                  p2_card_json = ${snapJson}::jsonb,
                  p2_hand_json = COALESCE(${nextHandJson}::jsonb, p2_hand_json),
                  updated_at = NOW()
              WHERE id = ${duelId} AND status = 'active' AND p2_id = ${user.id} AND p2_card_uid IS NULL
              RETURNING *
            `;

        if (!commitRows[0]) {
          // Возможно игрок уже поставил карту ранее — просто вернём актуальное состояние
          const latest = await fetchDuelWithUsers(sql, duelId);
          const myLatest = Number(latest.duel.p1_id) === Number(user.id) ? latest.p1 : latest.p2;
          return res.status(200).json({
            duel: formatDuelForUser(latest.duel, user.id, latest.p1, latest.p2, {
              myCards: latest.duel.status === 'resolved' ? (Array.isArray(myLatest.cards_json) ? myLatest.cards_json : []) : undefined
            })
          });
        }

        const afterCommit = commitRows[0];

        // Если оба поставили карты — атомарно захватываем разрешение раунда (status active -> resolving)
        if (afterCommit.p1_card_uid && afterCommit.p2_card_uid) {
          const lockRows = await sql`
            UPDATE duels
            SET status = 'resolving', updated_at = NOW()
            WHERE id = ${duelId} AND status = 'active'
            RETURNING *
          `;

          if (lockRows[0]) {
            const lockedDuel = lockRows[0];
            const freshUsers = await sql`
              SELECT id, username, nickname, avatar, cards_json, duel_cooldowns_json
              FROM users
              WHERE id IN (${lockedDuel.p1_id}, ${lockedDuel.p2_id})
            `;
            const u1 = freshUsers.find((u) => Number(u.id) === Number(lockedDuel.p1_id));
            const u2 = freshUsers.find((u) => Number(u.id) === Number(lockedDuel.p2_id));
            const c1List = Array.isArray(u1?.cards_json) ? [...u1.cards_json] : [];
            const c2List = Array.isArray(u2?.cards_json) ? [...u2.cards_json] : [];

            const p1ScoreCur = Number(lockedDuel.p1_score || 0);
            const p2ScoreCur = Number(lockedDuel.p2_score || 0);
            const p1Extra = p2ScoreCur - p1ScoreCur >= 2 ? 85 : 0;
            const p2Extra = p1ScoreCur - p2ScoreCur >= 2 ? 85 : 0;
            const resObj = resolveDuelRound(lockedDuel.p1_card_json, lockedDuel.p2_card_json, lockedDuel.modifier, { p1Extra, p2Extra });
            let winnerId = null;
            let nextP1Score = Number(lockedDuel.p1_score || 0);
            let nextP2Score = Number(lockedDuel.p2_score || 0);

            const txQueries = [];
            const cd1 = getActiveDuelCooldowns(u1?.duel_cooldowns_json);
            const cd2 = getActiveDuelCooldowns(u2?.duel_cooldowns_json);
            const nextExp = Date.now() + DUEL_CARD_COOLDOWN_MS;
            if (c1List.length > 1 && lockedDuel.p1_card_uid && resObj.outcome !== 2) {
              cd1[String(lockedDuel.p1_card_uid)] = nextExp;
            }
            if (c2List.length > 1 && lockedDuel.p2_card_uid && resObj.outcome !== 1) {
              cd2[String(lockedDuel.p2_card_uid)] = nextExp;
            }
            txQueries.push(sql`UPDATE users SET duel_cooldowns_json = ${JSON.stringify(cd1)}::jsonb WHERE id = ${lockedDuel.p1_id}`);
            txQueries.push(sql`UPDATE users SET duel_cooldowns_json = ${JSON.stringify(cd2)}::jsonb WHERE id = ${lockedDuel.p2_id}`);
            if (resObj.outcome === 1) {
              winnerId = Number(lockedDuel.p1_id);
              nextP1Score += 1;
              const idx = c2List.findIndex((c) => String(c?.uid) === String(lockedDuel.p2_card_uid));
              if (idx !== -1) {
                const [stolen] = c2List.splice(idx, 1);
                c1List.unshift({ ...stolen, uid: Date.now() + Math.random() });
                txQueries.push(sql`UPDATE users SET cards_json = ${JSON.stringify(c2List)}::jsonb WHERE id = ${lockedDuel.p2_id}`);
                txQueries.push(sql`UPDATE users SET cards_json = ${JSON.stringify(c1List)}::jsonb WHERE id = ${lockedDuel.p1_id}`);
              }
            } else if (resObj.outcome === 2) {
              winnerId = Number(lockedDuel.p2_id);
              nextP2Score += 1;
              const idx = c1List.findIndex((c) => String(c?.uid) === String(lockedDuel.p1_card_uid));
              if (idx !== -1) {
                const [stolen] = c1List.splice(idx, 1);
                c2List.unshift({ ...stolen, uid: Date.now() + Math.random() });
                txQueries.push(sql`UPDATE users SET cards_json = ${JSON.stringify(c1List)}::jsonb WHERE id = ${lockedDuel.p1_id}`);
                txQueries.push(sql`UPDATE users SET cards_json = ${JSON.stringify(c2List)}::jsonb WHERE id = ${lockedDuel.p2_id}`);
              }
            }

            txQueries.push(sql`
              UPDATE duels
              SET status = 'resolved',
                  p1_power = ${resObj.p1Power},
                  p2_power = ${resObj.p2Power},
                  winner_id = ${winnerId},
                  p1_score = ${nextP1Score},
                  p2_score = ${nextP2Score},
                  result_note = ${resObj.note},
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

      if (action === 'rematch') {
        const duelId = Number(body.duelId);
        if (!duelId) return res.status(400).json({ error: 'Неверный ID дуэли' });

        const bundle = await fetchDuelWithUsers(sql, duelId);
        if (!bundle) return res.status(404).json({ error: 'Дуэль не найдена' });
        const { duel, p1, p2 } = bundle;
        if (Number(duel.p1_id) !== Number(user.id) && Number(duel.p2_id) !== Number(user.id)) {
          return res.status(403).json({ error: 'Нет доступа' });
        }

        const p1Cards = Array.isArray(p1.cards_json) ? p1.cards_json : [];
        const p2Cards = Array.isArray(p2.cards_json) ? p2.cards_json : [];
        if (p1Cards.length < 1 || p2Cards.length < 1) {
          return res.status(400).json({ error: 'У одного из игроков закончились все карты!' });
        }

        if (Number(duel.round_number) >= 5) {
          return res.status(400).json({ error: 'Матч из 5 раундов уже завершён' });
        }
        const p1Rem = Array.isArray(duel.p1_hand_json) ? duel.p1_hand_json.length : 1;
        const p2Rem = Array.isArray(duel.p2_hand_json) ? duel.p2_hand_json.length : 1;
        if (p1Rem === 0 || p2Rem === 0) {
          return res.status(400).json({ error: 'Карты на матч закончились — дуэль завершена' });
        }

        const nextMod = pickRandomDuelModifier();
        await sql`
          UPDATE duels
          SET status = 'active',
              round_number = round_number + 1,
              modifier = ${nextMod},
              p1_cooldown_uid = p1_card_uid,
              p2_cooldown_uid = p2_card_uid,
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
          WHERE id = ${duelId} AND status = 'resolved'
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

        if (duel.status !== 'active') {
          return res.status(200).json({ duel: formatDuelForUser(duel, user.id, p1, p2) });
        }

        if (action === 'timeout') {
          const startedMs = new Date(duel.round_started_at || duel.updated_at).getTime();
          if (Date.now() - startedMs < 43000) {
            return res.status(400).json({ error: 'Время хода ещё не вышло' });
          }
          const myCommitted = isP1 ? Boolean(duel.p1_card_uid) : Boolean(duel.p2_card_uid);
          const oppCommitted = isP1 ? Boolean(duel.p2_card_uid) : Boolean(duel.p1_card_uid);
          if (!myCommitted && !oppCommitted) {
            await sql`UPDATE duels SET status = 'cancelled', updated_at = NOW() WHERE id = ${duelId}`;
            const b2 = await fetchDuelWithUsers(sql, duelId);
            return res.status(200).json({ duel: formatDuelForUser(b2.duel, user.id, b2.p1, b2.p2) });
          }
        }

        // Побеждает тот, кто НЕ сдался (или кто сходил при таймауте)
        const winnerId = action === 'surrender'
          ? (isP1 ? Number(duel.p2_id) : Number(duel.p1_id))
          : Number(user.id);
        const loserId = winnerId === Number(duel.p1_id) ? Number(duel.p2_id) : Number(duel.p1_id);
        const nextP1Score = Number(duel.p1_score || 0) + (winnerId === Number(duel.p1_id) ? 1 : 0);
        const nextP2Score = Number(duel.p2_score || 0) + (winnerId === Number(duel.p2_id) ? 1 : 0);
        const note = action === 'surrender' ? `${user.nickname} сдался` : 'Победа по таймеру';

        await sql`
          UPDATE duels
          SET status = 'resolved',
              winner_id = ${winnerId},
              p1_score = ${nextP1Score},
              p2_score = ${nextP2Score},
              result_note = ${note},
              updated_at = NOW()
          WHERE id = ${duelId} AND status = 'active'
        `;
        const b2 = await fetchDuelWithUsers(sql, duelId);
        return res.status(200).json({ duel: formatDuelForUser(b2.duel, user.id, b2.p1, b2.p2) });
      }

      return res.status(400).json({ error: 'Неизвестное действие' });
    }

    return res.status(405).json({ error: 'Метод не поддерживается' });
  } catch (err) {
    console.error('duel api error:', err);
    return res.status(500).json({ error: 'Ошибка сервера дуэли' });
  }
}
