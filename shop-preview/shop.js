const catalog = [
  { id: 's1', number: 1, name: 'Мусор Дроп', tag: 'Серия 01', description: 'Базовый пак с картами первой серии.', image: './art/pack-front.jpg?v=2', glow: '#3f4654' },
  { id: 's2', number: 2, name: 'Свалка игрушек', tag: 'Серия 02', description: 'Коллекция игрушек с картами второй серии.', image: './art/pack-front-s2.jpg?v=3', glow: '#704331' },
  { id: 's3', number: 3, name: 'Жёлтый Снег', tag: 'Серия 03', description: 'Зимняя коллекция с картами третьей серии.', image: './art/pack-front-s3.jpg?v=3', glow: '#38bdf8' },
  { id: 's4', number: 4, name: 'Серия 04', tag: 'Серия 04', description: 'Серия пока закрыта.', image: './art/pack-front-s4.jpg?v=1', glow: '#3f4654', locked: true }
];

const format = new Intl.NumberFormat('ru-RU');
const button = (label, classes = '', attributes = '') =>
  `<button type="button" class="store-button ${classes}" ${attributes}>${label}</button>`;

export function createShop(root, { unitPrice, coinIcon, readBalance, readCapacity, purchase }) {
  let featuredIndex = 0;
  let filter = 'all';
  let selected = null;
  let quantity = 1;
  let purchasing = false;

  root.classList.add('shop-preview');
  root.innerHTML = `
    <header class="store-header">
      <div><h1>Магазин</h1><p>Покупай паки и пополняй альбом</p></div>
    </header>
    <section class="store-hero" aria-label="Серии в магазине">
      ${button('‹', 'store-arrow prev', 'data-slide="-1" aria-label="Предыдущий баннер"')}
      <div class="store-hero-copy" aria-live="polite"></div>
      <div class="store-hero-art" aria-hidden="true"></div>
      ${button('›', 'store-arrow next', 'data-slide="1" aria-label="Следующий баннер"')}
    </section>
    <nav class="store-pages" aria-label="Выбор баннера">
      ${catalog.map((item, index) => `<button type="button" class="store-page" data-page="${index}" aria-label="${item.tag}"></button>`).join('')}
    </nav>
    <section aria-labelledby="store-catalog-heading">
      <div class="store-toolbar">
        <h2 id="store-catalog-heading">Паки в магазине</h2>
        <div class="store-filters" role="group" aria-label="Фильтр по серии">
          ${button('Все', '', 'data-filter="all"')}
          ${catalog.filter((item) => !item.locked).map((item) => button(item.tag, '', `data-filter="${item.id}"`)).join('')}
        </div>
        <select class="store-sort" aria-label="Сортировка паков">
          <option value="default">По умолчанию</option>
          <option value="newest">Сначала новые</option>
          <option value="title">По названию</option>
        </select>
      </div>
      <div class="store-catalog"></div>
      <p role="status" class="store-status"></p>
    </section>
    <dialog class="store-dialog" aria-labelledby="store-dialog-heading">
      ${button('×', 'store-close', 'data-close aria-label="Закрыть"')}
      <h2 id="store-dialog-heading"></h2>
      <p data-description></p>
      <div data-purchase-fields>
        <div class="store-stepper" role="group" aria-label="Количество паков">
          ${button('−', '', 'data-quantity="-1" aria-label="Уменьшить количество"')}
          <output aria-live="polite"></output>
          ${button('+', '', 'data-quantity="1" aria-label="Увеличить количество"')}
        </div>
        <div class="store-price">Итого ${coinIcon} <strong data-total></strong></div>
        <p data-purchase-message role="status"></p>
      </div>
      <div class="store-actions">${button('Отмена', '', 'data-cancel')}${button('Купить', 'is-primary', 'data-confirm')}</div>
    </dialog>
  `;

  const find = (selector) => root.querySelector(selector);
  const dialog = find('dialog');
  const sort = find('.store-sort');
  const status = find('.store-status');

  function renderBanner() {
    const featured = catalog[featuredIndex];
    find('.store-hero').style.setProperty('--hero-glow', featured.glow);
    find('.store-hero-copy').innerHTML = `
      <h2>${featured.locked ? 'Готовим новый пак' : featured.tag + ' в магазине!'}</h2>
      <p>${featured.description}</p>
      ${button(featured.locked ? 'Подробнее →' : 'Купить паки →', 'is-primary', 'data-featured')}
    `;
    const artStack = [...catalog.filter((item) => item !== featured).slice(0, 2), featured];
    const artEl = find('.store-hero-art');
    const copyEl = find('.store-hero-copy');
    artEl.innerHTML = artStack.map((item) => `<img src="${item.image}" alt="" loading="lazy">`).join('');
    artEl.classList.remove('is-entering');
    copyEl.classList.remove('is-entering');
    void artEl.offsetWidth;
    artEl.classList.add('is-entering');
    copyEl.classList.add('is-entering');
    root.querySelectorAll('[data-page]').forEach((dot) =>
      dot.setAttribute('aria-current', String(Number(dot.dataset.page) === featuredIndex))
    );
  }

  function renderCatalog() {
    const visible = catalog.filter((item) => filter === 'all' || item.id === filter);
    if (sort.value === 'newest') visible.sort((a, b) => Number(!!a.locked) - Number(!!b.locked) || b.number - a.number);
    if (sort.value === 'title') visible.sort((a, b) => Number(!!a.locked) - Number(!!b.locked) || a.name.localeCompare(b.name, 'ru'));
    root.querySelectorAll('[data-filter]').forEach((control) =>
      control.setAttribute('aria-pressed', String(control.dataset.filter === filter))
    );
    find('.store-catalog').innerHTML = visible.map((item) => `
      <article class="store-pack">
        <img src="${item.image}" alt="">
        <div>
          <h3>${item.name}</h3><span class="store-tag">${item.tag}</span>
          <p>${item.description}</p>
          ${item.locked ? '' : `<div class="store-price">${coinIcon} ${format.format(unitPrice)}</div>`}
          ${button(item.locked ? 'Подробнее' : 'Купить', item.locked ? '' : 'is-primary', `data-item="${item.id}" aria-label="${item.locked ? 'Подробнее' : 'Купить'} — ${item.name}"`)}
        </div>
      </article>
    `).join('');
  }

  function updatePurchase() {
    if (!dialog.open || !selected || selected.locked) return;
    const balance = readBalance();
    const totalPrice = quantity * unitPrice;
    const capacity = readCapacity();
    const shortage = Math.max(0, totalPrice - balance);
    find('output').textContent = `${quantity} шт.`;
    find('[data-total]').textContent = format.format(totalPrice);
    find('[data-quantity="-1"]').disabled = purchasing || quantity <= 1;
    find('[data-quantity="1"]').disabled = purchasing || quantity >= Math.min(50, capacity);
    find('[data-confirm]').disabled = purchasing || shortage > 0 || quantity > capacity;
    find('[data-confirm]').textContent = purchasing ? 'Покупаем…' : 'Купить';
    find('[data-close]').disabled = purchasing;
    find('[data-cancel]').disabled = purchasing;
    const message = quantity > capacity ? 'В инвентаре не хватает места.' :
      shortage ? `Не хватает ${format.format(shortage)} жетонов.` : '';
    find('[data-purchase-message]').textContent = message;
  }

  function openDetails(item) {
    selected = item;
    quantity = 1;
    find('#store-dialog-heading').textContent = item.name;
    find('[data-description]').textContent = item.locked ? 'Даты выхода пока нет. Пак недоступен для покупки.' : item.description;
    find('[data-purchase-fields]').hidden = !!item.locked;
    find('[data-confirm]').hidden = !!item.locked;
    find('[data-cancel]').textContent = item.locked ? 'Понятно' : 'Отмена';
    dialog.showModal();
    updatePurchase();
  }

  dialog.addEventListener('cancel', (event) => {
    if (purchasing) event.preventDefault();
  });
  root.addEventListener('click', async (event) => {
    const control = event.target.closest('button');
    if (!control || control.disabled) return;
    const { slide, page, featured, filter: nextFilter, item, quantity: step, close, cancel, confirm } = control.dataset;
    if (slide !== undefined || page !== undefined) {
      featuredIndex = page === undefined
        ? (featuredIndex + Number(slide) + catalog.length) % catalog.length
        : Number(page);
      renderBanner();
    } else if (featured !== undefined || item !== undefined) {
      openDetails(featured !== undefined ? catalog[featuredIndex] : catalog.find((entry) => entry.id === item));
    } else if (nextFilter !== undefined) {
      filter = nextFilter;
      renderCatalog();
    } else if (step !== undefined) {
      quantity = Math.max(1, Math.min(50, readCapacity(), quantity + Number(step)));
      updatePurchase();
    } else if (close !== undefined || cancel !== undefined) {
      if (!purchasing) dialog.close();
    } else if (confirm !== undefined && !purchasing && selected && !selected.locked) {
      purchasing = true;
      updatePurchase();
      let result;
      try { result = await purchase(selected.id, quantity); } catch { /* Report below so the player can retry. */ }
      purchasing = false;
      updatePurchase();
      if (!result) {
        find('[data-purchase-message]').textContent = 'Покупка не прошла. Проверь баланс и попробуй ещё раз.';
        return;
      }
      dialog.close();
      status.innerHTML = `${selected.name} · паков добавлено: ${result.bought}. <button type="button" class="store-button is-primary" style="margin-left:8px;min-height:28px;padding:3px 12px;font-size:12px;" data-go-packs>Открыть паки →</button>`;
    } else if (control.dataset.goPacks !== undefined) {
      document.getElementById('tab-open')?.click();
    }
  });
  sort.addEventListener('change', renderCatalog);

  renderBanner();
  renderCatalog();
  updatePurchase();
  return { update: updatePurchase };
}
