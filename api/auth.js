import {
  ensureSchema,
  getSql,
  hashSecret,
  verifySecret,
  generateRecoveryCode,
  createSession,
  getAuthUser,
  sanitizeUser,
  parseCookies,
  hashToken,
  clearSessionCookie,
  readJsonBody,
  createNotification,
  getGlobalOpenedPacks,
  getRequestGameDayString,
  normalizePackInventory,
  normalizePityCount,
  normalizeUpgradeRating,
  normalizeCraftUsage,
  addPacksToInventory,
  packInventoryTotal
} from './_lib/db.js';

export default async function handler(req, res) {
  try {
    await ensureSchema();
    const sql = getSql();

    if (req.method === 'GET') {
      const [user, globalOpenedPacks] = await Promise.all([
        getAuthUser(req),
        getGlobalOpenedPacks(sql)
      ]);
      if (!user) return res.status(200).json({ user: null, globalOpenedPacks, serverGameDay: getRequestGameDayString(req, 0) });
      return res.status(200).json({ user: sanitizeUser(user), globalOpenedPacks, serverGameDay: getRequestGameDayString(req, 0) });
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Метод не поддерживается' });
    }

    const body = await readJsonBody(req);
    const action = body.action;

    if (action === 'register') {
      const rawUsername = String(body.username || '').trim().toLowerCase();
      const nickname = String(body.nickname || rawUsername).trim();
      const password = String(body.password || '');

      if (!/^[a-z0-9_]{3,20}$/.test(rawUsername)) {
        return res.status(400).json({ error: 'Логин: 3–20 символов (латиница, цифры, _)' });
      }
      if (nickname.length < 1 || nickname.length > 24 || /[<>]/.test(nickname)) {
        return res.status(400).json({ error: 'Никнейм: 1–24 символа, без < и >' });
      }
      if (password.length < 6 || password.length > 100) {
        return res.status(400).json({ error: 'Пароль должен быть от 6 символов' });
      }

      const existing = await sql`SELECT id FROM users WHERE username = ${rawUsername} LIMIT 1`;
      if (existing.length > 0) {
        return res.status(409).json({ error: 'Этот логин уже занят' });
      }

      const passwordHash = hashSecret(password);
      const recoveryCode = generateRecoveryCode();
      const recoveryHash = hashSecret(recoveryCode);

      // Переносим локальный прогресс гостя при регистрации (если передан)
      let initCoins = Math.max(0, Math.min(999999, Number(body.coins) || 0));
      let initPacks = Math.max(0, Math.min(999, Number(body.packsCount ?? 3)));
      let initInventory = normalizePackInventory(body.packInventory, initPacks);
      initPacks = packInventoryTotal(initInventory);
      const initCards = Array.isArray(body.cards) ? body.cards : [];
      const DEFAULT_AVATARS = ['🦝', '🐸', '🐱', '🐉', '👾', '💀', '⚡', '👑', '🎧', '🔥', '🦈', '🐙', '🤖', '👻', '🦖', '🍕', '🦊', '🐼'];
      const randAvatar = DEFAULT_AVATARS[Math.floor(Math.random() * DEFAULT_AVATARS.length)];

      // Проверяем реферальный код пригласившего игрока
      const rawRef = String(body.ref || '').trim().toLowerCase().replace(/^@/, '');
      let referrer = null;
      if (rawRef && rawRef !== rawUsername && /^[a-z0-9_]{3,20}$/.test(rawRef)) {
        const refRows = await sql`
          SELECT id, username, nickname FROM users WHERE username = ${rawRef} LIMIT 1
        `;
        if (refRows[0]) {
          referrer = refRows[0];
          initInventory = addPacksToInventory(initInventory, 's2', 2);
          initPacks = packInventoryTotal(initInventory);
          initCoins += 50;
        }
      }

      const inserted = await sql`
        WITH registered AS (
          INSERT INTO users (username, nickname, avatar, password_hash, recovery_code_hash, coins, packs_count, pack_inventory_json, cards_json, referred_by, pity_count, upgrade_rating, craft_usage_json)
          VALUES (${rawUsername}, ${nickname}, ${randAvatar}, ${passwordHash}, ${recoveryHash}, ${initCoins}, ${initPacks}, ${JSON.stringify(initInventory)}::jsonb, ${JSON.stringify(initCards)}::jsonb, ${referrer ? referrer.id : null}, ${normalizePityCount(body.pityCount)}, ${normalizeUpgradeRating(body.upgradeRating)}, ${JSON.stringify(normalizeCraftUsage(body.craftUsage))}::jsonb)
          ON CONFLICT (username) DO NOTHING
          RETURNING *
        ), referrer_inventory AS MATERIALIZED (
          SELECT u.id, u.packs_count,
                 GREATEST(0, LEAST(999, COALESCE((u.pack_inventory_json->>'s1')::int, 0))) AS s1,
                 GREATEST(0, COALESCE((u.pack_inventory_json->>'s2')::int, 0)) AS s2
          FROM users u JOIN registered r ON r.referred_by = u.id
          FOR NO KEY UPDATE OF u
        ), reward_inventory AS (
          SELECT id, s1, LEAST(999 - s1, (CASE WHEN s1 + s2 = 0 THEN GREATEST(0, packs_count) ELSE s2 END) + 2) AS s2
          FROM referrer_inventory
        ), rewarded AS (
          UPDATE users u
          SET packs_count = i.s1 + i.s2,
              pack_inventory_json = jsonb_build_object('s1', i.s1, 's2', i.s2),
              coins = LEAST(999999, u.coins + 60),
              last_coin_reason = 'referral_reward',
              referral_count = u.referral_count + 1,
              progress_version = u.progress_version + 1
          FROM reward_inventory i WHERE u.id = i.id
          RETURNING u.id
        ), connected AS (
          INSERT INTO friendships (user_id, friend_id, status)
          SELECT r.id, f.id, 'accepted' FROM registered r CROSS JOIN rewarded f
          UNION ALL
          SELECT f.id, r.id, 'accepted' FROM registered r CROSS JOIN rewarded f
          ON CONFLICT (user_id, friend_id) DO UPDATE SET status = 'accepted'
        )
        SELECT * FROM registered
      `;
      const user = inserted[0];
      if (!user) return res.status(409).json({ error: 'Этот логин уже занят' });

      if (referrer) {
        await createNotification(sql, {
          userId: referrer.id,
          actorId: user.id,
          type: 'friend_accept',
          title: `${nickname} зашёл(ла) по твоей ссылке!`,
          body: 'Награда: +2 пака и +60 жетонов',
          meta: { username: rawUsername }
        });
      }

      await createSession(user.id, res, req);
      const globalOpenedPacks = await getGlobalOpenedPacks(sql);
      return res.status(201).json({ user: sanitizeUser(user), recoveryCode, globalOpenedPacks });
    }

    if (action === 'login') {
      const rawUsername = String(body.username || '').trim().toLowerCase().replace(/^@/, '');
      const password = String(body.password || '');
      if (!rawUsername || !password) {
        return res.status(400).json({ error: 'Введите логин и пароль' });
      }

      const rows = await sql`
        SELECT id, username, nickname, avatar, password_hash, coins, packs_count, pack_inventory_json, cards_json, showcase_json, daily_streak, last_daily_claim, last_gift_date, gift_history_json, referral_count, duel_cooldowns_json, duel_locked_ids_json, total_opened, packs_refill_at, progress_version, pity_count, upgrade_rating, craft_usage_json, created_at
        FROM users WHERE username = ${rawUsername} LIMIT 1
      `;
      const user = rows[0];
      if (!user || !verifySecret(password, user.password_hash)) {
        return res.status(401).json({ error: 'Неверный логин или пароль' });
      }

      await createSession(user.id, res, req);
      const globalOpenedPacks = await getGlobalOpenedPacks(sql);
      return res.status(200).json({ user: sanitizeUser(user), globalOpenedPacks, serverGameDay: getRequestGameDayString(req, 0) });
    }

    if (action === 'logout') {
      const cookies = parseCookies(req);
      if (cookies.prisma_session) {
        await sql`DELETE FROM sessions WHERE token_hash = ${hashToken(cookies.prisma_session)}`;
      }
      clearSessionCookie(res, req);
      return res.status(200).json({ ok: true });
    }

    if (action === 'reset-password') {
      const rawUsername = String(body.username || '').trim().toLowerCase();
      const recoveryCode = String(body.recoveryCode || '').trim().toUpperCase();
      const newPassword = String(body.newPassword || '');

      if (!rawUsername || !recoveryCode) {
        return res.status(400).json({ error: 'Введите логин и код восстановления' });
      }
      if (newPassword.length < 6 || newPassword.length > 100) {
        return res.status(400).json({ error: 'Новый пароль должен быть от 6 символов' });
      }

      const rows = await sql`
        SELECT id, recovery_code_hash FROM users WHERE username = ${rawUsername} LIMIT 1
      `;
      const user = rows[0];
      if (!user || !verifySecret(recoveryCode, user.recovery_code_hash)) {
        return res.status(401).json({ error: 'Неверный логин или код восстановления' });
      }

      const newPasswordHash = hashSecret(newPassword);
      const nextRecoveryCode = generateRecoveryCode();
      const nextRecoveryHash = hashSecret(nextRecoveryCode);

      await sql`
        UPDATE users
        SET password_hash = ${newPasswordHash}, recovery_code_hash = ${nextRecoveryHash}
        WHERE id = ${user.id}
      `;
      // Сбрасываем все старые сессии ради безопасности
      await sql`DELETE FROM sessions WHERE user_id = ${user.id}`;
      await createSession(user.id, res, req);

      const updated = await sql`
        SELECT id, username, nickname, avatar, coins, packs_count, pack_inventory_json, cards_json, showcase_json, daily_streak, last_daily_claim, last_gift_date, gift_history_json, referral_count, duel_cooldowns_json, duel_locked_ids_json, total_opened, packs_refill_at, progress_version, pity_count, upgrade_rating, craft_usage_json, created_at
        FROM users WHERE id = ${user.id} LIMIT 1
      `;
      const globalOpenedPacks = await getGlobalOpenedPacks(sql);
      return res.status(200).json({ user: sanitizeUser(updated[0]), recoveryCode: nextRecoveryCode, globalOpenedPacks, serverGameDay: getRequestGameDayString(req, 0) });
    }

    return res.status(400).json({ error: 'Неизвестное действие' });
  } catch (err) {
    console.error('auth error:', err);
    return res.status(500).json({ error: 'Ошибка сервера авторизации' });
  }
}
