const baseSeriesOptions = [
  ['all', 'Все серии'], ['s1', 'Серия 01'], ['s2', 'Серия 02']
];
const categoryOptions = [
  ['all', 'Все карты'], ['new', 'Новые'], ['rare', 'Редкие и выше'], ['dups', 'Дубликаты'], ['catalog', 'Каталог']
];
const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));

const checkbox = (attrs) => `<input type="checkbox" ${attrs}>`;

export function mountAlbum(root, game) {
  let series = 'all';
  let category = 'all';
  let groups = new Map();
  let visible = [];
  let recent = new Set();
  let drawKey = '';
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
      <div class="ap-toolbar">
        <label class="ap-selection">${checkbox('data-select-all aria-label="Выбрать все видимые карты"')}<span data-selected aria-live="polite">Выбрано: 0</span></label>
        <span class="ap-duplicates" data-duplicates></span>
        <button type="button" class="ap-button" data-craft>Крафт</button>
        <button type="button" class="ap-button ap-danger" data-delete disabled>Удалить</button>
      </div>
      <p class="ap-status" role="status"></p>
      <div class="ap-grid"></div>
      <div class="ap-empty" hidden></div>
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
  const status = find('.ap-status');
  let popOpenedAt = 0;
  let popScrollTop = 0;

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
    const shieldedCount = stack.filter((c) => (game.isCopyShielded ? game.isCopyShielded(c) : game.isShielded?.(card.id))).length;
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
          <span class="ap-stat">${escape(card.stat.replace('VIBE', 'СИЛА'))}</span>
        </span>
        ${stack.length > 1 ? `<span class="ap-stack">×${stack.length}</span>` : ''}
        ${(pinned || shieldedCount > 0) ? `<span class="ap-card-flags" aria-hidden="true">${pinned ? '<span class="ap-flag-pill is-pin" title="На витрине">★</span>' : ''}${shieldedCount > 0 ? `<span class="ap-flag-pill is-shield" title="${escape(shieldTitle)}">${shieldText}</span>` : ''}</span>` : ''}
        <span class="ap-card-bottom">
          <span class="ap-move">${escape(card.move1[0])}</span>
          <span class="ap-card-tags">
            <span aria-label="${card.stars} звёзд">${best.variant === 'gold' ? '★ ЗОЛОТО' : best.variant === 'chrome' ? '✦ ХРОМ' : '★'.repeat(card.stars)}</span>
            <span>${escape(card.rarity)}</span>
          </span>
        </span>
      </button>
      ${checkbox(`class="ap-card-select" data-card-select="${card.id}" aria-label="Выбрать карту «${escape(card.name)}»"`)}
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
    const owned = [...groups.values()].map((copies) => copies[0]);
    const inSeries = (card) => series === 'all' || game.getSeries(card) === series;
    const filtered = owned.filter(inSeries);
    const available = {
      all: filtered,
      new: filtered.filter((card) => recent.has(card.id)),
      rare: filtered.filter((card) => card.tier !== 'common'),
      dups: filtered.filter((card) => groups.get(card.id).length > 1),
      catalog: game.deck.filter((card) => (allowS3 || game.getSeries(card) !== 's3') && inSeries(card))
    };
    visible = available[category];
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
    const key = JSON.stringify([series, category, cards.map((c) => [c.id, c.uid, c.variant, !!(game.isCopyShielded ? game.isCopyShielded(c) : game.isShielded?.(c.id)), !!game.isPinned?.(c.id)])]);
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
    if (key === 'series') series = value;
    else category = value;
    status.textContent = '';
    update();
  }

  function formatCopyVariantLabel(copy) {
    const floatText = typeof copy.floatVal === 'number' ? ` · ${copy.floatVal.toFixed(3)}` : '';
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
      <div class="ap-pop-meta">${escape(item.rarity)} · ${escape(item.stat.replace('VIBE', 'СИЛА'))} · ×${sortedCopies.length}</div>
      <div class="ap-pop-desc"><strong>${escape(item.move1[0])}</strong><br>${escape(item.move1[2])}</div>
      <div class="ap-pop-actions">
        <button type="button" class="ap-button" data-pin="${id}"></button>
        <button type="button" class="ap-button" data-shield="${id}"></button>
        <button type="button" class="ap-button" data-3d="${id}">Посмотреть в 3D</button>
      </div>
      ${hasDups ? `
        <details class="ap-pop-copies">
          <summary data-copy-summary></summary>
          <div class="ap-copy-list" data-copy-list></div>
          <button type="button" class="ap-button ap-copy-clear" data-clear-shields hidden>Снять защиту со всех</button>
        </details>
      ` : ''}`;
    const pin = popover.querySelector('[data-pin]');
    const shield = popover.querySelector('[data-shield]');
    const copySummary = popover.querySelector('[data-copy-summary]');
    const copyListEl = popover.querySelector('[data-copy-list]');
    const clearAllBtn = popover.querySelector('[data-clear-shields]');
    const copiesDetails = popover.querySelector('.ap-pop-copies');
    const isCopyLocked = (c) => Boolean(game.isCopyShielded ? game.isCopyShielded(c) : game.isShielded?.(id));

    const positionPopover = () => {
      const rect = trigger.getBoundingClientRect();
      const popRect = popover.getBoundingClientRect();
      const pad = 12;
      const bottomPad = window.innerWidth <= 880 ? 84 : pad;
      let left = rect.right + 10;
      if (left + popRect.width > window.innerWidth - pad) {
        left = rect.left - popRect.width - 10;
      }
      if (left < pad) {
        left = Math.max(pad, Math.min(window.innerWidth - popRect.width - pad, rect.left + (rect.width - popRect.width) / 2));
      }
      const top = Math.max(76, Math.min(window.innerHeight - popRect.height - bottomPad, rect.top));
      popover.style.left = `${Math.round(left)}px`;
      popover.style.top = `${Math.round(top)}px`;
    };

    const sync = () => {
      pin.textContent = game.isPinned(id) ? 'Убрать с витрины' : 'На витрину';
      const lockedFlags = sortedCopies.map(isCopyLocked);
      const shieldedCount = lockedFlags.filter(Boolean).length;
      const bestLocked = lockedFlags[0];
      if (!hasDups) {
        shield.textContent = bestLocked ? 'Снять защиту' : 'Защитить от дуэли';
        return;
      }
      if (shieldedCount === sortedCopies.length) {
        shield.textContent = '🛡 Защитить только лучшую';
      } else if (bestLocked && shieldedCount === 1) {
        shield.textContent = '🛡 Снять защиту с лучшей';
      } else if (bestLocked) {
        shield.textContent = '🛡 Оставить только лучшую';
      } else {
        shield.textContent = '🛡 Защитить самую дорогую';
      }
      if (copySummary) {
        copySummary.textContent = `Выбрать копии (${shieldedCount}/${sortedCopies.length} под 🛡)`;
      }
      if (copyListEl) {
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
      if (clearAllBtn) clearAllBtn.hidden = shieldedCount === 0;
    };

    pin.addEventListener('click', () => { game.togglePin(id); sync(); update(); });
    shield.addEventListener('click', () => {
      if (!hasDups) {
        if (game.toggleCopyShield && item.uid != null) game.toggleCopyShield(item);
        else game.toggleShield(id);
      } else {
        const lockedFlags = sortedCopies.map(isCopyLocked);
        const shieldedCount = lockedFlags.filter(Boolean).length;
        const bestLocked = lockedFlags[0];
        if (bestLocked && shieldedCount === 1) {
          game.toggleCopyShield(item);
        } else {
          game.protectOnlyBest(id);
        }
      }
      sync();
      update();
    });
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
    if (copiesDetails) {
      copiesDetails.addEventListener('toggle', positionPopover);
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

  root.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const data = button.dataset;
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
