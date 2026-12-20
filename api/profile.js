import {
  ensureSchema,
  getSql,
  getAuthUser,
  sanitizeUser,
  hashSecret,
  verifySecret,
  generateRecoveryCode,
  validateAvatar,
  readJsonBody
} from './_lib/db.js';

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Метод не поддерживается' });
    }

    await ensureSchema();
    const user = await getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Нужно войти в аккаунт' });

    const sql = getSql();
    const body = await readJsonBody(req);
    const action = body.action;

    if (action === 'update-profile') {
      const nickname = body.nickname !== undefined ? String(body.nickname).trim() : user.nickname;
      if (nickname.length < 1 || nickname.length > 24) {
        return res.status(400).json({ error: 'Никнейм должен быть от 1 до 24 символов' });
      }

      let avatar = user.avatar;
      if (body.avatar !== undefined) {
        const valid = validateAvatar(body.avatar);
        if (!valid) {
          return res.status(400).json({ error: 'Некорректная аватарка (или файл слишком большой)' });
        }
        avatar = valid;
      }

      const updated = await sql`
        UPDATE users
        SET nickname = ${nickname}, avatar = ${avatar}
        WHERE id = ${user.id}
        RETURNING id, username, nickname, avatar, coins, packs_count, cards_json, created_at
      `;
      return res.status(200).json({ user: sanitizeUser(updated[0]) });
    }

    if (action === 'change-password') {
      const currentPassword = String(body.currentPassword || '');
      const newPassword = String(body.newPassword || '');
      if (newPassword.length < 6 || newPassword.length > 100) {
        return res.status(400).json({ error: 'Новый пароль должен быть от 6 символов' });
      }

      const rows = await sql`SELECT password_hash FROM users WHERE id = ${user.id} LIMIT 1`;
      if (!rows[0] || !verifySecret(currentPassword, rows[0].password_hash)) {
        return res.status(401).json({ error: 'Текущий пароль неверный' });
      }

      const newHash = hashSecret(newPassword);
      await sql`UPDATE users SET password_hash = ${newHash} WHERE id = ${user.id}`;
      return res.status(200).json({ ok: true });
    }

    if (action === 'regenerate-recovery') {
      const nextCode = generateRecoveryCode();
      const nextHash = hashSecret(nextCode);
      await sql`UPDATE users SET recovery_code_hash = ${nextHash} WHERE id = ${user.id}`;
      return res.status(200).json({ recoveryCode: nextCode });
    }

    return res.status(400).json({ error: 'Неизвестное действие' });
  } catch (err) {
    console.error('profile error:', err);
    return res.status(500).json({ error: 'Ошибка обновления профиля' });
  }
}
