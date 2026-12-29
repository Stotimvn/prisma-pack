const baseSeriesOptions = [
  ['all', 'Все серии'], ['s1', 'Серия 01'], ['s2', 'Серия 02']
];
const categoryOptions = [
  ['all', 'Все карты'], ['new', 'Новые'], ['rare', 'Редкие и выше'], ['dups', 'Дубликаты']
];
const pluralStar = (n) => (n === 1 ? '1 звезда' : (n >= 2 && n <= 4 ? `${n} звезды` : `${n} звёзд`));
const formatCardPower = (card, variant) => {
  const m = String(card?.stat || '100').match(/\d+/);
  const base = m ? Number(m[0]) : 100;
  const extra = variant === 'gold' ? 125 : (variant === 'chrome' ? 65 : 0);
  return `СИЛА ${base + extra}`;
};
const formatFloatState = (fv) => {
  if (typeof fv !== 'number') return '';
  const tag = fv <= 0.07 ? 'Идеал' : (fv <= 0.25 ? 'Свежая' : (fv <= 0.55 ? 'Бывалая' : 'Потёртая'));
  return `${tag} · ${fv.toFixed(3)}`;
};
const SERIES_TITLES = {
  s1: { code: 'Серия 01', name: 'Мусор Дроп', badge: 'S1' },
  s2: { code: 'Серия 02', name: 'Свалка Игрушек', badge: 'S2' },
  s3: { code: 'Серия 03', name: 'Жёлтый Снег', badge: 'S3' }
};
const COLLECTION_REWARDS = {
  s1: {
    normal: { 25: { req: 5, coins: 150, packs: 0 }, 50: { req: 9, coins: 350, packs: 1 }, 75: { req: 14, coins: 550, packs: 2 }, 100: { req: 18, coins: 1150, packs: 5 } },
    chrome: { 25: { req: 5, coins: 400, packs: 0 }, 50: { req: 9, coins: 800, packs: 2 }, 75: { req: 14, coins: 1300, packs: 4 }, 100: { req: 18, coins: 3500, packs: 12 } },
    gold:   { 25: { req: 5, coins: 800, packs: 0 }, 50: { req: 9, coins: 1600, packs: 5 }, 75: { req: 14, coins: 2800, packs: 8 }, 100: { req: 18, coins: 8000, packs: 30 } }
  },
  s2: {
    normal: { 25: { req: 2, coins: 100, packs: 0 }, 50: { req: 5, coins: 200, packs: 0 }, 75: { req: 7, coins: 300, packs: 1 }, 100: { req: 9, coins: 600, packs: 3 } },
    chrome: { 25: { req: 2, coins: 250, packs: 0 }, 50: { req: 5, coins: 500, packs: 1 }, 75: { req: 7, coins: 750, packs: 2 }, 100: { req: 9, coins: 1800, packs: 7 } },
    gold:   { 25: { req: 2, coins: 500, packs: 0 }, 50: { req: 5, coins: 1000, packs: 3 }, 75: { req: 7, coins: 1500, packs: 5 }, 100: { req: 9, coins: 4000, packs: 15 } }
  },
  s3: {
    normal: { 25: { req: 3, coins: 120, packs: 0 }, 50: { req: 6, coins: 240, packs: 0 }, 75: { req: 9, coins: 400, packs: 1 }, 100: { req: 12, coins: 800, packs: 4 } },
    chrome: { 25: { req: 3, coins: 300, packs: 0 }, 50: { req: 6, coins: 600, packs: 2 }, 75: { req: 9, coins: 900, packs: 3 }, 100: { req: 12, coins: 2400, packs: 9 } },
    gold:   { 25: { req: 3, coins: 600, packs: 0 }, 50: { req: 6, coins: 1200, packs: 4 }, 75: { req: 9, coins: 2000, packs: 6 }, 100: { req: 12, coins: 5500, packs: 20 } }
  }
};
const pluralPack = (n) => {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return 'пак';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'пака';
  return 'паков';
};
const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));

const checkbox = (attrs) => `<input type="checkbox" ${attrs}>`;

export function mountAlbum(root, game) {
  let series = 'all';
  let category = 'all';
  let viewMode = 'inventory'; // 'inventory' | 'catalog' | 'collections'
  let collSeries = 's2';
  let collTrack = 'gold'; // 'normal' | 'chrome' | 'gold'
  let groups = new Map();
  let visible = [];
  let recent = new Set();
  let drawKey = '';
  let collDrawKey = '';
  const selected = new Set();
  let busy = false;
  let opener;

  root.innerHTML = `
    <aside class="ap-sidebar">
      <h1>Альбом <span class="ap-count" data-total aria-label="Всего экземпляров"></span></h1>
      <details class="ap-filter" open><summary>Серии</summary><div data-series></div></details>
      <details class="ap-filter" open><summary>Категория</summary><div data-category></div></details>
      <div class="ap-mobile-filters">
        <label>Серия<select aria-label="Серия" data-select-series></select></label>
        <label>Категория<select aria-label="Категория" data-select-category></select></label>
      </div>
    </aside>
    <section class="ap-content" aria-label="Карты альбома">
      <div class="ap-mode-bar">
        <div class="ap-mode-switch" role="tablist" aria-label="Режим альбома">
          <button type="button" class="ap-mode-btn" data-album-mode="inventory" aria-selected="true">Инвентарь</button>
          <button type="button" class="ap-mode-btn" data-album-mode="catalog" aria-selected="false">Каталог</button>
          <button type="button" class="ap-mode-btn is-gold" data-album-mode="collections" aria-selected="false">Коллекции ★ <span class="ap-mode-dot" data-coll-ready-dot hidden></span></button>
        </div>
        <span class="ap-mode-hint" data-coll-hint hidden>🛡 Учитываются карты в Альбоме</span>
      </div>
      <div class="ap-toolbar">
        <label class="ap-selection">${checkbox('data-select-all aria-label="Выбрать все видимые карты"')}<span data-selected aria-live="polite">Выбрано: 0</span></label>
        <span class="ap-duplicates" data-duplicates></span>
        <button type="button" class="ap-button" data-craft>Крафт</button>
        <button type="button" class="ap-button ap-danger" data-delete disabled>Удалить</button>
      </div>
      <p class="ap-status" role="status"></p>
      <div class="ap-grid"></div>
      <div class="ap-empty" hidden></div>
      <div class="ap-collections" data-collections hidden></div>
    </section>
    <dialog class="ap-dialog" aria-labelledby="ap-dialog-title">
      <div class="ap-dialog-head">
        <h2 id="ap-dialog-title"></h2>
        <button type="button" class="ap-button ap-close" data-close aria-label="Закрыть">×</button>
      </div>
      <div data-dialog-body></div>
    </dialog>
    <div class="ap-card-popover" id="ap-card-popover" role="dialog" aria-label="Действия с картой" hidden></div>
  `;

  const find = (query) => root.querySelector(query);
  const dialog = find('.ap-dialog');
  const popover = find('#ap-card-popover');
  if (popover && popover.parentElement !== document.body) {
    document.body.appendChild(popover);
  }
  const grid = find('.ap-grid');
  const collHost = find('[data-collections]');
  const toolbar = find('.ap-toolbar');
  const status = find('.ap-status');
  let popOpenedAt = 0;
  let popScrollTop = 0;

  function getTrackOwnedMap(cards, targetSeries, track) {
    const map = new Map();
    for (const c of cards) {
      if (!c || !c.id || game.getSeries(c) !== targetSeries) continue;
      const v = c.variant || 'normal';
      const matches = track === 'normal' || (track === 'chrome' && v === 'chrome') || (track === 'gold' && v === 'gold');
      if (!matches) continue;
      if (!map.has(c.id)) map.set(c.id, []);
      map.get(c.id).push(c);
    }
    return map;
  }

  function hasAnyReadyMilestone(cards, allowS3) {
    const claimed = new Set(game.getClaimedCollections?.() || []);
    const activeSeries = allowS3 ? ['s1', 's2', 's3'] : ['s1', 's2'];
    for (const s of activeSeries) {
      for (const tr of ['normal', 'chrome', 'gold']) {
        const ownedCount = getTrackOwnedMap(cards, s, tr).size;
        const table = COLLECTION_REWARDS[s]?.[tr];
        if (!table) continue;
        for (const ms of [25, 50, 75, 100]) {
          const key = `${s}:${tr}:${ms}`;
          if (!claimed.has(key) && ownedCount >= table[ms].req) return true;
        }
      }
    }
    return false;
  }

  function renderCollections(cards, allowS3) {
    const activeSeries = allowS3 ? ['s1', 's2', 's3'] : ['s1', 's2'];
    if (!activeSeries.includes(collSeries)) collSeries = activeSeries[0];
    const claimedList = game.getClaimedCollections?.() || [];
    const claimedSet = new Set(claimedList);
    const deckSeries = game.deck.filter((c) => game.getSeries(c) === collSeries);
    const totalCount = deckSeries.length;
    const ownedNormal = getTrackOwnedMap(cards, collSeries, 'normal');
    const ownedChrome = getTrackOwnedMap(cards, collSeries, 'chrome');
    const ownedGold = getTrackOwnedMap(cards, collSeries, 'gold');
    const activeMap = collTrack === 'gold' ? ownedGold : (collTrack === 'chrome' ? ownedChrome : ownedNormal);
    const ownedCount = activeMap.size;
    const pct = totalCount > 0 ? Math.round((ownedCount / totalCount) * 100) : 0;
    const rewards = COLLECTION_REWARDS[collSeries]?.[collTrack] || {};
    const meta = SERIES_TITLES[collSeries] || { code: collSeries, name: collSeries, badge: collSeries.toUpperCase() };
    const totalCoins = [25, 50, 75, 100].reduce((sum, ms) => sum + (rewards[ms]?.coins || 0), 0);
    const totalPacks = [25, 50, 75, 100].reduce((sum, ms) => sum + (rewards[ms]?.packs || 0), 0);
    const trackNoun = collTrack === 'gold' ? 'золотых' : (collTrack === 'chrome' ? 'хромовых' : 'обычных');
    const trackIcon = collTrack === 'gold' ? '★' : (collTrack === 'chrome' ? '✦' : '');
    const cKey = JSON.stringify([collSeries, collTrack, allowS3, claimedList, [...activeMap.keys()], cards.length]);
    if (cKey === collDrawKey) return;
    collDrawKey = cKey;

    const seriesButtons = activeSeries.map((s) => {
      const m = SERIES_TITLES[s];
      const cnt = getTrackOwnedMap(cards, s, collTrack).size;
      const tot = game.deck.filter((c) => game.getSeries(c) === s).length;
      return `<button type="button" class="ap-coll-series-btn" data-coll-series="${s}" aria-pressed="${s === collSeries}">${m.code} · ${m.name} (${cnt}/${tot})</button>`;
    }).join('');

    const milestonesHtml = [25, 50, 75, 100].map((ms) => {
      const r = rewards[ms];
      if (!r) return '';
      const key = `${collSeries}:${collTrack}:${ms}`;
      const isClaimed = claimedSet.has(key);
      const isReady = !isClaimed && ownedCount >= r.req;
      const missing = Math.max(0, r.req - ownedCount);
      const rewardLine = `${r.coins.toLocaleString('ru-RU')} 🪙${r.packs > 0 ? ` + ${r.packs} ${pluralPack(r.packs)}` : ''}`;
      const bonusLine = ms === 100 && collTrack === 'gold'
        ? `<div class="ap-ms-bonus">🏆 Золотая рамка + бейдж ★ ${meta.badge}</div>`
        : (ms === 100 && collTrack === 'chrome'
          ? `<div class="ap-ms-bonus" style="color:#7dd3fc;">✦ Серебряный бейдж ✦ ${meta.badge}</div>`
          : '');
      const btnHtml = isClaimed
        ? `<button type="button" class="ap-ms-btn is-done" disabled>✓ Получено</button>`
        : isReady
          ? `<button type="button" class="ap-ms-btn is-claim" data-claim-ms="${ms}">Забрать награду</button>`
          : `<button type="button" class="ap-ms-btn is-locked" disabled>Нужно ещё ${missing}${trackIcon ? ` ${trackIcon}` : ''}</button>`;
      const pctLabel = Math.round((r.req / Math.max(1, totalCount)) * 100);
      return `
        <div class="ap-ms-card${isClaimed ? ' is-claimed' : ''}${isReady ? ' is-ready' : ''}${ms === 100 ? ' is-final' : ''}">
          <div class="ap-ms-top"><span>${ms === 100 ? 'ФИНАЛ 100%' : `ВЕХА ${pctLabel}%`}</span><span>${r.req} / ${totalCount}</span></div>
          <div class="ap-ms-reward">${rewardLine}</div>
          ${bonusLine}
          ${btnHtml}
        </div>
      `;
    }).join('');

    const cardsHtml = deckSeries.map((card) => {
      const copies = activeMap.get(card.id);
      const artHtml = cardArt(card, true);
      if (copies && copies.length) {
        const best = game.best(copies);
        const floatTxt = typeof best.floatVal === 'number' ? formatFloatState(best.floatVal) : '';
        const isShielded = copies.some((c) => (game.isCopyShielded ? game.isCopyShielded(c) : game.isShielded?.(card.id)));
        const varBadge = collTrack === 'gold'
          ? '<span class="ap-coll-var-tag is-gold">★ ЗОЛОТО</span>'
          : (collTrack === 'chrome' ? '<span class="ap-coll-var-tag is-chrome">✦ ХРОМ</span>' : '');
        return `
          <article class="ap-coll-tile is-owned" data-track="${collTrack}">
            <button type="button" class="ap-coll-art" data-coll-inspect="${card.id}" aria-label="Осмотреть карту «${escape(card.name)}» в 3D">
              ${artHtml}
              <span class="ap-coll-status">✓ В альбоме</span>
              ${varBadge}
            </button>
            <div class="ap-coll-name">${escape(card.name)}</div>
            <div class="ap-coll-meta">
              <span>${escape(card.rarity)}</span>
              <span>${isShielded ? '🛡 ' : ''}${floatTxt}</span>
            </div>
          </article>
        `;
      }
      const hasAnyCopy = groups.has(card.id);
      const actionBtn = collTrack === 'normal'
        ? `<button type="button" class="ap-coll-upgrade-btn" data-packs>Открыть паки <span class="ap-btn-arrow" aria-hidden="true">→</span></button>`
        : `<button type="button" class="ap-coll-upgrade-btn" data-coll-upgrade="${card.id}">В Апгрейд <span class="ap-btn-arrow" aria-hidden="true">→</span></button>`;
      const missingStatus = collTrack === 'normal'
        ? 'Не открыта'
        : (hasAnyCopy ? `Есть база · Нет ${trackIcon}` : `Нет карты · Нет ${trackIcon}`);
      return `
        <article class="ap-coll-tile is-missing" data-track="${collTrack}">
          <div class="ap-coll-art">${artHtml}</div>
          <div class="ap-coll-name">${escape(card.name)}</div>
          <div class="ap-coll-meta">
            <span>${escape(card.rarity)}</span>
            <span>${missingStatus}</span>
          </div>
          ${actionBtn}
        </article>
      `;
    }).join('');

    collHost.innerHTML = `
      <div class="ap-coll-header" data-track="${collTrack}">
        <div class="ap-coll-series-row">${seriesButtons}</div>
        <div class="ap-coll-top">
          <div>
            <h2 class="ap-coll-title">${escape(meta.name)} · ${escape(meta.code)}</h2>
            <p class="ap-coll-sub">Собери сет из ${totalCount} ${trackNoun} карт в Альбоме — до ${totalCoins.toLocaleString('ru-RU')} 🪙${totalPacks > 0 ? ` и ${totalPacks} ${pluralPack(totalPacks)}` : ''}</p>
          </div>
          <div class="ap-coll-tracks">
            <button type="button" class="ap-coll-track-btn is-normal" data-coll-track="normal" aria-pressed="${collTrack === 'normal'}">Обычные · ${ownedNormal.size}/${totalCount}</button>
            <button type="button" class="ap-coll-track-btn is-chrome" data-coll-track="chrome" aria-pressed="${collTrack === 'chrome'}">✦ Хром · ${ownedChrome.size}/${totalCount}</button>
            <button type="button" class="ap-coll-track-btn is-gold" data-coll-track="gold" aria-pressed="${collTrack === 'gold'}">★ Золото · ${ownedGold.size}/${totalCount}</button>
          </div>
        </div>
        <div class="ap-coll-prog">
          <div class="ap-coll-bar"><div class="ap-coll-fill" style="width:${pct}%"></div></div>
          <span class="ap-coll-prog-text">${ownedCount} / ${totalCount} (${pct}%)</span>
        </div>
        <div class="ap-coll-milestones">${milestonesHtml}</div>
      </div>
      <div class="ap-coll-grid">${cardsHtml}</div>
    `;
  }

  function closePopover(restoreFocus = false) {
    if (!popover || popover.hidden) return;
    popover.hidden = true;
    popover.innerHTML = '';
    if (restoreFocus && opener?.isConnected) opener.focus({ preventScroll: true });
    opener = null;
  }

  function syncSelection() {
    const ownedVisible = visible.filter((card) => groups.has(card.id));
    const checked = ownedVisible.filter((card) => selected.has(card.id)).length;
    const all = find('[data-select-all]');
    all.disabled = ownedVisible.length === 0;
    all.checked = checked > 0 && checked === ownedVisible.length;
    all.indeterminate = checked > 0 && checked < ownedVisible.length;
    find('[data-selected]').textContent = `Выбрано: ${selected.size}`;
    find('[data-delete]').disabled = !selected.size || busy;
    grid.querySelectorAll('[data-card-select]').forEach((input) => {
      input.checked = selected.has(input.dataset.cardSelect);
      input.closest('.ap-card').classList.toggle('is-selected', input.checked);
    });
  }

  function renderFilters(key, options, counts, value) {
    const host = find(`[data-${key}]`);
    const select = find(`[data-select-${key}]`);
    if (host.children.length !== options.length) {
      host.innerHTML = options.map(([id, name]) => `<button type="button" data-filter="${key}" data-value="${id}">${name} <span></span></button>`).join('');
      select.innerHTML = options.map(([id, name]) => `<option value="${id}">${name}</option>`).join('');
    }
    host.querySelectorAll('button').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.value === value));
      button.querySelector('span').textContent = counts[button.dataset.value];
    });
    const pluralVid = (n) => {
      const m10 = n % 10, m100 = n % 100;
      if (m10 === 1 && m100 !== 11) return 'вид';
      if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'вида';
      return 'видов';
    };
    options.forEach(([id, name], i) => { select.options[i].textContent = `${name} · ${counts[id]} ${pluralVid(counts[id])}`; });
    select.value = value;
  }

  function cardArt(card, lazy = false) {
    const source = game.getArt(card) || game.getCardFallback?.(card);
    if (!source) return '';
    return `<img src="${escape(source)}" alt="" decoding="async"${lazy ? ' loading="lazy"' : ''}>`;
  }

  root.addEventListener('error', ({ target }) => {
    if (!(target instanceof HTMLImageElement) || !target.closest('.ap-card-art, .ap-detail')) return;
    if (target.dataset.fallback) {
      const url = target.dataset.fallback;
      delete target.dataset.fallback;
      target.src = url;
    } else {
      target.remove();
    }
  }, true);

  function tile(card) {
    const stack = groups.get(card.id);
    if (!stack) return `<article class="ap-card ap-locked" data-tier="${card.tier}"><strong>${escape(card.name)}</strong><span>Не открыта</span><span>${escape(card.rarity)}</span></article>`;
    const best = game.best(stack);
    const pinned = game.isPinned?.(card.id);
    const duelsOn = window.DUELS_ENABLED !== false;
    const shieldedCount = duelsOn ? stack.filter((c) => (game.isCopyShielded ? game.isCopyShielded(c) : game.isShielded?.(card.id))).length : 0;
    const shieldTitle = shieldedCount > 0
      ? (stack.length > 1 && shieldedCount < stack.length
        ? `Защищено от дуэли: ${shieldedCount} из ${stack.length}`
        : 'Защищена от дуэли')
      : '';
    const shieldText = stack.length > 1 && shieldedCount < stack.length ? `🛡 ${shieldedCount}` : '🛡';
    return `<article class="ap-card" data-tier="${card.tier}" data-variant="${best.variant || 'normal'}">
      <button type="button" class="ap-card-open" data-inspect="${card.id}" aria-label="Открыть карту «${escape(card.name)}»">
        <div class="ap-card-art"><span aria-hidden="true">✦</span>${cardArt(card, true)}</div>
        <span class="ap-card-top">
          ${recent.has(card.id) ? '<small>НОВАЯ</small>' : ''}
          <strong>${escape(card.name)}</strong>
          <span class="ap-stat">${escape(formatCardPower(card, best.variant))}</span>
        </span>
        ${stack.length > 1 ? `<span class="ap-stack">×${stack.length}</span>` : ''}
        ${(pinned || shieldedCount > 0) ? `<span class="ap-card-flags" aria-hidden="true">${pinned ? '<span class="ap-flag-pill is-pin" title="На витрине">★</span>' : ''}${shieldedCount > 0 ? `<span class="ap-flag-pill is-shield" title="${escape(shieldTitle)}">${shieldText}</span>` : ''}</span>` : ''}
        <span class="ap-card-bottom">
          <span class="ap-move">${escape(card.move1[0])}</span>
          <span class="ap-card-tags">
            <span aria-label="${pluralStar(card.stars)}">${best.variant === 'gold' ? '★ ЗОЛОТО' : best.variant === 'chrome' ? '✦ ХРОМ' : '★'.repeat(card.stars)}</span>
            <span>${escape(card.rarity)}</span>
          </span>
        </span>
      </button>
      ${viewMode === 'catalog' ? '' : checkbox(`class="ap-card-select" data-card-select="${card.id}" aria-label="Выбрать карту «${escape(card.name)}»"`)}
    </article>`;
  }

  function update() {
    const cards = game.getCards();
    groups = new Map();
    cards.forEach((card) => {
      if (!groups.has(card.id)) groups.set(card.id, []);
      groups.get(card.id).push(card);
    });
    recent = new Set([...groups.keys()].slice(0, 5));
    for (const id of selected) {
      if (!groups.has(id)) selected.delete(id);
    }

    const allowS3 = Boolean(game.allowSeries3?.());
    const seriesOptions = allowS3 ? [...baseSeriesOptions, ['s3', 'Серия 03']] : baseSeriesOptions;
    const owned = [...groups.values()].map((copies) => copies[0]).filter((card) => allowS3 || game.getSeries(card) !== 's3');
    const inSeries = (card) => series === 'all' || game.getSeries(card) === series;
    const filtered = owned.filter(inSeries);
    const available = {
      all: filtered,
      new: filtered.filter((card) => recent.has(card.id)),
      rare: filtered.filter((card) => card.tier !== 'common'),
      dups: filtered.filter((card) => groups.get(card.id).length > 1),
      catalog: game.deck.filter((card) => (allowS3 || game.getSeries(card) !== 's3') && inSeries(card))
    };
    visible = viewMode === 'catalog' ? available.catalog : (available[category] || available.all);
    renderFilters('series', seriesOptions, {
      all: owned.length,
      s1: owned.filter((card) => game.getSeries(card) === 's1').length,
      s2: owned.filter((card) => game.getSeries(card) === 's2').length,
      ...(allowS3 ? { s3: owned.filter((card) => game.getSeries(card) === 's3').length } : {})
    }, series);
    renderFilters('category', categoryOptions, Object.fromEntries(
      categoryOptions.map(([id]) => [id, available[id].length])
    ), category);
    const total = find('[data-total]');
    total.textContent = `${cards.length} экз.`;
    total.setAttribute('aria-label', `Всего экземпляров: ${cards.length}`);
    find('[data-duplicates]').textContent = `Лишние копии: ${cards.length - groups.size}`;

    // Синхронизируем переключатель Инвентарь / Каталог / Коллекции ★
    const effectiveMode = viewMode === 'collections' ? 'collections' : (viewMode === 'catalog' ? 'catalog' : 'inventory');
    root.classList.toggle('is-collections-mode', viewMode === 'collections');
    root.classList.toggle('is-catalog-mode', viewMode === 'catalog');
    root.querySelectorAll('[data-album-mode]').forEach((btn) => {
      btn.setAttribute('aria-selected', String(btn.dataset.albumMode === effectiveMode));
    });
    const readyDot = find('[data-coll-ready-dot]');
    if (readyDot) readyDot.hidden = !hasAnyReadyMilestone(cards, allowS3);
    const collHint = find('[data-coll-hint]');
    if (collHint) collHint.hidden = viewMode !== 'collections';

    if (viewMode === 'collections') {
      closePopover();
      toolbar.hidden = true;
      grid.hidden = true;
      find('.ap-empty').hidden = true;
      collHost.hidden = false;
      renderCollections(cards, allowS3);
      return;
    }

    toolbar.hidden = viewMode === 'catalog';
    grid.hidden = false;
    collHost.hidden = true;
    const key = JSON.stringify([viewMode, series, category, cards.map((c) => [c.id, c.uid, c.variant, !!(game.isCopyShielded ? game.isCopyShielded(c) : game.isShielded?.(c.id)), !!game.isPinned?.(c.id)])]);
    if (key !== drawKey) {
      drawKey = key;
      grid.innerHTML = visible.map(tile).join('');
      const empty = find('.ap-empty');
      empty.hidden = visible.length > 0;
      empty.innerHTML = cards.length
        ? 'Здесь пока нет карточек по выбранным фильтрам. <button type="button" class="ap-button" data-reset>Сбросить фильтры</button>'
        : 'Альбом пока пуст. <button type="button" class="ap-button" data-packs>Открыть паки</button>';
    }
    syncSelection();
  }

  function setFilter(key, value) {
    if (key === 'series') {
      series = value;
      if (value !== 'all') collSeries = value;
    } else {
      category = value;
      if (viewMode === 'collections') viewMode = value === 'catalog' ? 'catalog' : 'inventory';
    }
    status.textContent = '';
    update();
  }

  function formatCopyVariantLabel(copy) {
    const floatText = typeof copy.floatVal === 'number' ? ` · ${formatFloatState(copy.floatVal)}` : '';
    if (copy.variant === 'gold') return `★ Золото${floatText}`;
    if (copy.variant === 'chrome') return `✦ Хром${floatText}`;
    return `Обычная${floatText}`;
  }

  function openCard(id, trigger) {
    const copies = groups.get(id);
    if (!copies || !copies.length) return;
    const sortedCopies = game.compareCopies ? [...copies].sort(game.compareCopies) : [...copies];
    const item = sortedCopies[0];
    const hasDups = sortedCopies.length > 1;
    opener = trigger;
    popover.innerHTML = `
      <div class="ap-pop-head">
        <strong>${escape(item.name)}</strong>
        <button type="button" class="ap-pop-close" data-pop-close aria-label="Закрыть">×</button>
      </div>
      <div class="ap-pop-meta">${escape(item.rarity)} · ${escape(formatCardPower(item, item.variant))} · ${escape(formatCopyVariantLabel(item))} · ×${sortedCopies.length}</div>
      <div class="ap-pop-desc"><strong>${escape(item.move1[0])}</strong><br>${escape(item.move1[2])}</div>
      <div class="ap-pop-actions">
        <button type="button" class="ap-button ap-btn-primary" data-3d="${id}">Посмотреть в 3D</button>
        <button type="button" class="ap-button ap-btn-secondary" data-pin="${id}"></button>
        <button type="button" class="ap-button ap-btn-secondary" data-shield="${id}" aria-expanded="false"></button>
      </div>
      ${hasDups ? `
        <div class="ap-pop-copies" data-copies-panel hidden>
          <div class="ap-copy-quick">
            <button type="button" class="ap-copy-quick-btn" data-protect-best>Только самую дорогую</button>
            <button type="button" class="ap-copy-quick-btn is-clear" data-clear-shields hidden>Снять все</button>
          </div>
          <div class="ap-copy-list" data-copy-list></div>
        </div>
      ` : ''}`;
    const pin = popover.querySelector('[data-pin]');
    const shield = popover.querySelector('[data-shield]');
    const copiesPanel = popover.querySelector('[data-copies-panel]');
    const protectBestBtn = popover.querySelector('[data-protect-best]');
    const copyListEl = popover.querySelector('[data-copy-list]');
    const clearAllBtn = popover.querySelector('[data-clear-shields]');
    const isCopyLocked = (c) => Boolean(game.isCopyShielded ? game.isCopyShielded(c) : game.isShielded?.(id));
    let copiesOpen = false;

    const positionPopover = () => {
      const rect = trigger.getBoundingClientRect();
      const popW = popover.offsetWidth || popover.getBoundingClientRect().width;
      const popH = popover.offsetHeight || popover.getBoundingClientRect().height;
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const vh = document.documentElement.clientHeight || window.innerHeight;
      const pad = 12;
      const bottomPad = vw <= 880 ? 84 : pad;
      let left = rect.right + 10;
      if (left + popW > vw - pad) {
        left = rect.left - popW - 10;
      }
      if (left < pad) {
        left = Math.max(pad, Math.min(vw - popW - pad, rect.left + (rect.width - popW) / 2));
      }
      left = Math.max(pad, Math.min(vw - popW - pad, left));
      const top = Math.max(76, Math.min(vh - popH - bottomPad, rect.top));
      popover.style.left = `${Math.round(left)}px`;
      popover.style.top = `${Math.round(top)}px`;
    };

    const sync = () => {
      pin.textContent = game.isPinned(id) ? 'Убрать с витрины' : 'На витрину';
      if (window.DUELS_ENABLED === false) {
        shield.hidden = true;
        shield.style.display = 'none';
        if (copiesPanel) {
          copiesPanel.hidden = true;
          copiesPanel.style.display = 'none';
        }
        return;
      }
      shield.hidden = false;
      shield.style.display = '';
      const lockedFlags = sortedCopies.map(isCopyLocked);
      const shieldedCount = lockedFlags.filter(Boolean).length;
      const bestLocked = lockedFlags[0];
      if (!hasDups) {
        shield.textContent = bestLocked ? 'Снять защиту' : 'Защитить от дуэли';
        return;
      }
      shield.textContent = shieldedCount > 0
        ? `🛡 Защищено: ${shieldedCount}/${sortedCopies.length} ${copiesOpen ? '▴' : '▾'}`
        : `🛡 Защитить от дуэли ${copiesOpen ? '▴' : '▾'}`;
      shield.setAttribute('aria-expanded', String(copiesOpen));
      if (copiesPanel) copiesPanel.hidden = !copiesOpen;
      if (protectBestBtn) {
        protectBestBtn.disabled = bestLocked && shieldedCount === 1;
      }
      if (clearAllBtn) clearAllBtn.hidden = shieldedCount === 0;
      if (copyListEl && copiesOpen) {
        copyListEl.innerHTML = sortedCopies.map((copy, idx) => {
          const locked = lockedFlags[idx];
          const uid = copy.uid != null ? String(copy.uid) : '';
          return `<div class="ap-copy-row">
            <span class="ap-copy-meta">
              <span>${escape(formatCopyVariantLabel(copy))}</span>
              ${idx === 0 ? '<span class="ap-copy-best">лучшая</span>' : ''}
            </span>
            <button type="button" class="ap-copy-btn" data-copy-uid="${escape(uid)}" aria-pressed="${String(locked)}">${locked ? '🛡 Да' : 'Свободна'}</button>
          </div>`;
        }).join('');
      }
    };

    pin.addEventListener('click', () => { game.togglePin(id); sync(); update(); });
    shield.addEventListener('click', () => {
      if (!hasDups) {
        if (game.toggleCopyShield && item.uid != null) game.toggleCopyShield(item);
        else game.toggleShield(id);
        sync();
        update();
        return;
      }
      copiesOpen = !copiesOpen;
      sync();
      positionPopover();
    });
    if (protectBestBtn) {
      protectBestBtn.addEventListener('click', () => {
        game.protectOnlyBest?.(id);
        sync();
        update();
      });
    }
    if (copyListEl) {
      copyListEl.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-copy-uid]');
        if (!btn) return;
        const uid = btn.dataset.copyUid;
        const copy = sortedCopies.find((c) => String(c.uid) === uid);
        if (!copy || !game.toggleCopyShield) return;
        game.toggleCopyShield(copy);
        sync();
        update();
      });
    }
    if (clearAllBtn) {
      clearAllBtn.addEventListener('click', () => {
        game.clearShields?.(id);
        sync();
        update();
      });
    }
    popover.querySelector('[data-3d]').addEventListener('click', () => {
      const copy = game.best(groups.get(id) || []);
      closePopover();
      if (dialog.open) dialog.close();
      if (copy) game.inspect(copy);
    });
    popover.querySelector('[data-pop-close]').addEventListener('click', () => closePopover(true));
    sync();

    popover.hidden = false;
    popOpenedAt = Date.now();
    popScrollTop = grid.scrollTop;
    positionPopover();
    popover.querySelector('.ap-pop-actions .ap-button, [data-pop-close]')?.focus({ preventScroll: true });
  }

  function openDelete(trigger) {
    if (!selected.size) return;
    opener = trigger;
    find('#ap-dialog-title').textContent = 'Удалить карты?';
    const rows = [...selected].map((id) => {
      const copies = groups.get(id);
      return `<label class="ap-delete-row">${escape(copies[0].name)}
        <input type="number" data-delete-count="${id}" aria-label="Сколько удалить — ${escape(copies[0].name)}" min="1" max="${copies.length}" value="1" required>
      </label>`;
    }).join('');
    find('[data-dialog-body]').innerHTML = `
      <form class="ap-delete-form"><p>Будут удалены копии с наименьшей ценностью.</p>
        <div class="ap-delete-list">${rows}</div><p class="ap-delete-error" role="status"></p>
        <div class="ap-dialog-actions">
          <button type="button" class="ap-button" data-close>Отмена</button>
          <button type="submit" class="ap-button ap-danger">Удалить</button>
        </div>
      </form>`;
    dialog.showModal();
  }

  dialog.addEventListener('cancel', (event) => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    if (opener?.isConnected && !opener.disabled) opener.focus();
    else find('[data-craft]').focus();
    opener = null;
  });

  root.addEventListener('submit', async (event) => {
    if (!event.target.matches('.ap-delete-form')) return;
    event.preventDefault();
    if (busy) return;
    const form = event.target;
    const counts = [...form.querySelectorAll('[data-delete-count]')].map(
      (input) => [input.dataset.deleteCount, input.valueAsNumber]
    );
    busy = true;
    form.querySelectorAll('button, input').forEach((control) => { control.disabled = true; });
    let result;
    try { result = await game.remove(counts); } catch { /* Leave the selection intact for a retry. */ }
    busy = false;
    if (!result) {
      form.querySelector('.ap-delete-error').textContent = 'Не удалось удалить карты. Обнови выбор и попробуй ещё раз.';
      form.querySelectorAll('button, input').forEach((control) => { control.disabled = false; });
      return;
    }
    selected.clear();
    status.textContent = `Удалено: ${counts.reduce((sum, [, n]) => sum + n, 0)}.`;
    dialog.close();
    update();
  });

  root.addEventListener('change', (event) => {
    const input = event.target;
    if (input.matches('[data-select-series]')) setFilter('series', input.value);
    if (input.matches('[data-select-category]')) setFilter('category', input.value);
    if (input.matches('[data-select-all]')) {
      visible.filter((card) => groups.has(card.id)).forEach(({ id }) => {
        if (input.checked) selected.add(id);
        else selected.delete(id);
      });
      syncSelection();
    }
    if (input.dataset.cardSelect) {
      if (input.checked) selected.add(input.dataset.cardSelect);
      else selected.delete(input.dataset.cardSelect);
      syncSelection();
    }
  });

  root.addEventListener('click', async (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    window.__prismaHaptic?.('tap');
    const data = button.dataset;
    if (data.albumMode) {
      const m = data.albumMode;
      if (m === 'collections') {
        viewMode = 'collections';
        if (series !== 'all') collSeries = series;
      } else if (m === 'catalog') {
        viewMode = 'catalog';
        category = 'catalog';
      } else {
        viewMode = 'inventory';
        if (category === 'catalog') category = 'all';
      }
      status.textContent = '';
      update();
      return;
    }
    if (data.collSeries) {
      collSeries = data.collSeries;
      update();
      return;
    }
    if (data.collTrack) {
      collTrack = data.collTrack;
      update();
      return;
    }
    if (data.collUpgrade) {
      game.openUpgraderForCard?.(data.collUpgrade, collTrack);
      return;
    }
    if (data.collInspect) {
      const cards = game.getCards();
      const map = getTrackOwnedMap(cards, collSeries, collTrack);
      const copies = map.get(data.collInspect);
      if (copies && copies.length) game.inspect(game.best(copies));
      return;
    }
    if (data.claimMs && !busy && game.claimCollection) {
      busy = true;
      button.disabled = true;
      button.textContent = 'Начисляем...';
      try {
        const res = await game.claimCollection(collSeries, collTrack, Number(data.claimMs));
        if (res?.ok) {
          const rw = res.reward;
          status.textContent = `Награда получена: +${rw.coins.toLocaleString('ru-RU')} 🪙${rw.packs > 0 ? ` и +${rw.packs} ${pluralPack(rw.packs)}` : ''}!`;
        } else if (res?.error) {
          status.textContent = res.error;
        }
      } finally {
        busy = false;
        collDrawKey = '';
        update();
      }
      return;
    }
    if (data.filter) setFilter(data.filter, data.value);
    if (data.inspect) openCard(data.inspect, button);
    if (data.close !== undefined && !busy) dialog.close();
    if (data.craft !== undefined) game.openCraft();
    if (data.delete !== undefined) openDelete(button);
    if (data.packs !== undefined) game.openPacks();
    if (data.reset !== undefined) {
      series = 'all';
      setFilter('category', 'all');
    }
  });
  grid.addEventListener('scroll', () => {
    if (Date.now() - popOpenedAt < 260 && Math.abs(grid.scrollTop - popScrollTop) < 28) return;
    closePopover();
  }, { passive: true });
  root.closest('.panel-view')?.addEventListener('scroll', closePopover, { passive: true });
  document.addEventListener('pointerdown', (event) => {
    if (popover.hidden) return;
    if (popover.contains(event.target) || event.target.closest('.ap-card-open')) return;
    closePopover();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !popover.hidden) closePopover(true);
  });
  return { update };
}
