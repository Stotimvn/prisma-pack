const periods = { week: 'Неделя', month: 'Месяц', all: 'Всё время' };
const dateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' });

export function createDuelDashboard(root, { getUser, requestDuel, openProfile, renderAvatar, pluralWins, escape }) {
  const find = (selector) => root.querySelector(selector);
  const opponents = find('#duels-friends-list');
  const ranking = find('#duels-top-list');
  const history = find('#duels-history');
  const dialog = find('#duels-detail-dialog');
  let period = 'week';
  let generation = 0;
  let matches = [];
  let ranked = [];

  function person(player, note) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'dp-person dp-person-button';
    const avatar = document.createElement('span');
    avatar.className = 'dp-avatar';
    renderAvatar(avatar, player.avatar);
    const label = document.createElement('span');
    label.className = 'dp-person-copy';
    label.innerHTML = `<strong>@${escape(player.username)}</strong><small>${escape(note)}</small>`;
    button.append(avatar, label);
    button.addEventListener('click', () => {
      if (dialog.open) dialog.close();
      openProfile(player.username);
    });
    return button;
  }

  function rankRows(rows) {
    return rows.map((player) => {
      const row = document.createElement('li');
      row.className = 'dp-rank-row' + (player.rank <= 3 ? ' is-top' : '');
      row.dataset.place = player.rank;
      const medal = ['🥇', '🥈', '🥉'][player.rank - 1];
      row.innerHTML = `<span class="dp-rank" aria-label="Место ${Number(player.rank)}">${medal || Number(player.rank)}</span>`;
      row.append(person(player, pluralWins(player.wins)));
      if (player.username === getUser()?.username) row.insertAdjacentHTML('beforeend', '<span class="dp-self-tag">Вы</span>');
      if (player.streak > 0) row.insertAdjacentHTML('beforeend', `<span class="dp-flame" title="Текущая серия побед">🔥 ${Number(player.streak)}</span>`);
      return row;
    });
  }

  function historyRows(rows) {
    return rows.map((match) => {
      const row = document.createElement('div');
      row.className = 'dp-history-row';
      const when = new Date(match.playedAt);
      const result = match.result === 'win' ? 'Победа' : match.result === 'loss' ? 'Поражение' : 'Ничья';
      const color = match.result === 'win' ? 'is-win' : match.result === 'loss' ? 'is-loss' : '';
      const transfer = match.cardDelta > 0 ? '+1 карта' : match.cardDelta < 0 ? '−1 карта' : '—';
      row.innerHTML = `<span class="dp-history-person"><strong>${match.opponent ? '@' + escape(match.opponent) : 'Игрок удалён'}</strong></span>
        <span class="dp-history-score" aria-label="Счёт">${match.score.map(Number).join(':')}</span>
        <span class="dp-verdict ${color}">${result}</span><span class="dp-transfer">${transfer}</span>
        <time>${Number.isFinite(when.getTime()) ? dateFormat.format(when) : '—'}</time>`;
      return row;
    });
  }

  function empty(host, message) {
    const row = document.createElement(host.tagName === 'UL' || host.tagName === 'OL' ? 'li' : 'p');
    row.className = 'dp-empty';
    row.textContent = message;
    host.replaceChildren(row);
  }

  async function load() {
    const account = getUser();
    const request = ++generation;
    root.hidden = !account;
    if (!account) return;
    const stillCurrent = () => request === generation && getUser()?.id === account.id;
    const historyButton = find('#duels-history-all');
    const rankingButton = find('#duels-ranking-all');
    historyButton.disabled = true;
    rankingButton.hidden = true;
    empty(ranking, 'Загрузка рейтинга…');
    empty(opponents, 'Загрузка друзей…');
    empty(history, 'Загрузка истории…');

    const [friendResult, statsResult] = await Promise.allSettled(
      ['/api/friends', '/api/duel?mode=stats&period=' + period].map(async (url) => {
        const response = await fetch(url, { cache: 'no-store' });
        if (!response.ok) throw Error('Request failed');
        return response.json();
      })
    );
    if (!stillCurrent()) return;
    const data = statsResult.status === 'fulfilled' ? statsResult.value : {};
    const stats = data.myStats || {};
    find('#duel-stat-wins').textContent = stats.wins ?? '—';
    find('#duel-stat-wr').textContent = stats.winrate == null ? '—' : stats.winrate + '%';
    find('#duel-stat-streak').textContent = stats.streak ?? '—';
    find('#duel-stat-cards').textContent = stats.cardsWon ?? '—';

    const friends = friendResult.status === 'fulfilled' ? (friendResult.value.friends || []) : [];
    if (!friends.length) {
      empty(opponents, friendResult.status === 'rejected' ? 'Не удалось загрузить друзей.' : 'Добавь друга, чтобы вызвать его на дуэль.');
    } else {
      opponents.replaceChildren(...friends.map((friend) => {
        const row = document.createElement('li');
        row.className = 'dp-opponent';
        const cnt = Number(friend.cardsCount) || 0;
        const word = (cnt % 10 === 1 && cnt % 100 !== 11) ? 'карта' : (cnt % 10 >= 2 && cnt % 10 <= 4 && (cnt % 100 < 12 || cnt % 100 > 14)) ? 'карты' : 'карт';
        row.append(person(friend, `${cnt} ${word}`));
        const score = document.createElement('span');
        score.className = 'dp-score';
        score.title = 'Личный счёт';
        const record = data.h2h?.[friend.id];
        score.textContent = statsResult.status === 'rejected' ? '—' : `${record?.myWins || 0}:${record?.oppWins || 0}`;
        const challenge = document.createElement('button');
        challenge.type = 'button';
        challenge.className = 'dp-button dp-primary';
        challenge.textContent = '⚔ Дуэль';
        challenge.setAttribute('aria-label', 'Вызвать на дуэль @' + friend.username);
        challenge.addEventListener('click', () => requestDuel(friend));
        row.append(score, challenge);
        return row;
      }));
    }
    ranked = data.topDuelists || [];
    matches = data.history || [];
    if (ranked.length) ranking.replaceChildren(...rankRows(ranked.slice(0, 6)));
    else empty(ranking, statsResult.status === 'rejected' ? 'Не удалось загрузить рейтинг.' : 'За этот период побед пока нет.');
    if (matches.length) history.replaceChildren(...historyRows(matches.slice(0, 5)));
    else empty(history, statsResult.status === 'rejected' ? 'Не удалось загрузить историю.' : 'Завершённых дуэлей пока нет.');
    rankingButton.hidden = ranked.length <= 6;
    historyButton.disabled = !matches.length;
  }

  root.querySelectorAll('[data-duel-period]').forEach((button) => button.addEventListener('click', () => {
    if (button.dataset.duelPeriod === period) return;
    period = button.dataset.duelPeriod;
    root.querySelectorAll('[data-duel-period]').forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
    load();
  }));

  function show(title, tag, className, rows) {
    find('#duels-detail-heading').textContent = title;
    const list = document.createElement(tag);
    list.className = className + ' dp-expanded';
    list.replaceChildren(...rows);
    find('#duels-detail-body').replaceChildren(list);
    dialog.showModal();
  }

  find('#duels-history-all').addEventListener('click', () =>
    show('История дуэлей', 'div', 'dp-history', historyRows(matches)));
  find('#duels-ranking-all').addEventListener('click', () =>
    show('Рейтинг · ' + periods[period], 'ol', 'dp-ranking', rankRows(ranked)));

  return { load };
}
