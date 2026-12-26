import { randomUUID } from 'node:crypto';
import {
  ensureSchema,
  getSql,
  getAuthUser,
  getAuthUserLight,
  readJsonBody,
  pickRandomDuelModifier,
  resolveDuelRound,
  filterUnlockedDuelCards,
  dealBalancedDuelHand,
  computeCardBasePower,
  DUEL_MODIFIERS,
  createNotification
} from './_lib/db.js';

function formatDuelForUser(duel, viewerId, p1User, p2User) {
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
    ...(isResolved || isMatchOver ? {
      myCards: Array.isArray(myUser.cards_json) ? myUser.cards_json : [],
      myProgressVersion: Number(myUser.progress_version) || 0
    } : {})
  };
}

async function fetchDuelWithUsers(sql, duelId) {
  const rows = await sql`SELECT * FROM duels WHERE id = ${duelId} LIMIT 1`;
  const duel = rows[0];
  if (!duel) return null;
  const users = await sql`
    SELECT id, username, nickname, avatar, cards_json, duel_locked_ids_json, progress_version
    FROM users
    WHERE id IN (${duel.p1_id}, ${duel.p2_id})
  `;
  const p1 = users.find((u) => Number(u.id) === Number(duel.p1_id));
  const p2 = users.find((u) => Number(u.id) === Number(duel.p2_id));
  if (!p1 || !p2) return null;
  return { duel, p1, p2 };
}

async function settleDuel(sql, duel, {
  winnerId = null, matchWinnerId = null,
  p1Score = duel.p1_score, p2Score = duel.p2_score,
  p1Power = duel.p1_power, p2Power = duel.p2_power,
  p1Hand = duel.p1_hand_json, p2Hand = duel.p2_hand_json,
  draws = duel.consecutive_draws, note
}) {
  const loserIsP1 = matchWinnerId === Number(duel.p2_id);
  const loserId = matchWinnerId === null ? null : Number(loserIsP1 ? duel.p1_id : duel.p2_id);
  const stakeUid = loserId === null || duel.stake_transferred ? null
    : loserIsP1 ? duel.p1_stake_uid : duel.p2_stake_uid;
  const phase = matchWinnerId ? 'ended' : 'round';
  return sql`
    WITH players AS MATERIALIZED (
      SELECT id, cards_json FROM users
      WHERE id IN (${matchWinnerId}, ${loserId}) AND ${stakeUid}::text IS NOT NULL
      ORDER BY id FOR NO KEY UPDATE
    ), stake AS (
      SELECT c.card, (c.pos - 1)::int AS card_index
      FROM players p
      CROSS JOIN LATERAL jsonb_array_elements(p.cards_json) WITH ORDINALITY c(card, pos)
      WHERE p.id = ${loserId} AND c.card->>'uid' = ${stakeUid}
        AND EXISTS (SELECT 1 FROM players WHERE id = ${matchWinnerId})
      ORDER BY c.pos LIMIT 1
    ), resolved AS (
      UPDATE duels
      SET status = 'resolved', phase = ${phase}, is_match_over = ${Boolean(matchWinnerId)},
          winner_id = ${winnerId}, match_winner_id = ${matchWinnerId},
          p1_score = ${p1Score}, p2_score = ${p2Score}, p1_power = ${p1Power}, p2_power = ${p2Power},
          p1_hand_json = ${JSON.stringify(p1Hand)}::jsonb, p2_hand_json = ${JSON.stringify(p2Hand)}::jsonb,
          consecutive_draws = ${draws},
          stake_transferred = stake_transferred OR EXISTS (SELECT 1 FROM stake),
          result_note = ${note}, updated_at = NOW()
      WHERE id = ${duel.id} AND NOT is_match_over
        AND status = ${duel.status} AND phase = ${duel.phase} AND round_number = ${duel.round_number}
        AND p1_card_uid IS NOT DISTINCT FROM ${duel.p1_card_uid}::text
        AND p2_card_uid IS NOT DISTINCT FROM ${duel.p2_card_uid}::text
        AND p1_stake_uid IS NOT DISTINCT FROM ${duel.p1_stake_uid}::text
        AND p2_stake_uid IS NOT DISTINCT FROM ${duel.p2_stake_uid}::text
      RETURNING id
    ), moved AS (
      UPDATE users u
      SET cards_json = CASE WHEN u.id = ${loserId} THEN u.cards_json - s.card_index
              ELSE jsonb_build_array(s.card || jsonb_build_object('uid', ${randomUUID()}::text)) || u.cards_json END,
          progress_version = u.progress_version + 1
      FROM stake s CROSS JOIN resolved
      WHERE u.id IN (${matchWinnerId}, ${loserId})
    )
    SELECT id FROM resolved
  `;
}

async function resolveCommittedRound(sql, duel) {
  const result = resolveDuelRound(duel.p1_card_json, duel.p2_card_json, duel.modifier);
  let { outcome, note } = result;
  let draws = 0;
  const p1Hand = [...(duel.p1_hand_json || [])];
  const p2Hand = [...(duel.p2_hand_json || [])];
  if (outcome === 0) {
    p1Hand.push(duel.p1_card_json);
    p2Hand.push(duel.p2_card_json);
    draws = Number(duel.consecutive_draws || 0) + 1;
    if (draws >= 3) {
      outcome = Math.random() < 0.5 ? 1 : 2;
      draws = 0;
      note = '3 ничьи подряд — очко разыграно случайно';
    }
  }
  const p1Score = Number(duel.p1_score || 0) + Number(outcome === 1);
  const p2Score = Number(duel.p2_score || 0) + Number(outcome === 2);
  const winnerId = outcome === 1 ? Number(duel.p1_id) : outcome === 2 ? Number(duel.p2_id) : null;
  return settleDuel(sql, duel, {
    winnerId, matchWinnerId: p1Score >= 2 || p2Score >= 2 ? winnerId : null,
    p1Score, p2Score, p1Power: result.p1Power, p2Power: result.p2Power, p1Hand, p2Hand, draws, note
  });
}

async function advanceDuelIfReady(sql, bundle) {
  const { duel } = bundle;
  if (duel.is_match_over) return bundle;
  if (duel.phase === 'stake' && duel.status === 'active' && duel.p1_stake_uid && duel.p2_stake_uid) {
    await sql`
      UPDATE duels SET phase = 'round', round_started_at = NOW(), updated_at = NOW()
      WHERE id = ${duel.id} AND status = 'active' AND phase = 'stake' AND NOT is_match_over
    `;
  } else if (duel.phase === 'round' && ['active', 'resolving'].includes(duel.status)
      && duel.p1_card_uid && duel.p2_card_uid) {
    await resolveCommittedRound(sql, duel);
  } else {
    return bundle;
  }
  return fetchDuelWithUsers(sql, duel.id);
}

let _lastDuelCleanupAt = 0;
const DUEL_CLEANUP_INTERVAL_MS = 30_000;

export default async function handler(req, res) {
  try {
    await ensureSchema();
    const user = req.method === 'GET' ? await getAuthUserLight(req) : await getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Нужно войти в профиль' });

    const sql = getSql();

    // Чистим протухшие приглашения и зависшие матчи не чаще раза в 30с на инстанс (вместо каждого 1.2s поллинга)
    const nowMs = Date.now();
    if (req.method === 'POST' || nowMs - _lastDuelCleanupAt >= DUEL_CLEANUP_INTERVAL_MS) {
      _lastDuelCleanupAt = nowMs;
      await Promise.all([
        sql`
          UPDATE duels
          SET status = 'cancelled', phase = 'ended', is_match_over = TRUE, updated_at = NOW()
          WHERE status = 'pending' AND updated_at < NOW() - INTERVAL '5 minutes'
        `,
        sql`
          UPDATE duels
          SET status = 'cancelled', phase = 'ended', is_match_over = TRUE, updated_at = NOW(),
              result_note = 'Матч отменён из-за неактивности'
          WHERE NOT is_match_over AND status IN ('active', 'resolved')
            AND updated_at < NOW() - INTERVAL '15 minutes'
            AND (phase <> 'round' OR p1_card_uid IS NULL OR p2_card_uid IS NULL OR status = 'resolved')
        `
      ]);
    }

    if (req.method === 'GET') {
      const mode = req.query?.mode ? String(req.query.mode) : '';
      const rawId = req.query?.id ? Number(req.query.id) : 0;
      const duelId = Number.isInteger(rawId) && rawId > 0 ? rawId : 0;

      if (mode === 'stats') {
        res.setHeader('Cache-Control', 'private, no-store');
        const [duelRows, userRows] = await Promise.all([
          sql`
            SELECT p1_id, p2_id, p1_score, p2_score, winner_id, match_winner_id,
                   stake_transferred, format, status, updated_at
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
        const period = String(req.query?.period || 'all');
        const windowDays = period === 'week' ? 7 : period === 'month' ? 30 : 0;
        const cutoff = windowDays ? Date.now() - windowDays * 86400000 : -Infinity;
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
        const history = [];
        const periodStats = new Map();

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

          if (windowDays && new Date(d.updated_at).getTime() >= cutoff) {
            const wins1 = isThreeCards ? Number(wId === p1) : Number(d.p1_score) || 0;
            const wins2 = isThreeCards ? Number(wId === p2) : Number(d.p2_score) || 0;
            for (const [id, wins, losses] of [[p1, wins1, wins2], [p2, wins2, wins1]]) {
              const entry = periodStats.get(id) || { wins: 0, losses: 0 };
              entry.wins += wins;
              entry.losses += losses;
              periodStats.set(id, entry);
            }
          }

          if (p1 === meId || p2 === meId) {
            const oppId = p1 === meId ? p2 : p1;
            if (history.length < 100 && d.status === 'resolved') {
              const meFirst = p1 === meId;
              history.push({
                opponent: userMap.get(oppId)?.username ?? null,
                score: [Number(meFirst ? d.p1_score : d.p2_score) || 0, Number(meFirst ? d.p2_score : d.p1_score) || 0],
                result: wId ? (wId === meId ? 'win' : 'loss') : 'draw',
                cardDelta: isThreeCards && d.stake_transferred ? (wId === meId ? 1 : -1) : 0,
                playedAt: d.updated_at
              });
            }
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

        const topDuelists = Array.from((windowDays ? periodStats : statsByUser).entries())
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
              streak: statsByUser.get(uid)?.streak || 0
            };
          })
          .filter(Boolean)
          .sort((a, b) => (b.wins - a.wins) || (b.winrate - a.winrate) || (b.streak - a.streak))
          .slice(0, 50)
          .map((item, idx) => ({ ...item, rank: idx + 1 }));

        return res.status(200).json({ myStats, h2h, topDuelists, history });
      }

      if (mode === 'invites') {
        const [incomingRows, activeRows] = await Promise.all([
          sql`
            SELECT d.id, d.modifier, d.created_at,
                   u.id AS from_id, u.username AS from_username, u.nickname AS from_nickname, u.avatar AS from_avatar,
                   jsonb_array_length(u.cards_json) AS from_cards_count
            FROM duels d
            JOIN users u ON u.id = d.p1_id
            WHERE d.p2_id = ${user.id} AND d.status = 'pending'
            ORDER BY d.created_at DESC
            LIMIT 5
          `,
          sql`
            SELECT d.id, d.status, d.p1_id, d.p2_id, d.updated_at,
                   u1.username AS p1_username, u1.nickname AS p1_nickname, u1.avatar AS p1_avatar,
                   u2.username AS p2_username, u2.nickname AS p2_nickname, u2.avatar AS p2_avatar
            FROM duels d
            JOIN users u1 ON u1.id = d.p1_id
            JOIN users u2 ON u2.id = d.p2_id
            WHERE (d.p1_id = ${user.id} OR d.p2_id = ${user.id})
              AND d.status IN ('active', 'pending', 'resolved')
              AND d.is_match_over = FALSE
              AND d.updated_at > NOW() - INTERVAL '15 minutes'
            ORDER BY d.updated_at DESC
            LIMIT 1
          `
        ]);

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

      const initial = await fetchDuelWithUsers(sql, duelId);
      if (!initial) return res.status(404).json({ error: 'Дуэль не найдена' });
      if (Number(initial.duel.p1_id) !== Number(user.id) && Number(initial.duel.p2_id) !== Number(user.id)) {
        return res.status(403).json({ error: 'Нет доступа к этой дуэли' });
      }

      const { duel, p1, p2 } = await advanceDuelIfReady(sql, initial);
      return res.status(200).json({ duel: formatDuelForUser(duel, user.id, p1, p2) });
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
        const rawDuelId = Number(body.duelId);
        const duelId = Number.isInteger(rawDuelId) && rawDuelId > 0 ? rawDuelId : 0;
        if (!duelId) return res.status(400).json({ error: 'Неверный ID дуэли' });

        const preBundle = await fetchDuelWithUsers(sql, duelId);
        if (!preBundle || preBundle.duel.status !== 'pending' || Number(preBundle.duel.p2_id) !== Number(user.id)) {
          return res.status(400).json({ error: 'Приглашение уже устарело или отменено' });
        }

        // Исключаем карты, уже стоящие в ставках других активных дуэлей игроков
        const activeStakeRows = await sql`
          SELECT p1_id, p2_id, p1_stake_uid, p2_stake_uid
          FROM duels
          WHERE NOT is_match_over AND status IN ('active', 'resolved', 'resolving')
            AND (p1_id = ${preBundle.p1.id} OR p2_id = ${preBundle.p1.id}
              OR p1_id = ${preBundle.p2.id} OR p2_id = ${preBundle.p2.id})
        `;
        const stakedUidsFor = (uid) => new Set(
          activeStakeRows.flatMap((r) => [
            Number(r.p1_id) === Number(uid) ? r.p1_stake_uid : null,
            Number(r.p2_id) === Number(uid) ? r.p2_stake_uid : null
          ]).filter(Boolean)
        );
        const p1Staked = stakedUidsFor(preBundle.p1.id);
        const p2Staked = stakedUidsFor(preBundle.p2.id);
        const p1Pool = (Array.isArray(preBundle.p1.cards_json) ? preBundle.p1.cards_json : []).filter((c) => !p1Staked.has(c?.uid));
        const p2Pool = (Array.isArray(preBundle.p2.cards_json) ? preBundle.p2.cards_json : []).filter((c) => !p2Staked.has(c?.uid));

        const p1Unlocked = filterUnlockedDuelCards(p1Pool, preBundle.p1.duel_locked_ids_json);
        const p2Unlocked = filterUnlockedDuelCards(p2Pool, preBundle.p2.duel_locked_ids_json);
        if (p1Unlocked.length < 3 || p2Unlocked.length < 3) {
          return res.status(400).json({ error: 'У одного из игроков меньше 3 незащищённых карт для дуэли' });
        }

        // Раздаём обоим по 3 случайные незащищённые карты со сбалансированной суммарной силой ~600
        const p1Dealt = dealBalancedDuelHand(p1Pool, 600, 3, preBundle.p1.duel_locked_ids_json);
        const p2Dealt = dealBalancedDuelHand(p2Pool, 600, 3, preBundle.p2.duel_locked_ids_json);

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
        const reserved = await sql`
          WITH owner AS MATERIALIZED (
            SELECT u.id FROM users u
            WHERE u.id = ${user.id}
              AND u.progress_version = ${user.progress_version}
              AND EXISTS (SELECT 1 FROM jsonb_array_elements(u.cards_json) c WHERE c->>'uid' = ${cardUid})
            FOR NO KEY UPDATE
          ), saved AS (
            UPDATE duels d
            SET p1_stake_uid = CASE WHEN ${isP1} THEN ${cardUid} ELSE d.p1_stake_uid END,
                p2_stake_uid = CASE WHEN ${isP2} THEN ${cardUid} ELSE d.p2_stake_uid END,
                p1_stake_json = CASE WHEN ${isP1} THEN ${snapJson}::jsonb ELSE d.p1_stake_json END,
                p2_stake_json = CASE WHEN ${isP2} THEN ${snapJson}::jsonb ELSE d.p2_stake_json END,
                updated_at = NOW()
            FROM owner o
            WHERE d.id = ${duelId} AND d.status = 'active' AND d.phase = 'stake' AND NOT d.is_match_over
              AND ((d.p1_id = o.id AND d.p1_stake_uid IS NULL) OR (d.p2_id = o.id AND d.p2_stake_uid IS NULL))
              AND NOT EXISTS (
                SELECT 1 FROM duels other
                WHERE NOT other.is_match_over AND other.status IN ('active', 'resolved', 'resolving')
                  AND ((other.p1_id = o.id AND other.p1_stake_uid = ${cardUid})
                    OR (other.p2_id = o.id AND other.p2_stake_uid = ${cardUid}))
              )
            RETURNING d.id
          ), versioned AS (
            UPDATE users SET progress_version = progress_version + 1
            WHERE id = ${user.id} AND EXISTS (SELECT 1 FROM saved)
          )
          SELECT id FROM saved
        `;

        const finalBundle = await advanceDuelIfReady(sql, await fetchDuelWithUsers(sql, duelId));
        const view = formatDuelForUser(finalBundle.duel, user.id, finalBundle.p1, finalBundle.p2);
        if (!reserved.length && !view.myStakeReady) {
          return res.status(409).json({ error: 'Эта карта больше недоступна для ставки', duel: view });
        }
        return res.status(200).json({ duel: view });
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
        if (body.roundNumber !== undefined && Number(body.roundNumber) !== Number(duel.round_number)) {
          return res.status(200).json({ duel: formatDuelForUser(duel, user.id, initial.p1, initial.p2) });
        }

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

        await (isP1
          ? sql`
              UPDATE duels
              SET p1_card_uid = ${cardUid},
                  p1_card_json = ${snapJson}::jsonb,
                  p1_hand_json = ${nextHandJson}::jsonb,
                  updated_at = NOW()
              WHERE id = ${duelId} AND status = 'active' AND phase = 'round' AND p1_id = ${user.id} AND p1_card_uid IS NULL AND round_number = ${duel.round_number}
              RETURNING *
            `
          : sql`
              UPDATE duels
              SET p2_card_uid = ${cardUid},
                  p2_card_json = ${snapJson}::jsonb,
                  p2_hand_json = ${nextHandJson}::jsonb,
                  updated_at = NOW()
              WHERE id = ${duelId} AND status = 'active' AND phase = 'round' AND p2_id = ${user.id} AND p2_card_uid IS NULL AND round_number = ${duel.round_number}
              RETURNING *
            `);

        const latest = await fetchDuelWithUsers(sql, duelId);
        const { duel: result, p1, p2 } = await advanceDuelIfReady(sql, latest);
        return res.status(200).json({ duel: formatDuelForUser(result, user.id, p1, p2) });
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
        if (body.roundNumber !== undefined && Number(body.roundNumber) !== Number(duel.round_number)) {
          return res.status(200).json({ duel: formatDuelForUser(duel, user.id, bundle.p1, bundle.p2) });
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
            AND round_number = ${duel.round_number}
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

        if (action === 'timeout' && body.roundNumber !== undefined && Number(body.roundNumber) !== Number(duel.round_number)) {
          return res.status(200).json({ duel: formatDuelForUser(duel, user.id, p1, p2) });
        }
        if (duel.is_match_over || (duel.status !== 'active' && duel.status !== 'resolved')) {
          return res.status(200).json({ duel: formatDuelForUser(duel, user.id, p1, p2) });
        }

        if (action === 'surrender') {
          const winnerId = isP1 ? Number(duel.p2_id) : Number(duel.p1_id);
          await settleDuel(sql, duel, {
            winnerId, matchWinnerId: winnerId, note: `${user.nickname} сдался`
          });
          const latest = await fetchDuelWithUsers(sql, duelId);
          return res.status(200).json({
            duel: formatDuelForUser(latest.duel, user.id, latest.p1, latest.p2)
          });
        }

        const ready = await advanceDuelIfReady(sql, bundle);
        if (ready.duel.status !== 'active' || ready.duel.phase !== duel.phase) {
          return res.status(200).json({ duel: formatDuelForUser(ready.duel, user.id, ready.p1, ready.p2) });
        }

        const startedMs = new Date(duel.round_started_at || duel.updated_at).getTime();
        if (Date.now() - startedMs < 43000) {
          return res.status(400).json({ error: 'Время хода ещё не вышло' });
        }

        const p1Committed = Boolean(duel.p1_card_uid);
        const p2Committed = Boolean(duel.p2_card_uid);
        if (duel.phase === 'stake' || (!p1Committed && !p2Committed)) {
          const note = duel.phase === 'stake'
            ? 'Время выбора ставки вышло — матч отменён'
            : 'Никто не сходил — матч отменён';
          await sql`
            UPDATE duels SET status = 'cancelled', phase = 'ended', is_match_over = TRUE,
                result_note = ${note}, updated_at = NOW()
            WHERE id = ${duelId} AND status = 'active' AND phase = ${duel.phase} AND NOT is_match_over
              AND round_number = ${duel.round_number}
              AND p1_card_uid IS NULL AND p2_card_uid IS NULL
              AND (phase <> 'stake' OR p1_stake_uid IS NULL OR p2_stake_uid IS NULL)
          `;
        } else {
          const winnerId = p1Committed ? Number(duel.p1_id) : Number(duel.p2_id);
          const p1Score = Number(duel.p1_score || 0) + Number(p1Committed);
          const p2Score = Number(duel.p2_score || 0) + Number(p2Committed);
          // Списываем 1 случайную карту с руки проспавшего игрока, чтобы размер рук оставался равным
          const afkHand = [...(Array.isArray(p1Committed ? duel.p2_hand_json : duel.p1_hand_json)
            ? (p1Committed ? duel.p2_hand_json : duel.p1_hand_json)
            : [])];
          if (afkHand.length > 0) {
            const dropIdx = Math.floor(Math.random() * afkHand.length);
            afkHand.splice(dropIdx, 1);
            if (p1Committed) {
              await sql`UPDATE duels SET p2_hand_json = ${JSON.stringify(afkHand)}::jsonb WHERE id = ${duelId}`;
              duel.p2_hand_json = afkHand;
            } else {
              await sql`UPDATE duels SET p1_hand_json = ${JSON.stringify(afkHand)}::jsonb WHERE id = ${duelId}`;
              duel.p1_hand_json = afkHand;
            }
          }
          await settleDuel(sql, duel, {
            winnerId, matchWinnerId: p1Score >= 2 || p2Score >= 2 ? winnerId : null,
            p1Score, p2Score, note: 'Победа в раунде по таймеру'
          });
        }
        const latest = await fetchDuelWithUsers(sql, duelId);
        return res.status(200).json({ duel: formatDuelForUser(latest.duel, user.id, latest.p1, latest.p2) });
      }

      return res.status(400).json({ error: 'Неизвестное действие' });
    }

    return res.status(405).json({ error: 'Метод не поддерживается' });
  } catch (err) {
    console.error('duel api error:', err);
    return res.status(500).json({ error: 'Ошибка сервера дуэли' });
  }
}
