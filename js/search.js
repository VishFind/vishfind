(() => {
  'use strict';

  const input = document.getElementById('q');
  const submitBtn = document.getElementById('btn-submit');
  const newQueryBtn = document.getElementById('btn-new-query');
  const saveQueryBtn = document.getElementById('btn-save-query');
  const queryActions = document.getElementById('query-actions');
  const photoBtn = document.getElementById('btn-photo');
  const fileInput = document.getElementById('file-input');
  const preview = document.getElementById('photo-preview');
  const previewImg = document.getElementById('photo-img');
  const photoMeta = document.getElementById('photo-meta');
  const photoClear = document.getElementById('photo-clear');
  const statusEl = document.getElementById('status');
  const resultsBody = document.getElementById('results-body');
  const resultsSection = document.getElementById('results');
  const dropzone = document.getElementById('dropzone');
  const ready = document.getElementById('ready');
  const readyLabel = document.getElementById('ready-label');
  const hero = document.getElementById('hero');
  const examplesEl = document.getElementById('examples');
  const adBody = document.getElementById('ad-body');
  const sheetEl = document.getElementById('app-sheet');
  const sheetTitle = document.getElementById('sheet-title');
  const sheetToolbar = document.getElementById('sheet-toolbar');
  const sheetBody = document.getElementById('sheet-body');
  const btnSaved = document.getElementById('btn-saved');
  const btnHistory = document.getElementById('btn-history');
  const userCriteriaHost = document.getElementById('quick-chips');
  const Criteria = window.VishFindCriteria || null;
  const webSearchOpt = document.getElementById('opt-web-search');
  const webSearchHint = document.getElementById('web-search-opt-hint');

  if (!input || !submitBtn || !resultsBody) return;

  let sheetMode = null;
  let sheetOpener = null;
  let sheetScrollY = 0;
  let criteriaApi = null;

  const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  const MAX_FILE = 8 * 1024 * 1024;
  const MAX_DATA = 6 * 1024 * 1024;
  const MAX_SIDE = 1024; // ТЗ: длинная сторона ≤ 1024 px
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let imageDataUrl = null;
  let busy = false;
  let aiEnabled = false;
  /** Фото можно отправлять: AI включён и нет исчерпанного лимита платного этапа. */
  let photoVisionAvailable = false;
  let ebayConfigured = false;
  /** Серверная возможность WEB_SEARCH (не включает поиск сама по себе). */
  let webSearchServerEnabled = false;
  function criteriaMountOpts() {
    return {};
  }
  let lastData = null;
  let lastArgs = null;
  let searchSeq = 0;
  let activeAbort = null;
  let userScrolledDuringSearch = false;
  let scrollGuardBound = false;
  /** После успешного vision не шлём image повторно при смене бюджета/сортировки. */
  let photoAnalysisDone = false;
  /** Снимок критериев до отправки фото. */
  let criteriaBeforePhoto = null;
  /** Снимок сразу после успешного vision — для полевого сравнения при удалении фото. */
  let criteriaAfterPhoto = null;
  /** Клиентский фильтр групп уже полученных ссылок: all|official|reseller|other|marketplace */
  let linkGroupFilter = 'all';

  const Saved = window.VishFindSaved || null;

  const SOURCE_TEMPLATES = {
    ozon: 'https://www.ozon.ru/search/?text={q}',
    wildberries: 'https://www.wildberries.ru/catalog/0/search.aspx?search={q}',
    yandex_market: 'https://market.yandex.ru/search?text={q}',
    avito: 'https://www.avito.ru/all?q={q}',
    lamoda: 'https://www.lamoda.ru/catalogsearch/result/?q={q}',
    zara: 'https://www.zara.com/ru/ru/search?searchTerm={q}',
    ebay: 'https://www.ebay.com/sch/i.html?_nkw={q}',
  };

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function isTechDebugOn() {
    try {
      if (new URLSearchParams(window.location.search).get('debug') === '1') return true;
      return localStorage.getItem('vishfind-tech-debug') === '1';
    } catch (_) {
      return false;
    }
  }

  function renderTechDebug(data, meta) {
    let box = document.getElementById('tech-debug');
    if (!isTechDebugOn()) {
      if (box) box.remove();
      return;
    }
    if (!box) {
      box = el('aside', 'tech-debug glass');
      box.id = 'tech-debug';
      box.setAttribute('aria-label', 'Техническая диагностика');
      const results = document.getElementById('results');
      if (results) results.prepend(box);
      else document.body.appendChild(box);
    }
    const p = (data && data.parsed) || {};
    const sources = Array.isArray(data && data.sources) ? data.sources : [];
    const lines = [
      'seq=' + (meta && meta.seq) + ' · ' + (meta && meta.ms) + ' ms',
      'priority=' + !!(meta && meta.attributes_priority),
      'clear=' + ((((meta && meta.clear_attributes) || []).join(',')) || '—'),
      'budget_min=' + (p.budget_min == null ? '∅' : p.budget_min) + ' budget_max=' + (p.budget_max == null ? '∅' : p.budget_max),
      'colors=' + (Array.isArray(p.colors) ? p.colors.join('|') : p.color || '∅'),
      'sizes=' + (Array.isArray(p.sizes) ? p.sizes.join('|') : p.size || '∅'),
      'phrase=' + (p.search_phrase || '∅'),
    ];
    sources.slice(0, 8).forEach((s) => {
      const applied = (s.applied_filters || []).join(',') || '—';
      const manual = (s.unsupported_filters || []).join(',') || '—';
      lines.push(s.id + ': applied[' + applied + '] manual[' + manual + '] ' + (s.verification_level || ''));
    });
    box.replaceChildren();
    box.appendChild(el('h2', null, 'Диагностика'));
    box.appendChild(el('p', 'tech-debug-note', 'Включено ?debug=1 или localStorage vishfind-tech-debug=1. Секреты и фото не пишем.'));
    const pre = el('pre', 'tech-debug-pre', lines.join('\n'));
    box.appendChild(pre);
  }

  function setStatus(msg, kind) {
    if (!msg) {
      statusEl.hidden = true;
      statusEl.textContent = '';
      statusEl.className = 'status';
      return;
    }
    statusEl.hidden = false;
    statusEl.textContent = msg;
    statusEl.className = 'status' + (kind === 'error' ? ' is-error' : kind === 'ok' ? ' is-ok' : '');
  }

  function setBusy(v) {
    busy = v;
    submitBtn.disabled = v;
    input.disabled = v;
    if (photoBtn) photoBtn.disabled = v || !photoVisionAvailable;
    // «Новый запрос» остаётся доступной, чтобы отменить текущий поиск.
    if (newQueryBtn) newQueryBtn.disabled = false;
    if (saveQueryBtn) saveQueryBtn.disabled = !lastData;
    submitBtn.textContent = v ? 'Ищем…' : 'Искать';
    const analyzing = !!(v && imageDataUrl && photoVisionAvailable);
    if (analyzing) setPhotoStatus('analyzing');
    else if (!v && imageDataUrl && preview && !preview.classList.contains('is-fail')) setPhotoStatus('ready');
  }

  function setQueryActionsVisible(visible) {
    if (queryActions) queryActions.hidden = !visible;
    if (saveQueryBtn) saveQueryBtn.disabled = !visible || !lastData;
  }

  function setNewQueryVisible(visible) {
    setQueryActionsVisible(visible);
  }

  function saveCurrentQuery() {
    const p = (lastData && lastData.parsed) || {};
    const text =
      (lastArgs && lastArgs.query) ||
      input.value.trim() ||
      p.search_phrase ||
      '';
    if (!text) {
      setStatus('Нечего сохранять: запрос пустой.', 'error');
      return;
    }
    addSaved({
      type: 'query',
      item: thingName(p, text, !!(lastData && lastData.photo_used)),
      title: thingName(p, text, !!(lastData && lastData.photo_used)),
      query: text,
      search_type: lastData && lastData.photo_used ? 'photo' : 'text',
    });
  }

  function resetCurrentSearch() {
    // Отмена текущего запроса + инвалидация позднего ответа (searchSeq).
    searchSeq += 1;
    if (activeAbort) {
      try { activeAbort.abort('reset'); } catch (_) { /* ignore */ }
      activeAbort = null;
    }

    input.value = '';
    lastData = null;
    lastArgs = null;
    photoAnalysisDone = false;
    setPickedOffers([]);

    if (criteriaApi && criteriaApi.destroy) {
      try { criteriaApi.destroy(); } catch (_) { /* ignore */ }
    }
    if (Criteria && userCriteriaHost) {
      criteriaApi = Criteria.mount(userCriteriaHost, Criteria.emptyState(), criteriaMountOpts());
    } else {
      criteriaApi = null;
    }

    if (previewImg && previewImg.src && String(previewImg.src).startsWith('blob:')) {
      try { URL.revokeObjectURL(previewImg.src); } catch (_) { /* ignore */ }
    }
    clearPhoto();

    resultsBody.replaceChildren();
    if (resultsSection) resultsSection.hidden = true;
    setNewQueryVisible(false);
    linkGroupFilter = 'all';
    const compareSlot = document.getElementById('compare-slot');
    if (compareSlot) compareSlot.replaceChildren();
    const tech = document.getElementById('tech-debug');
    if (tech) tech.remove();

    renderSmartHints(null, false, false);
    if (examplesEl) examplesEl.hidden = false;
    setStatus('');
    setBusy(false);
    closeSheet();
    document.querySelectorAll('.ad-slot.is-ad').forEach((row) => row.classList.remove('is-ad'));

    try {
      const u = new URL(window.location.href);
      ['q', 'query', 'brand', 'brands', 'color', 'size', 'budget', 'budget_min', 'budget_max'].forEach((k) => {
        u.searchParams.delete(k);
      });
      history.replaceState(null, '', u.pathname + (u.search || ''));
    } catch (_) { /* ignore */ }

    focusQuery();
  }

  function setPhotoStatus(kind) {
    if (!preview || !photoMeta) return;
    preview.classList.remove('is-ready', 'is-analyzing', 'is-fail');
    preview.hidden = false;
    if (kind === 'ready') {
      preview.classList.add('is-ready');
      photoMeta.textContent = 'Фото готово';
    } else if (kind === 'analyzing') {
      preview.classList.add('is-analyzing');
      photoMeta.textContent = 'Анализ';
    } else if (kind === 'fail') {
      preview.classList.add('is-fail');
      photoMeta.textContent = 'Фото не разобрано';
    }
  }

  function formatBudget(n) {
    return 'до ' + Number(n).toLocaleString('ru-RU') + ' ₽';
  }

  function formatPriceRange(p) {
    const min = p && p.budget_min != null ? Number(p.budget_min) : null;
    const max =
      p && p.budget_max != null
        ? Number(p.budget_max)
        : p && p.budget != null
          ? Number(p.budget)
          : null;
    const bits = [];
    if (Number.isFinite(min)) bits.push('от ' + min.toLocaleString('ru-RU'));
    if (Number.isFinite(max)) bits.push('до ' + max.toLocaleString('ru-RU'));
    if (!bits.length) return '';
    return bits.join(' ') + ' ₽';
  }

  function summaryLine(p) {
    const bits = [];
    if (p.category) bits.push(p.category);
    if (p.color) bits.push(p.color);
    if (p.brand) bits.push(p.brand);
    const price = formatPriceRange(p);
    if (price) bits.push(price);
    if (p.size) bits.push(String(p.size));
    if (p.movie && p.movie.title) bits.push(p.movie.title);
    return bits.length ? bits.join(' · ') : 'Параметры почти не распознаны';
  }

  function renderPhotoAttrs(photo) {
    if (!photo || typeof photo !== 'object') return null;
    const rows = [
      ['Тип', photo.garment_type],
      ['Подтип', photo.subtype],
      ['Цвет', [photo.color_primary].concat(photo.color_extra || []).filter(Boolean).join(', ')],
      ['Материал', photo.material],
      ['Узор', photo.pattern],
      ['Воротник', photo.collar],
      ['Застёжка', photo.closure],
      ['Карманы', photo.pockets],
      ['Длина', photo.length],
      ['Крой', photo.fit],
      ['Детали', photo.hardware_and_details],
      ['Эпоха / стиль', photo.era_or_style],
      ['Текст на фото', Array.isArray(photo.visible_text) ? photo.visible_text.join(' · ') : ''],
      ['Бренд (только если виден)', photo.brand],
      ['Модель (только если читается)', photo.model_name],
      ['Описание', photo.description],
    ];
    const dl = el('dl', 'photo-attrs');
    let any = false;
    rows.forEach(([label, val]) => {
      if (val == null || val === '') return;
      any = true;
      dl.appendChild(el('dt', null, label));
      dl.appendChild(el('dd', null, String(val)));
    });
    return any ? dl : null;
  }

  function criterionField(key, label, value, type) {
    const item = el('div', 'criterion');
    item.dataset.key = key;
    const top = el('div', 'criterion-top');
    top.appendChild(el('span', 'criteria-label', label));
    const remove = el('button', 'chip-remove', 'Убрать');
    remove.type = 'button';
    remove.addEventListener('click', () => item.remove());
    top.appendChild(remove);
    item.appendChild(top);
    const inp = document.createElement('input');
    inp.type = type || 'text';
    inp.value = value;
    inp.dataset.key = key;
    inp.setAttribute('aria-label', label);
    item.appendChild(inp);
    return item;
  }

  function renderRecognizedSummary(p, data, options) {
    const opts = options || {};
    const panel = el('div', opts.embedded ? 'recog-summary' : 'criteria-panel glass recog-summary');
    if (!opts.embedded) panel.appendChild(el('h2', null, 'Что распозналось'));

    panel.appendChild(el('p', 'source-passed-label', '1. Распознано и выбрано'));
    const line = summaryLine(p);
    panel.appendChild(el('p', 'criterion-value', line || 'Нет структурированных признаков.'));
    if (data && data.photo_used && data.photo) {
      const fullBits = [
        data.photo.description,
        data.photo.hardware_and_details,
        data.photo.closure,
        data.photo.pockets,
        data.photo.fit,
        data.photo.pattern,
      ].filter(Boolean);
      if (fullBits.length) {
        panel.appendChild(
          el('p', 'understood-phrase', 'Полный разбор фото: ' + fullBits.join('; '))
        );
      }
    }
    const ps = (data && data.price_sort) || (p && p.price_sort) || 'default';
    if (ps === 'asc') {
      panel.appendChild(el('p', 'understood-phrase', 'Выбрана сортировка: сначала дешевле (не на всех площадках).'));
    } else if (ps === 'desc') {
      panel.appendChild(el('p', 'understood-phrase', 'Выбрана сортировка: сначала дороже (не на всех площадках).'));
    }

    panel.appendChild(el('p', 'source-passed-label', '2. Фактическая поисковая фраза'));
    const ru = (p && p.search_phrase) || '';
    const en = (data && data.search_phrase_en) || (p && p.search_phrase_en) || '';
    if (ru) {
      panel.appendChild(el('p', 'understood-phrase', 'RU: «' + ru + '»'));
    } else {
      panel.appendChild(el('p', 'understood-phrase', 'RU-фраза не сформирована.'));
    }
    if (en) {
      panel.appendChild(el('p', 'understood-phrase', 'EN (для eBay): «' + en + '»'));
    }
    const enNote = (data && data.search_phrase_en_note) || (p && p.search_phrase_en_note);
    if (enNote) panel.appendChild(el('p', 'understood-phrase', enNote));

    panel.appendChild(el('p', 'source-passed-label', '3. Передача на площадки'));
    const sources = data && Array.isArray(data.sources) ? data.sources : [];
    if (!sources.length) {
      panel.appendChild(el('p', 'understood-phrase', 'Нет подготовленных переходов.'));
    } else {
      const ul = el('ul', 'source-filter-list');
      sources.forEach((s) => {
        const name = s.name || s.id || 'Площадка';
        const used = s.search_phrase_used ? ' фраза «' + s.search_phrase_used + '».' : '';
        ul.appendChild(
          el('li', null, name + ': ' + sourceTransferSummary(s) + used)
        );
      });
      panel.appendChild(ul);
      panel.appendChild(
        el(
          'p',
          'understood-phrase',
          'Выбранная настройка не означает, что она применена на всех площадках — смотрите строки выше.'
        )
      );
    }

    const actions = el('div', 'criteria-actions');
    if (ru) {
      const copyBtn = el('button', 'btn btn-ghost', 'Копировать фразу');
      copyBtn.type = 'button';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(ru);
          setStatus('Фраза скопирована.', 'ok');
        } catch (_) {
          setStatus('Не удалось скопировать фразу.', 'error');
        }
      });
      actions.appendChild(copyBtn);
    }
    const apply = el('button', 'btn btn-ghost', 'Подставить в критерии');
    apply.type = 'button';
    apply.addEventListener('click', () => {
      if (Criteria && userCriteriaHost) {
        if (criteriaApi && criteriaApi.destroy) criteriaApi.destroy();
        const st = Criteria.stateFromParsed(p);
        st.delivery_preference = 'any';
        criteriaApi = Criteria.mount(userCriteriaHost, st, criteriaMountOpts());
      }
      setStatus('Критерии обновлены из распознавания. Нажмите «Искать».', 'ok');
      if (userCriteriaHost) {
        userCriteriaHost.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
      }
    });
    actions.appendChild(apply);
    panel.appendChild(actions);
    return panel;
  }

  const HISTORY_KEY = 'vishfind-history';

  function historyStorageKey() {
    return storageKey(HISTORY_KEY);
  }

  function hintList(p, triedPhotoWithoutAi, success) {
    const hints = [];
    if (!p) return hints;
    if (triedPhotoWithoutAi) {
      hints.push({ text: 'Опишите вещь текстом, чтобы получить ссылки', insert: '' });
    }
    if (!p.color) hints.push({ text: 'Уточните цвет вещи', insert: '' });
    if (!p.category) hints.push({ text: 'Укажите тип одежды: куртка, джинсы, платье и т. д.', insert: '' });
    if (
      (p.budget == null || p.budget === '') &&
      (p.budget_max == null || p.budget_max === '') &&
      (p.budget_min == null || p.budget_min === '')
    ) {
      hints.push({ text: 'Укажите цену «от» / «до» в критериях', insert: '' });
    }
    if (!p.size) hints.push({ text: 'Укажите размер', insert: 'размер' });
    if (!p.brand) hints.push({ text: 'Добавьте бренд, если он важен', insert: '' });
    if (success) {
      const blob = [p.rest, p.category, p.color, p.brand, p.search_phrase].filter(Boolean).join(' ').toLowerCase();
      if (!/хлопок|кожа|шерст|деним|лён|лен|шёлк|шелк|джинс|материал/.test(blob)) {
        hints.push({ text: 'Уточните материал', insert: '' });
      }
      if (!/винтаж|стиль|oversize|90/.test(blob)) {
        hints.push({ text: 'Уточните стиль', insert: '' });
      }
      if (!/новое|новый|винтаж|состояние|б\/у/.test(blob)) {
        hints.push({ text: 'Укажите состояние: новое или винтаж', insert: '' });
      }
    }
    return hints.slice(0, 4);
  }

  function applyHint(hint) {
    const extra = String(hint.insert || '').trim();
    const cur = input.value.trim();
    if (extra && !cur.toLowerCase().includes(extra.toLowerCase())) {
      input.value = (cur ? cur + ' ' : '') + extra;
    }
    input.focus();
    const end = input.value.length;
    try { input.setSelectionRange(end, end); } catch (_) { /* поле может быть недоступно */ }
    const box = document.getElementById('search');
    if (box) box.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
  }

  function renderSmartHints(p, triedPhotoWithoutAi, success) {
    const host = document.getElementById('smart-hints-body');
    if (!host) return;
    host.replaceChildren();
    if (!p) {
      if (examplesEl) examplesEl.hidden = false;
      return;
    }
    if (examplesEl) examplesEl.hidden = true;
    const hints = hintList(p, triedPhotoWithoutAi, success);
    if (!hints.length) {
      host.appendChild(
        el('p', 'hints-note', 'Можно уточнить запрос фильтрами выше или открыть «Как распознан запрос» внизу выдачи.')
      );
      return;
    }
    const row = el('div', 'hints hints-compact-row');
    const primary = hints.slice(0, 3);
    const extra = hints.slice(3);
    primary.forEach((hint) => {
      const btn = el('button', 'hint', hint.text);
      btn.type = 'button';
      btn.addEventListener('click', () => applyHint(hint));
      row.appendChild(btn);
    });
    if (extra.length) {
      const more = el('button', 'hint hint-more', 'Ещё');
      more.type = 'button';
      more.setAttribute('aria-expanded', 'false');
      more.addEventListener('click', () => {
        const open = more.getAttribute('aria-expanded') !== 'true';
        more.setAttribute('aria-expanded', open ? 'true' : 'false');
        more.hidden = open;
        extra.forEach((hint) => {
          const btn = el('button', 'hint', hint.text);
          btn.type = 'button';
          btn.addEventListener('click', () => applyHint(hint));
          row.appendChild(btn);
        });
      });
      row.appendChild(more);
    }
    host.appendChild(row);
    staggerIn(row.querySelectorAll('.hint'));
  }

  function safeUrl(u) {
    return /^https?:\/\//i.test(u || '') ? u : null;
  }

  function showSkeleton() {
    if (resultsSection) {
      resultsSection.hidden = false;
      resultsSection.classList.add('is-loading');
    }
    if (hero) hero.classList.add('is-compact');
    document.body.classList.add('has-results');
    const wave = el('div', 'search-wave');
    wave.setAttribute('role', 'status');
    wave.setAttribute('aria-label', 'Идёт поиск');
    for (let i = 0; i < 5; i += 1) wave.appendChild(document.createElement('span'));
    const box = el('div', 'skel skel-cards');
    box.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 4; i += 1) box.appendChild(el('div', 'skel-card'));
    resultsBody.replaceChildren(wave, box);
  }

  function markResultsReady() {
    if (resultsSection) {
      resultsSection.hidden = false;
      resultsSection.classList.remove('is-loading');
    }
    if (hero) hero.classList.add('is-compact');
    document.body.classList.add('has-results');
  }

  function waitAtLeast(started) {
    const elapsed = Date.now() - started;
    if (elapsed >= 1000) return Promise.resolve();
    return new Promise((resolve) => setTimeout(resolve, 1500 - elapsed));
  }

  function staggerIn(nodes) {
    nodes.forEach((node, i) => {
      node.classList.add('is-in');
      if (!reduceMotion) node.style.animationDelay = Math.min(i, 8) * 45 + 'ms';
    });
  }

  function buildSearchUrl(template, phrase, budget, sourceId) {
    let url = template.replace('{q}', encodeURIComponent(phrase));
    if (budget != null && sourceId === 'yandex_market') {
      url += (url.includes('?') ? '&' : '?') + 'priceto=' + encodeURIComponent(String(budget));
    }
    return url;
  }

  function phraseFromAttrs(p) {
    const parts = [p.brand, p.color, p.category, p.rest].filter(Boolean);
    if (p.size) parts.push('размер ' + p.size);
    return parts.join(' ').replace(/\s+/g, ' ').trim() || p.search_phrase;
  }

  async function resizeImage(file) {
    if (!ALLOWED.includes(file.type) && !/\.(jpe?g|png|webp|gif)$/i.test(file.name || '')) {
      throw new Error('Нужен JPG, PNG, WebP или GIF.');
    }
    if (file.size > MAX_FILE) throw new Error('Файл больше 8 МБ.');
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * scale));
          c.height = Math.max(1, Math.round(img.height * scale));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          const out = c.toDataURL('image/jpeg', 0.82);
          const approx = Math.floor((out.length * 3) / 4);
          if (approx > MAX_DATA) reject(new Error('После сжатия фото всё ещё слишком большое.'));
          else resolve(out);
        };
        img.onerror = () => reject(new Error('Не удалось обработать изображение.'));
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function snapshotCriteriaState() {
    if (!criteriaApi || !Criteria || typeof Criteria.emptyState !== 'function') return null;
    try {
      const a = criteriaApi.attributes || {};
      const base = Criteria.emptyState();
      return Object.assign(base, {
        categories: Array.isArray(a.categories) ? a.categories.slice() : [],
        colors: Array.isArray(a.colors) ? a.colors.slice() : [],
        sizes: Array.isArray(a.sizes) ? a.sizes.slice() : [],
        brands: Array.isArray(a.brands) ? a.brands.slice() : [],
        rest: a.rest || '',
        budget_min: a.budget_min != null ? a.budget_min : null,
        budget_max: a.budget_max != null ? a.budget_max : null,
        budget: a.budget != null ? a.budget : null,
        price_sort: criteriaApi.price_sort || 'default',
        prefer_cheaper: !!criteriaApi.prefer_cheaper,
        cleared: {},
      });
    } catch (_) {
      return null;
    }
  }

  function remountCriteria(state) {
    if (!Criteria || !userCriteriaHost || !state) return;
    if (criteriaApi && criteriaApi.destroy) {
      try { criteriaApi.destroy(); } catch (_) { /* ignore */ }
    }
    criteriaApi = Criteria.mount(userCriteriaHost, state, criteriaMountOpts());
  }

  function clearPhoto() {
    imageDataUrl = null;
    photoAnalysisDone = false;
    if (fileInput) fileInput.value = '';
    if (preview) preview.hidden = true;
    if (previewImg) previewImg.removeAttribute('src');
    if (photoBtn) photoBtn.classList.remove('is-active');
    if (preview) preview.classList.remove('is-analyzing', 'is-ready', 'is-fail');
    // Полевое слияние: нетронутые photo-поля → до фото; явно изменённые сохраняются.
    if (
      lastData &&
      lastData.photo_used &&
      criteriaBeforePhoto &&
      Criteria &&
      typeof Criteria.mergeAfterPhotoClear === 'function'
    ) {
      const current = snapshotCriteriaState();
      const merged = Criteria.mergeAfterPhotoClear(
        criteriaBeforePhoto,
        criteriaAfterPhoto,
        current
      );
      remountCriteria(merged);
    }
    criteriaBeforePhoto = null;
    criteriaAfterPhoto = null;
  }

  function setReady(state, label) {
    if (!ready || !readyLabel) return;
    ready.classList.remove('is-idle', 'is-down');
    if (state) ready.classList.add(state);
    readyLabel.textContent = label;
  }

  async function takePhoto(file) {
    if (!file || busy || !photoVisionAvailable) {
      if (file && aiEnabled && !photoVisionAvailable) {
        setStatus('Разбор фото сейчас недоступен. Опишите вещь текстом.', 'error');
      }
      return;
    }
    try {
      if (photoMeta) photoMeta.textContent = 'Загрузка';
      setStatus('Загрузка фото…');
      photoAnalysisDone = false;
      imageDataUrl = await resizeImage(file);
      previewImg.src = imageDataUrl;
      preview.hidden = false;
      photoBtn.classList.add('is-active');
      setPhotoStatus('ready');
      setStatus('Фото готово. Нажмите «Искать».', 'ok');
    } catch (e) {
      clearPhoto();
      setStatus(e.message || 'Ошибка фото', 'error');
    }
  }

  const CURRENCY_SYMBOL = { RUB: '₽', USD: '$', EUR: '€' };

  function formatOfferPrice(offer) {
    const mode = String((offer && offer.price_mode) || '');
    if (mode === 'clarify' || mode === 'raw_unspecified_currency') return 'Уточнить цену';
    if (offer == null || offer.price == null || offer.price === '') return 'Уточнить цену';
    const n = Number(offer.price);
    if (!Number.isFinite(n)) return 'Уточнить цену';
    const code = String((offer && offer.currency) || '').toUpperCase();
    // Без подтверждённой валюты число не показываем как обычную цену.
    if (!code) return 'Уточнить цену';
    const sym = CURRENCY_SYMBOL[code] || code;
    return (n.toLocaleString('ru-RU') + ' ' + sym).trim();
  }

  function catalogEmptyReason(offers) {
    return (
      (offers && offers.need_match && offers.need_match.reason) ||
      (offers && offers.catalog && offers.catalog.reason) ||
      null
    );
  }

  function catalogUnavailableMessage(offers) {
    const reason = catalogEmptyReason(offers);
    if (reason === 'stale_source_only') {
      return 'В каталоге VishFind есть похожие совпадения только в устаревших данных — сейчас их не показываем. Это не значит, что товара нет в продаже на сайтах магазинов.';
    }
    if (reason === 'budget_currency_unconfirmed') {
      return (
        (offers && offers.need_match && offers.need_match.note) ||
        (offers && offers.note) ||
        'В каталоге VishFind не удалось подтвердить бюджет: источник не передал валюту. Устаревшие цены не показываем.'
      );
    }
    if (reason === 'exhausted_after_exclusions') {
      return 'В текущем каталоге VishFind других подходящих предложений нет. Можно сбросить исключения или изменить требования.';
    }
    if (reason === 'no_matches' || reason === 'empty_query') {
      return 'В доступном каталоге VishFind подходящих предложений нет. Запрос и выбранные критерии сохранены выше.';
    }
    return (
      (offers && offers.need_match && offers.need_match.note) ||
      (offers && offers.note) ||
      (offers && offers.catalog && offers.catalog.empty_message) ||
      'В доступном каталоге VishFind подходящих товаров пока не найдено.'
    );
  }

  function catalogEmptyTitle(offers) {
    const reason = catalogEmptyReason(offers);
    if (reason === 'stale_source_only') return 'Совпадения только в устаревших данных';
    if (reason === 'budget_currency_unconfirmed') return 'Бюджет не подтверждён каталогом';
    return 'Подходящих предложений в каталоге нет';
  }

  /** Подсказки снять один действующий фильтр — без автоослабления. */
  function appendFilterHints(host, offers) {
    if (!host || !criteriaApi) return;
    const attrs = criteriaApi.attributes || {};
    const hints = [];
    if (Array.isArray(attrs.colors) && attrs.colors.length) {
      hints.push({
        label: 'Убрать цвет «' + attrs.colors[0] + '»',
        apply: () => {
          const next = snapshotCriteriaState() || Criteria.emptyState();
          next.colors = [];
          next.cleared = Object.assign({}, next.cleared, { color: true });
          remountCriteria(next);
          runSearch(null, { skipPhoto: true, attributes_priority: true });
        },
      });
    }
    if (attrs.budget_max != null || attrs.budget_min != null || attrs.budget != null) {
      hints.push({
        label: 'Убрать ограничение цены',
        apply: () => {
          const next = snapshotCriteriaState() || Criteria.emptyState();
          next.budget_min = null;
          next.budget_max = null;
          next.budget = null;
          next.cleared = Object.assign({}, next.cleared, {
            price: true,
            price_min: true,
            price_max: true,
          });
          remountCriteria(next);
          runSearch(null, { skipPhoto: true, attributes_priority: true });
        },
      });
    }
    if (Array.isArray(attrs.brands) && attrs.brands.length) {
      hints.push({
        label: 'Убрать бренд «' + attrs.brands[0] + '»',
        apply: () => {
          const next = snapshotCriteriaState() || Criteria.emptyState();
          next.brands = [];
          next.cleared = Object.assign({}, next.cleared, { brand: true });
          remountCriteria(next);
          runSearch(null, { skipPhoto: true, attributes_priority: true });
        },
      });
    }
    if (!hints.length) return;
    const row = el('div', 'offers-filter-hints');
    row.appendChild(el('p', 'understood-phrase', 'Можно ослабить один выбранный фильтр:'));
    hints.slice(0, 3).forEach((h) => {
      const b = el('button', 'btn btn-ghost', h.label);
      b.type = 'button';
      b.addEventListener('click', h.apply);
      row.appendChild(b);
    });
    host.appendChild(row);
  }

  function applyPhotoAvailabilityUi(lead) {
    const leadPhoto =
      'Опишите вещь или добавьте фото — подготовим переходы к поиску на сайтах. Цену и наличие смотрите у продавца.';
    const leadText =
      'Опишите вещь текстом — подготовим переходы к поиску на сайтах. Цену и наличие смотрите у продавца.';
    const leadPhotoOff =
      'Опишите вещь текстом. Разбор фото сейчас недоступен (лимит проверки исчерпан или AI выключен).';
    const narrow =
      typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 720px)').matches;
    if (photoBtn) {
      photoBtn.hidden = !aiEnabled;
      photoBtn.disabled = !photoVisionAvailable;
      photoBtn.setAttribute('aria-hidden', aiEnabled ? 'false' : 'true');
      photoBtn.title = photoVisionAvailable
        ? 'Добавить фото'
        : 'Разбор фото сейчас недоступен';
      photoBtn.setAttribute(
        'aria-label',
        photoVisionAvailable ? 'Добавить фото' : 'Разбор фото недоступен'
      );
      photoBtn.classList.toggle('is-unavailable', aiEnabled && !photoVisionAvailable);
    }
    if (dropzone) dropzone.hidden = !photoVisionAvailable || narrow;
    if (lead) {
      lead.textContent = photoVisionAvailable ? leadPhoto : aiEnabled ? leadPhotoOff : leadText;
    }
    if (photoVisionAvailable) {
      setReady('', 'Поиск и фото готовы');
    } else if (aiEnabled) {
      setReady('is-idle', 'Поиск готов. Фото временно недоступно');
      clearPhoto();
      if (fileInput) fileInput.value = '';
    } else {
      setReady('is-idle', 'Поиск готов. Фото выключено');
      clearPhoto();
      if (fileInput) fileInput.value = '';
    }
  }

  /** Цена в избранном: не подменять clarify на «Цена не указана». */
  function formatSavedOfferPrice(item) {
    if (!item) return 'Уточнить цену';
    if (item.price_mode === 'clarify' || item.price_mode === 'raw_unspecified_currency') {
      return 'Уточнить цену';
    }
    const formatted = formatOfferPrice(item);
    if (formatted) return formatted;
    return 'Уточнить цену';
  }

  function appendOfferLegal(host, legalText) {
    if (!host || legalText == null || !String(legalText).trim()) return;
    const legal = el('p', 'offers-legal');
    legal.textContent = String(legalText);
    host.appendChild(legal);
  }

  function appendOfferThumb(host, imageUrl) {
    const url = safeUrl(imageUrl);
    if (url) {
      const img = document.createElement('img');
      img.className = 'offers-thumb';
      img.src = url;
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => {
        img.replaceWith(el('div', 'offers-thumb-empty', 'нет фото'));
      });
      host.appendChild(img);
      return;
    }
    host.appendChild(el('div', 'offers-thumb-empty', 'нет фото'));
  }

  function focusCriteriaForEdit() {
    if (userCriteriaHost) {
      userCriteriaHost.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
      try { userCriteriaHost.focus(); } catch (_) { /* ignore */ }
    }
    setStatus('Измените фильтры выше и нажмите «Искать», чтобы обновить выдачу.', 'ok');
  }

  function isAffiliateOffer(item) {
    const id = String((item && item.id) || '');
    const source = String((item && item.source) || '');
    const url = String((item && item.url) || '');
    return (
      id.indexOf('takprodam:') === 0 ||
      id.indexOf('admitad:') === 0 ||
      /takprodam/i.test(source) ||
      /admitad/i.test(source) ||
      /takprdm\.ru/i.test(url)
    );
  }

  function offerMarkingOk(item) {
    if (!isAffiliateOffer(item)) return true;
    return !!(item && item.legal_text && String(item.legal_text).trim());
  }

  function formatOfferDate(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? m[3] + '.' + m[2] + '.' + m[1] : '';
  }

  function formatFetchedAt(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function offerCurrency(offer) {
    const code = String((offer && offer.currency) || '').toUpperCase();
    return code || '';
  }

  /** Сортировка без выдуманного курса: цена только внутри одной валюты. */
  function compareClientOffers(a, b, mode) {
    if (mode === 'source') return String(a.source || '').localeCompare(String(b.source || ''), 'ru');
    if (mode === 'score') {
      const sd = (Number(b.score) || 0) - (Number(a.score) || 0);
      if (sd) return sd;
    }
    const ca = offerCurrency(a);
    const cb = offerCurrency(b);
    if (ca === 'RUB' && cb !== 'RUB') return -1;
    if (cb === 'RUB' && ca !== 'RUB') return 1;
    if (ca !== cb) return ca.localeCompare(cb);
    const pa = Number(a && a.price);
    const pb = Number(b && b.price);
    const fa = Number.isFinite(pa) ? pa : Number.POSITIVE_INFINITY;
    const fb = Number.isFinite(pb) ? pb : Number.POSITIVE_INFINITY;
    return fa - fb;
  }

  let pickedOffers = [];
  let compareDiffsOnly = false;
  let compareRenderSeq = 0;
  const Compare = typeof VishFindCompare !== 'undefined' ? VishFindCompare : null;

  function setPickedOffers(list) {
    pickedOffers = Array.isArray(list) ? list.slice(0, 3) : [];
    if (Saved && Saved.writeCompare) {
      Saved.writeCompare(window.localStorage, pickedOffers, { key: storageKey('vishfind-compare') });
    }
    renderCompare();
  }

  function restoreCompare() {
    if (!Saved || !Saved.loadCompare) {
      pickedOffers = [];
      renderCompare();
      return;
    }
    const res = Saved.loadCompare(window.localStorage, { key: storageKey('vishfind-compare') });
    pickedOffers = res.list || [];
    renderCompare();
  }

  function needStorageOptions() {
    return { key: storageKey('vishfind-need-match') };
  }

  function loadNeedState() {
    if (!Saved || !Saved.loadNeedMatch) return { query: '', exclude_ids: [] };
    return Saved.loadNeedMatch(window.localStorage, needStorageOptions()).state || {
      query: '',
      exclude_ids: [],
    };
  }

  function writeNeedState(state) {
    if (!Saved || !Saved.writeNeedMatch) return false;
    return !!Saved.writeNeedMatch(window.localStorage, state, needStorageOptions()).ok;
  }

  function needExcludeIdsForQuery(query) {
    const state = loadNeedState();
    if (String(state.query || '') !== String(query || '')) return [];
    return Array.isArray(state.exclude_ids) ? state.exclude_ids.slice() : [];
  }

  function syncNeedState(query, excludeIds) {
    writeNeedState({
      query: String(query || ''),
      exclude_ids: Array.isArray(excludeIds) ? excludeIds : [],
    });
  }

  function offerKey(o) {
    if (o && o.id) return String(o.id);
    return [o && o.title, o && o.price, o && o.source, o && o.url, o && o.is_demo].join('|');
  }

  function storageProfile() {
    try {
      const name = new URLSearchParams(location.search).get('profile') || '';
      if (/^[a-z0-9][a-z0-9-]{0,23}$/.test(name)) return name;
    } catch (_) { /* нет location в необычном окружении */ }
    return '';
  }

  function storageKey(base) {
    const profile = storageProfile();
    return profile ? base + '--' + profile : base;
  }

  function savedStorageOptions() {
    const profile = storageProfile();
    if (!profile) return {};
    return {
      key: storageKey('vishfind-saved'),
      flag: storageKey('vishfind-saved-migrated-v1'),
    };
  }

  function loadSaved() {
    if (!Saved) return [];
    const res = Saved.loadSaved(window.localStorage, savedStorageOptions());
    if (res.error && res.list.length === 0) {
      setStatus(res.error, 'error');
    } else if (res.migrated) {
      setStatus('Избранное обновлено: старые записи приведены к понятным названиям.', 'ok');
    }
    return res.list;
  }

  function writeSaved(list) {
    if (!Saved) {
      setStatus('Модуль избранного не загружен.', 'error');
      return false;
    }
    const res = Saved.writeSaved(window.localStorage, list, savedStorageOptions());
    if (!res.ok) {
      setStatus(res.error || 'Не удалось сохранить избранное.', 'error');
      return false;
    }
    return true;
  }

  function thingName(parsed, query, photoUsed) {
    const q = String(query || '').replace(/\s+/g, ' ').trim();
    const p = parsed || {};
    const known = [p.color, p.category, p.brand].filter((part) => part && String(part).trim()).map((part) => String(part).trim());
    if (photoUsed && known.length) return capitalizeThing(known.join(' '));
    if (q) return capitalizeThing(Saved ? Saved.titleFromQuery(q) : titleFromQuery(q));
    if (known.length) return capitalizeThing(known.join(' '));
    if (p.search_phrase) return capitalizeThing(String(p.search_phrase).trim());
    return q;
  }

  function titleFromQuery(query) {
    if (Saved) return Saved.titleFromQuery(query);
    let text = String(query || '');
    text = text.replace(/\bдо\s+\d[\d\s\u00a0]*\s*(₽|руб\.?|р\b)?/gi, ' ');
    text = text.replace(/\bразмер\s+[a-zA-Zа-яА-ЯёЁ0-9]+/gi, ' ');
    text = text.replace(/[,;]+/g, ' ').replace(/\s+/g, ' ').trim();
    return text || String(query || '').replace(/\s+/g, ' ').trim();
  }

  function capitalizeThing(text) {
    const value = String(text || '').trim();
    if (!value) return '';
    return value.charAt(0).toUpperCase() + value.slice(1);
  }

  function savedSame(a, b) {
    if (Saved) return Saved.savedSame(a, b);
    if (!a || !b || a.type !== b.type) return false;
    if (a.type === 'query') return a.query === b.query && a.search_type === b.search_type;
    if (a.type === 'link') return a.url === b.url;
    return (a.item || a.title) === (b.item || b.title) && a.price === b.price && a.url === b.url;
  }

  function updateSavedCount() {
    const badge = document.getElementById('saved-count');
    const n = loadSaved().length;
    if (badge) {
      if (n > 0) {
        badge.hidden = false;
        badge.textContent = String(n);
      } else {
        badge.hidden = true;
        badge.textContent = '';
      }
    }
    if (btnSaved) {
      btnSaved.setAttribute('aria-label', n ? 'Избранное, записей: ' + n : 'Избранное');
    }
  }

  function closeSheet() {
    if (!sheetEl || sheetEl.hidden) return;
    sheetEl.hidden = true;
    document.body.classList.remove('sheet-open');
    document.body.style.top = '';
    window.scrollTo(0, sheetScrollY || 0);
    if (btnSaved) btnSaved.setAttribute('aria-expanded', 'false');
    if (btnHistory) btnHistory.setAttribute('aria-expanded', 'false');
    const opener = sheetOpener;
    sheetOpener = null;
    sheetMode = null;
    if (opener && typeof opener.focus === 'function') {
      try { opener.focus(); } catch (_) { /* ignore */ }
    }
  }

  function openSheet(mode, opener) {
    if (!sheetEl || !sheetTitle || !sheetBody) return;
    if (!sheetEl.hidden && sheetMode === mode) {
      closeSheet();
      return;
    }
    sheetMode = mode;
    sheetOpener = opener || document.activeElement;
    sheetScrollY = window.scrollY || 0;
    document.body.style.top = '-' + sheetScrollY + 'px';
    document.body.classList.add('sheet-open');
    sheetEl.hidden = false;
    sheetTitle.textContent = mode === 'saved' ? 'Избранное' : 'История запросов';
    if (sheetToolbar) {
      sheetToolbar.replaceChildren();
      sheetToolbar.hidden = true;
      if (mode === 'history') {
        const clearBtn = el('button', 'btn btn-ghost', 'Очистить историю');
        clearBtn.type = 'button';
        clearBtn.hidden = loadHistory().length === 0;
        clearBtn.addEventListener('click', () => {
          saveHistory([]);
          renderHistory();
        });
        sheetToolbar.appendChild(clearBtn);
        sheetToolbar.hidden = false;
      }
    }
    if (btnSaved) btnSaved.setAttribute('aria-expanded', mode === 'saved' ? 'true' : 'false');
    if (btnHistory) btnHistory.setAttribute('aria-expanded', mode === 'history' ? 'true' : 'false');
    if (mode === 'saved') renderSaved();
    else renderHistory();
    const closeBtn = document.getElementById('sheet-close');
    try { (closeBtn || sheetEl.querySelector('.sheet-panel')).focus(); } catch (_) { /* ignore */ }
  }

  function addSaved(item) {
    const entry = Object.assign({
      at: new Date().toISOString(),
    }, item);
    if (!entry.id) {
      entry.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    }
    const normalized = Saved ? Saved.normalizeSavedItem(entry).item : entry;
    if (!normalized) {
      setStatus('Не удалось подготовить запись избранного.', 'error');
      return;
    }
    const list = loadSaved().filter((row) => !savedSame(row, normalized));
    list.unshift(normalized);
    if (!writeSaved(list)) return;
    renderSaved();
    setStatus('Сохранено в избранное.', 'ok');
  }

  function removeSaved(id) {
    if (!writeSaved(loadSaved().filter((row) => row.id !== id))) return;
    renderSaved();
  }

  function renameSaved(id) {
    const next = window.prompt('Новое название сохранённой записи');
    if (next == null) return;
    if (!Saved) return;
    const renamed = Saved.renameSavedItem(loadSaved(), id, next);
    if (renamed.error) {
      setStatus(renamed.error, 'error');
      return;
    }
    if (!writeSaved(renamed.list)) return;
    renderSaved();
    setStatus('Название обновлено.', 'ok');
  }

  function formatSavedDate(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  let savedRenderSeq = 0;

  function renderSaved() {
    updateSavedCount();
    if (sheetMode !== 'saved' || !sheetBody) return;
    const list = loadSaved();
    const seq = ++savedRenderSeq;
    const ids = list
      .filter(
        (row) =>
          row &&
          row.type === 'offer' &&
          /^(takprodam|admitad):/i.test(String(row.id || ''))
      )
      .map((row) => String(row.id));
    paintSaved(list);
    if (!ids.length) return;
    fetch('/api/catalog/offer-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: ids.slice(0, 30) }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (seq !== savedRenderSeq || sheetMode !== 'saved') return;
        const statuses = data && data.statuses ? data.statuses : {};
        paintSaved(list.map((row) => {
          if (!row || row.type !== 'offer' || !statuses[row.id]) return row;
          if (statuses[row.id] === 'not_in_catalog') {
            return Object.assign({}, row, { _catalog_state: 'not_in_catalog' });
          }
          return row;
        }));
      })
      .catch(() => {
        if (seq !== savedRenderSeq || sheetMode !== 'saved') return;
        paintSaved(list);
      });
  }

  function paintSaved(list) {
    sheetBody.replaceChildren();
    if (!list.length) {
      sheetBody.appendChild(el('p', 'empty', 'Пока ничего не сохранено. Добавляйте ссылки и запросы кнопкой «В избранное».'));
      return;
    }
    const ul = el('ul', 'saved-list');
    list.forEach((item) => {
      const card = el('li', 'saved-card glass');
      const kind = item.type === 'link' ? 'Ссылка' : item.type === 'offer' ? 'Предложение' : 'Запрос';
      card.appendChild(el('p', 'saved-kind', kind));
      if (item.type === 'query') {
        card.appendChild(el('p', 'saved-title', item.item || item.query || 'Пустой запрос'));
        const meta = [(item.search_type === 'photo' ? 'Фото' : 'Текст'), formatSavedDate(item.at)].filter(Boolean);
        card.appendChild(el('p', 'saved-meta', meta.join(' · ')));
        if (item.query && item.item && item.query !== item.item) {
          card.appendChild(el('p', 'saved-query', item.query));
        }
        const again = el('button', 'btn btn-ghost', 'Повторить');
        again.type = 'button';
        again.addEventListener('click', () => {
          input.value = item.query || item.item || '';
          closeSheet();
          runSearch();
        });
        card.appendChild(again);
      } else if (item.type === 'link') {
        card.appendChild(el('p', 'saved-title', item.item || item.title || 'Сохранённый поиск'));
        const meta = [item.place, formatSavedDate(item.at)].filter(Boolean);
        card.appendChild(el('p', 'saved-meta', meta.join(' · ')));
        if (item.url) {
          const a = el('a', 'btn', 'Открыть');
          a.href = item.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          card.appendChild(a);
        }
      } else {
        const offerCard = el('div', 'saved-offer');
        appendOfferThumb(offerCard, item.image_url);
        const body = el('div', 'saved-offer-body');
        body.appendChild(el('p', 'saved-title', item.item || item.title || 'Предложение'));
        const price = formatSavedOfferPrice(item);
        const bits = [
          price,
          item.store_title || item.place || item.source,
          item.is_demo ? 'Демо' : null,
          formatSavedDate(item.at),
        ].filter(Boolean);
        body.appendChild(el('p', 'saved-meta', bits.join(' · ')));
        if (item.price_note) body.appendChild(el('p', 'saved-meta', item.price_note));
        if (item.needs_rename) {
          body.appendChild(el('p', 'saved-query', 'Название вещи неизвестно — можно переименовать.'));
        }
        const markingOk = offerMarkingOk(item) && !item.marking_incomplete;
        const url = safeUrl(item.url);
        if (url && markingOk) {
          const a = el('a', 'btn', 'Открыть');
          a.href = url;
          a.target = '_blank';
          a.rel = isAffiliateOffer(item) ? 'sponsored noopener noreferrer' : 'noopener noreferrer';
          body.appendChild(a);
        } else if (url && !markingOk) {
          body.appendChild(
            el('p', 'saved-meta', 'Ссылка скрыта: нет обязательной маркировки предложения.')
          );
        }
        appendOfferLegal(body, item.legal_text);
        if (item._catalog_state === 'not_in_catalog') {
          body.appendChild(el('p', 'saved-meta', 'Актуальность не подтверждена'));
        }
        offerCard.appendChild(body);
        card.appendChild(offerCard);
      }
      if (item.needs_rename || item.type === 'link' || item.type === 'query' || item.type === 'offer') {
        const rename = el('button', 'btn btn-ghost', 'Переименовать');
        rename.type = 'button';
        rename.addEventListener('click', () => renameSaved(item.id));
        card.appendChild(rename);
      }
      const del = el('button', 'btn btn-ghost', 'Удалить');
      del.type = 'button';
      del.addEventListener('click', () => removeSaved(item.id));
      card.appendChild(del);
      ul.appendChild(card);
    });
    sheetBody.appendChild(ul);
  }

  function togglePick(o) {
    if (!o || o.is_demo !== false) return;
    const key = offerKey(o);
    const idx = pickedOffers.findIndex((item) => item.key === key);
    if (idx >= 0) {
      setPickedOffers(pickedOffers.filter((item) => item.key !== key));
      return;
    }
    if (isAffiliateOffer(o) && !offerMarkingOk(o)) return;
    const next = pickedOffers.slice();
    if (next.length >= 3) next.shift();
    next.push({
      key,
      id: o.id || key,
      title: o.title || 'Без названия',
      price: Number.isFinite(Number(o.price)) ? Number(o.price) : null,
      currency: o.currency || '',
      price_mode: o.price_mode || '',
      price_note: o.price_note || '',
      source: o.source || '',
      marketplace: o.marketplace || '',
      store_title: o.store_title || '',
      seller_title: o.seller_title || '',
      seller_known: o.seller_known === false ? false : o.seller_known === true ? true : null,
      image_url: o.image_url || '',
      legal_text: o.legal_text || '',
      fetched_at: o.fetched_at || '',
      source_updated_at: o.source_updated_at || '',
      data_freshness: o.data_freshness || null,
      category: o.category || '',
      brand: o.brand || '',
      color: o.color || '',
      size: o.size || '',
      condition: o.condition || '',
      match_notes: Array.isArray(o.match_notes) ? o.match_notes : [],
      is_demo: false,
      product_url: safeUrl(o.product_url) || '',
      affiliate_url: safeUrl(o.affiliate_url || o.url) || '',
      url: safeUrl(o.affiliate_url || o.url) || '',
    });
    setPickedOffers(next);
  }

  function paintCompare(list, catalogStatuses) {
    const host = document.getElementById('compare-slot');
    if (!host) return;
    host.replaceChildren();
    if (!list.length) return;
    const statuses = catalogStatuses || {};
    const box = el('div', 'compare glass');
    const head = el('div', 'compare-head');
    head.appendChild(el('h2', null, 'Сравнение'));
    const headActions = el('div', 'compare-head-actions');
    if (list.length >= 2 && Compare) {
      const diffs = el('button', 'btn btn-ghost' + (compareDiffsOnly ? ' is-on' : ''), 'Только различия');
      diffs.type = 'button';
      diffs.setAttribute('aria-pressed', compareDiffsOnly ? 'true' : 'false');
      diffs.addEventListener('click', () => {
        compareDiffsOnly = !compareDiffsOnly;
        paintCompare(list, statuses);
      });
      headActions.appendChild(diffs);
    }
    const close = el('button', 'btn btn-ghost', 'Очистить сравнение');
    close.type = 'button';
    close.addEventListener('click', () => {
      compareDiffsOnly = false;
      setPickedOffers([]);
      document.querySelectorAll('.offers-row.is-picked').forEach((row) => row.classList.remove('is-picked'));
    });
    headActions.appendChild(close);
    head.appendChild(headActions);
    box.appendChild(head);

    if (list.length < 2) {
      box.appendChild(
        el(
          'p',
          'compare-hint',
          'Добавьте ещё одно предложение для сравнения (кнопка «Сравнить» у карточки). Сейчас выбран один товар.'
        )
      );
    }

    const wrap = el('div', 'compare-table-wrap');
    const table = el('div', 'compare-table');
    table.style.setProperty('--compare-cols', String(list.length));

    const headRow = el('div', 'compare-row compare-row-head');
    headRow.appendChild(el('div', 'compare-label', ''));
    list.forEach((item) => {
      const cell = el('div', 'compare-cell compare-product');
      appendOfferThumb(cell, item.image_url);
      cell.appendChild(el('p', 'offers-name', item.title || 'Без названия'));
      if (statuses[item.id] === 'not_in_catalog') {
        cell.appendChild(
          el('p', 'compare-stale', 'Актуальность не подтверждена: предложения нет в активном каталоге.')
        );
      }
      const remove = el('button', 'btn btn-ghost compare-remove', 'Убрать');
      remove.type = 'button';
      remove.addEventListener('click', () => {
        setPickedOffers(pickedOffers.filter((row) => row.key !== item.key));
      });
      cell.appendChild(remove);
      headRow.appendChild(cell);
    });
    table.appendChild(headRow);

    function addRow(label, values, opts) {
      const row = el('div', 'compare-row');
      row.appendChild(el('div', 'compare-label', label));
      values.forEach((val, idx) => {
        const cell = el('div', 'compare-cell');
        cell.textContent = val;
        if (opts && opts.origins && opts.origins[idx]) {
          cell.appendChild(el('span', 'compare-origin', ' · ' + opts.origins[idx]));
        }
        row.appendChild(cell);
      });
      table.appendChild(row);
    }

    addRow(
      'Магазин',
      list.map((item) => item.marketplace || item.source || 'Нет данных')
    );
    addRow(
      'Цена',
      list.map((item) => formatOfferPrice(item) || 'Уточнить цену')
    );
    if (list.some((item) => item.price_note)) {
      addRow(
        'Пояснение цены',
        list.map((item) => item.price_note || 'Нет данных')
      );
    }

    if (list.length >= 2 && Compare) {
      const spec = Compare.buildCompareSpec(list);
      const rows = Compare.filterDiffRows(spec, compareDiffsOnly).filter(
        (row) => row.key !== 'marketplace'
      );
      if (compareDiffsOnly && !Compare.canShowDetailedDiffs(rows)) {
        const hintRow = el('div', 'compare-row');
        hintRow.appendChild(el('div', 'compare-label', 'Характеристики'));
        const hintCell = el('div', 'compare-cell compare-span');
        hintCell.style.gridColumn = '2 / -1';
        hintCell.textContent = 'Недостаточно данных для подробного сравнения';
        hintRow.appendChild(hintCell);
        table.appendChild(hintRow);
      } else {
        rows.forEach((row) => addRow(row.label, row.values, { origins: row.origins }));
      }
    } else if (list.length === 1) {
      const one = list[0];
      addRow('Категория', [one.category || 'Нет данных']);
      addRow('Бренд', [one.brand || 'Нет данных']);
      addRow('Цвет', [one.color || 'Нет данных']);
      addRow('Размер', [one.size || 'Нет данных']);
    }

    addRow(
      'Получено нами',
      list.map((item) => {
        const got = item.fetched_at ? formatFetchedAt(item.fetched_at) : '';
        return got || 'Нет данных';
      })
    );
    addRow(
      'Актуальность среза',
      list.map((item) => {
        if (statuses[item.id] === 'not_in_catalog') return 'Не подтверждена';
        const fresh =
          item.data_freshness && item.data_freshness.last_success_at
            ? formatFetchedAt(item.data_freshness.last_success_at)
            : '';
        return fresh || (item.fetched_at ? 'По времени получения' : 'Нет данных');
      })
    );
    if (list.some((item) => item.source_updated_at)) {
      addRow(
        'Обновлено продавцом',
        list.map((item) => {
          if (!item.source_updated_at) return 'Нет данных';
          return formatOfferDate(item.source_updated_at) || formatFetchedAt(item.source_updated_at) || 'Нет данных';
        })
      );
    }

    const linkRow = el('div', 'compare-row');
    linkRow.appendChild(el('div', 'compare-label', 'Ссылка'));
    list.forEach((item) => {
      const cell = el('div', 'compare-cell');
      const url = safeUrl(item.affiliate_url || item.url);
      let hostName = '';
      try { hostName = url ? new URL(url).hostname : ''; } catch (_) { hostName = ''; }
      const markingOk = offerMarkingOk(item);
      const real =
        url && !item.is_demo && markingOk && hostName !== 'demo.local' && !hostName.endsWith('.demo.local');
      if (real) {
        const a = el('a', 'btn', 'Перейти к товару');
        a.href = url;
        a.target = '_blank';
        a.rel = 'sponsored noopener noreferrer';
        cell.appendChild(a);
      } else if (url && !markingOk) {
        cell.textContent = 'Ссылка скрыта: нет обязательной маркировки.';
      } else {
        cell.textContent = 'Нет данных';
      }
      linkRow.appendChild(cell);
    });
    table.appendChild(linkRow);

    const legalRow = el('div', 'compare-row compare-row-legal');
    legalRow.appendChild(el('div', 'compare-label', 'Маркировка'));
    list.forEach((item) => {
      const cell = el('div', 'compare-cell');
      appendOfferLegal(cell, item.legal_text);
      if (!item.legal_text) cell.textContent = 'Нет данных';
      legalRow.appendChild(cell);
    });
    table.appendChild(legalRow);

    wrap.appendChild(table);
    box.appendChild(wrap);
    host.appendChild(box);

    document.querySelectorAll('.offers-row[data-offer-key]').forEach((row) => {
      const on = pickedOffers.some((item) => item.key === row.dataset.offerKey);
      row.classList.toggle('is-picked', on);
      row.querySelectorAll('button').forEach((btn) => {
        if (btn.textContent === 'Сравнить' || btn.textContent === 'В сравнении') {
          btn.textContent = on ? 'В сравнении' : 'Сравнить';
        }
      });
    });
  }

  function renderCompare() {
    const host = document.getElementById('compare-slot');
    if (!host) return;
    const list = pickedOffers.slice();
    const seq = ++compareRenderSeq;
    paintCompare(list, {});
    const ids = list
      .map((item) => String(item.id || ''))
      .filter((id) => /^(takprodam|admitad):/i.test(id));
    if (!ids.length) return;
    fetch('/api/catalog/offer-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: ids.slice(0, 10) }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (seq !== compareRenderSeq) return;
        paintCompare(list, (data && data.statuses) || {});
      })
      .catch(() => {
        if (seq !== compareRenderSeq) return;
        paintCompare(list, {});
      });
  }

  function renderResultsToolbar(need) {
    // Фильтры уже в строке критериев над поиском — без дубля «Изменить параметры».
    const bar = el('div', 'results-toolbar');
    let any = false;
    if (need && need.actions && need.actions.reset_exclusions) {
      const reset = el('button', 'btn btn-ghost', 'Сбросить исключения');
      reset.type = 'button';
      reset.addEventListener('click', () => {
        const q = (lastArgs && lastArgs.query) || input.value.trim();
        syncNeedState(q, []);
        runSearch(null, { query: q, skipPhoto: true });
      });
      bar.appendChild(reset);
      any = true;
    }
    if (need && need.actions && need.actions.show_others) {
      const more = el('button', 'btn btn-ghost', 'Показать другие');
      more.type = 'button';
      more.addEventListener('click', () => {
        const q = (lastArgs && lastArgs.query) || input.value.trim();
        const ids = needExcludeIdsForQuery(q);
        (need.items || []).forEach((item) => {
          if (item && item.id && !ids.includes(item.id)) ids.push(item.id);
        });
        syncNeedState(q, ids);
        runSearch(null, { query: q, skipPhoto: true });
      });
      bar.appendChild(more);
      any = true;
    }
    return any ? bar : null;
  }

  function appendNeedUnderstood(body, need) {
    if (!need || !body) return;
    if (need.how_we_choose) {
      const box = el('details', 'how-we-choose');
      box.appendChild(el('summary', null, need.how_we_choose.title || 'Как мы выбираем'));
      box.appendChild(el('p', 'understood-phrase', need.how_we_choose.principle || ''));
      if (Array.isArray(need.how_we_choose.steps)) {
        const ul = el('ul', 'how-we-choose-list');
        need.how_we_choose.steps.forEach((step) => ul.appendChild(el('li', null, step)));
        box.appendChild(ul);
      }
      const about = el('p', 'understood-phrase', '');
      const a = el('a', null, 'Подробнее на странице «О проекте»');
      a.href = '/about.html#how-we-choose';
      about.appendChild(a);
      box.appendChild(about);
      body.appendChild(box);
    }
    const ranking = need.ranking;
    if (ranking && Array.isArray(ranking.criteria) && ranking.criteria.length) {
      body.appendChild(
        el(
          'p',
          'understood-phrase',
          'Критерии лучших: ' +
            ranking.criteria.map((c) => c.label || c.id).filter(Boolean).join(' · ')
        )
      );
    }
    const u = need.understood;
    if (!u) return;
    if (u.category) body.appendChild(el('p', 'understood-phrase', 'Категория: ' + u.category));
    if (u.must && u.must.length) {
      body.appendChild(
        el('p', 'understood-phrase', 'Обязательно: ' + u.must.map((m) => m.label).join('; '))
      );
    }
    if (u.prefer && u.prefer.length) {
      body.appendChild(
        el('p', 'understood-phrase', 'Предпочтения: ' + u.prefer.map((m) => m.label).join('; '))
      );
    }
    if (u.unknown && u.unknown.length) {
      body.appendChild(
        el(
          'p',
          'understood-phrase',
          'Нет в данных каталога: ' +
            u.unknown.map((m) => m.label + (m.note ? ' (' + m.note + ')' : '')).join('; ')
        )
      );
    }
  }

  /** Реальные предложения провайдера (is_demo === false). Демо не показываем как выдачу. */
  function renderRealOffersBlock(offers) {
    if (!offers || typeof offers !== 'object') return null;
    const catalog = offers.catalog || null;
    const need = offers.need_match || null;
    const useNeedPick = !!(need && Array.isArray(need.items));
    const realItems = (useNeedPick
      ? need.items
      : Array.isArray(offers.items)
        ? offers.items
        : []
    ).filter((o) => o && o.is_demo === false);

    if (!realItems.length) {
      if (catalog && catalog.enabled) {
        const empty = el('div', 'understood glass offers offers-empty');
        empty.appendChild(el('h2', null, catalogEmptyTitle(offers)));
        empty.appendChild(el('p', 'offers-note', catalogUnavailableMessage(offers)));
        appendNeedUnderstood(empty, need);
        appendFilterHints(empty, offers);
        return empty;
      }
      return null;
    }

    const visibleItems = realItems.filter((o) => !isAffiliateOffer(o) || offerMarkingOk(o));
    const box = el('div', 'understood glass offers');
    box.appendChild(el('h2', null, 'Предложения'));
    const fetchedSet = [
      ...new Set(visibleItems.map((o) => o.fetched_at).filter(Boolean).map((v) => formatFetchedAt(v))),
    ];

    const hasBestFor = visibleItems.some((o) => o && o.best_for && o.best_for.label);
    let mode = hasBestFor ? 'best_for' : 'score';
    const tools = el('div', 'offer-tools');
    const list = el('ul', 'offers-list' + (hasBestFor ? ' is-best-strip' : ''));

    if (need && need.catalog_note) {
      box.appendChild(el('p', 'offers-catalog-note', String(need.catalog_note)));
    }
    if (need && Array.isArray(need.extra_nominations) && need.extra_nominations.length) {
      const extra = el('details', 'offers-extra-nominations');
      const n = need.extra_nominations.length;
      extra.appendChild(
        el('summary', null, 'Ещё ' + n + ' ' + (n === 1 ? 'подборка' : n < 5 ? 'подборки' : 'подборок'))
      );
      const ul = el('ul', 'offers-extra-list');
      need.extra_nominations.forEach((nom) => {
        const li = el('li', 'offers-extra-item');
        const label = String((nom && nom.label) || '');
        const title = String((nom && nom.winner_title) || '');
        const shop = String((nom && nom.winner_shop) || '');
        const price =
          nom && nom.winner_price != null && Number.isFinite(Number(nom.winner_price))
            ? Number(nom.winner_price) + ' ₽'
            : '';
        li.appendChild(el('span', 'offers-extra-label', label));
        li.appendChild(
          el(
            'span',
            'offers-extra-meta',
            [title, shop, price].filter(Boolean).join(' · ')
          )
        );
        if (nom && nom.reason) {
          li.appendChild(el('span', 'offers-extra-reason', String(nom.reason)));
        }
        ul.appendChild(li);
      });
      extra.appendChild(ul);
      box.appendChild(extra);
    }

    function paint() {
      const rows =
        mode === 'best_for'
          ? visibleItems.slice()
          : visibleItems.slice().sort((a, b) => compareClientOffers(a, b, mode));
      list.replaceChildren();
      rows.forEach((o) => {
        const li = el('li', 'offers-row is-real');
        li.dataset.offerKey = offerKey(o);
        if (o.best_for && o.best_for.id) li.dataset.bestFor = String(o.best_for.id);

        const media = el('div', 'offers-media');
        appendOfferThumb(media, o.image_url);
        li.appendChild(media);

        const main = el('div', 'offers-main');
        const badges =
          Array.isArray(o.best_for_list) && o.best_for_list.length
            ? o.best_for_list
            : o.best_for && o.best_for.label
              ? [o.best_for]
              : [];
        if (badges.length) {
          const badgeRow = el('div', 'offers-best-for-row');
          badges.forEach((b) => {
            badgeRow.appendChild(el('p', 'offers-best-for', String(b.label)));
          });
          main.appendChild(badgeRow);
        }
        if (o.best_for && o.best_for.reason) {
          main.appendChild(el('p', 'offers-best-reason', String(o.best_for.reason)));
        }
        if (o.selection_why) {
          const why = el('details', 'offers-why');
          const sum = el('summary', null, 'Почему выбрано');
          why.appendChild(sum);
          why.appendChild(
            el('p', 'offers-why-line', o.selection_why.reason || o.best_for && o.best_for.reason || '')
          );
          if (Array.isArray(o.selection_why.used_attrs) && o.selection_why.used_attrs.length) {
            why.appendChild(
              el(
                'p',
                'offers-why-line',
                'Признаки: ' +
                  o.selection_why.used_attrs
                    .map((a) => {
                      const v =
                        a.value && typeof a.value === 'object'
                          ? JSON.stringify(a.value)
                          : String(a.value);
                      return a.id + '=' + v + ' (' + a.confidence + ', ' + a.source + ')';
                    })
                    .join('; ')
              )
            );
          }
          if (Array.isArray(o.selection_why.missing_attrs) && o.selection_why.missing_attrs.length) {
            why.appendChild(
              el(
                'p',
                'offers-why-line',
                'Не оценено / нет в данных: ' + o.selection_why.missing_attrs.join(', ')
              )
            );
          }
          const full =
            o.selection_why.known_attrs != null && o.selection_why.total_attrs != null
              ? 'Полнота данных по категории: ' +
                o.selection_why.known_attrs +
                ' из ' +
                o.selection_why.total_attrs +
                ' признаков.'
              : '';
          if (full) why.appendChild(el('p', 'offers-why-line', full));
          if (o.selection_why.data_note) {
            why.appendChild(el('p', 'offers-why-line', o.selection_why.data_note));
          }
          if (o.selection_why.independence_note) {
            why.appendChild(el('p', 'offers-why-line', o.selection_why.independence_note));
          }
          main.appendChild(why);
        }
        // Имя бренда как в фиде/реестре (Finn Flare, 2MOOD…) — без перевода.
        const brandLabel = String(o.brand || o.marketplace || '').trim();
        main.appendChild(
          el('p', 'offers-meta offers-store', brandLabel || 'Нет данных')
        );
        const titleText = o.title || 'Без названия';
        const name = el('p', 'offers-name is-clamped', titleText);
        name.title = titleText;
        main.appendChild(name);
        if (titleText.length > 72) {
          const moreTitle = el('button', 'btn-link offers-title-more', 'Показать название');
          moreTitle.type = 'button';
          moreTitle.addEventListener('click', () => {
            const open = name.classList.toggle('is-clamped') === false;
            moreTitle.textContent = open ? 'Свернуть название' : 'Показать название';
          });
          main.appendChild(moreTitle);
        }
        const price = el('p', 'offers-price', formatOfferPrice(o) || 'Уточнить цену');
        main.appendChild(price);
        if (o.price_note) main.appendChild(el('p', 'offers-meta offers-price-note', o.price_note));
        const facts = [];
        if (o.category) facts.push(o.category);
        if (o.color) facts.push(o.color);
        if (o.size) facts.push('р. ' + o.size);
        if (facts.length) main.appendChild(el('p', 'offers-meta offers-facts', facts.join(' · ')));
        li.appendChild(main);

        const url = safeUrl(o.affiliate_url || o.url);
        let hostName = '';
        try { hostName = url ? new URL(url).hostname : ''; } catch (_) { hostName = ''; }
        const markingOk = offerMarkingOk(o);
        const realLink =
          url && markingOk && hostName !== 'demo.local' && !hostName.endsWith('.demo.local');

        const actions = el('div', 'offers-actions');
        if (realLink) {
          const a = el('a', 'btn offers-open', 'Перейти к товару');
          a.href = url;
          a.target = '_blank';
          a.rel = 'sponsored noopener noreferrer';
          actions.appendChild(a);
        }
        const secondary = el('div', 'offers-actions-secondary');
        const pick = el(
          'button',
          'btn btn-ghost',
          pickedOffers.some((item) => item.key === offerKey(o)) ? 'В сравнении' : 'Сравнить'
        );
        pick.type = 'button';
        pick.setAttribute('aria-label', 'Сравнить предложение');
        if (pickedOffers.some((item) => item.key === offerKey(o))) li.classList.add('is-picked');
        pick.addEventListener('click', (e) => {
          e.stopPropagation();
          togglePick(o);
          paint();
        });
        secondary.appendChild(pick);
        const saveOffer = el('button', 'btn btn-ghost', 'В избранное');
        saveOffer.type = 'button';
        saveOffer.setAttribute('aria-label', 'Добавить в избранное');
        saveOffer.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!offerMarkingOk(o)) {
            setStatus('Нельзя сохранить предложение без обязательной маркировки.', 'error');
            return;
          }
          const parsed = (lastData && lastData.parsed) || {};
          const queryText = (lastArgs && lastArgs.query) || input.value.trim();
          const fallback = thingName(parsed, queryText, !!(lastData && lastData.photo_used));
          addSaved({
            type: 'offer',
            id: o.id || undefined,
            item: o.title || fallback || 'Предложение',
            title: o.title || fallback || 'Предложение',
            price: Number.isFinite(Number(o.price)) ? Number(o.price) : null,
            currency: o.currency || '',
            price_mode: o.price_mode || '',
            price_note: o.price_note || '',
            legal_text: o.legal_text || '',
            image_url: o.image_url || '',
            fetched_at: o.fetched_at || '',
            is_demo: false,
            product_url: safeUrl(o.product_url) || '',
            affiliate_url: realLink ? url : '',
            url: realLink ? url : '',
            source: o.source || '',
            place: o.marketplace || o.source || '',
            store_title: o.store_title || '',
            query: queryText,
            search_type: lastData && lastData.photo_used ? 'photo' : 'text',
          });
        });
        secondary.appendChild(saveOffer);
        actions.appendChild(secondary);
        if (need && o.id) {
          const excludeBtn = el('button', 'btn-link offers-exclude', 'Убрать из подбора');
          excludeBtn.type = 'button';
          excludeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const q = (lastArgs && lastArgs.query) || input.value.trim();
            const ids = needExcludeIdsForQuery(q);
            if (!ids.includes(o.id)) ids.push(o.id);
            syncNeedState(q, ids);
            runSearch(null, { query: q, skipPhoto: true });
          });
          actions.appendChild(excludeBtn);
        }
        li.appendChild(actions);

        const legalWrap = el('div', 'offers-legal-wrap');
        appendOfferLegal(legalWrap, o.legal_text);
        if (fetchedSet.length !== 1 && o.fetched_at) {
          legalWrap.appendChild(
            el('p', 'offers-updated', 'Получено нашим сервисом: ' + formatFetchedAt(o.fetched_at))
          );
        }
        if (o.source_updated_at) {
          const sellerUpd = formatOfferDate(o.source_updated_at) || formatFetchedAt(o.source_updated_at);
          if (sellerUpd) {
            legalWrap.appendChild(el('p', 'offers-updated', 'Обновлено продавцом: ' + sellerUpd));
          }
        }
        li.appendChild(legalWrap);
        list.appendChild(li);
      });
    }

    function tool(label, value) {
      const btn = el('button', 'btn btn-ghost', label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        mode = value;
        tools.querySelectorAll('button').forEach((b) => b.classList.toggle('is-on', b.dataset.value === mode));
        paint();
      });
      btn.dataset.value = value;
      if (value === mode) btn.classList.add('is-on');
      tools.appendChild(btn);
    }
    if (hasBestFor) tool('По критериям', 'best_for');
    tool('По релевантности', 'score');
    const comparablePrice = visibleItems.some(
      (o) => String(o.price_mode || '') === 'amount' && offerCurrency(o)
    );
    if (comparablePrice) tool('По цене', 'price');
    tool('По источнику', 'source');
    box.appendChild(tools);
    box.appendChild(list);
    paint();
    return box;
  }

  /** Статичные рекламные слоты у подвала — временно выключены. */
  function renderAdPlacement() {
    const block = document.getElementById('ad-placement');
    if (block) block.hidden = true;
    if (!adBody) return;
    adBody.replaceChildren();
    return;
    const list = el('ul', 'ad-slots');
    const slots = [
      { title: 'Рекламное место', note: 'Демонстрация размещения' },
      { title: 'Рекламное место', note: 'Демонстрация размещения' },
      { title: 'Рекламное место', note: 'Демонстрация размещения' },
    ];
    slots.forEach((slot, i) => {
      const li = el('li', 'ad-slot glass');
      li.tabIndex = 0;
      li.setAttribute('role', 'button');
      li.setAttribute('aria-label', slot.title + ' ' + (i + 1) + '. Подсказка о рекламе');
      li.appendChild(el('p', 'ad-slot-title', slot.title));
      li.appendChild(el('p', 'ad-slot-note', slot.note));
      const pop = el('div', 'ad-pop', 'Здесь могла бы быть ваша реклама');
      pop.setAttribute('role', 'tooltip');
      li.appendChild(pop);
      const toggleAd = () => {
        const open = !li.classList.contains('is-ad');
        list.querySelectorAll('.ad-slot.is-ad').forEach((row) => row.classList.remove('is-ad'));
        if (open) li.classList.add('is-ad');
      };
      li.addEventListener('click', () => toggleAd());
      li.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        toggleAd();
      });
      list.appendChild(li);
    });
    adBody.appendChild(list);
  }

  const DISPLAY_GROUP_ORDER = [
    'Официальный магазин бренда',
    'Другие места поиска',
    'Маркетплейсы',
    'Реселлеры и ресейл',
  ];

  function sourceGroup(source) {
    if (source && source.display_group_label) return source.display_group_label;
    const g = source && source.display_group;
    if (g === 'official') return 'Официальный магазин бренда';
    if (g === 'reseller') return 'Реселлеры и ресейл';
    if (g === 'other') return 'Другие места поиска';
    if (g === 'marketplace_tail') return 'Маркетплейсы';
    if (source && (source.link_kind === 'official_store_entry' || source.type === 'official_store')) {
      return 'Официальный магазин бренда';
    }
    const id = String((source && source.id) || '');
    if (id === 'ozon' || id === 'wildberries' || id === 'yandex_market') return 'Маркетплейсы';
    if (id === 'avito' || id === 'lamoda' || id === 'lamoda_ru') return 'Другие места поиска';
    if (id === 'ebay' || id === 'vestiaire') return 'Реселлеры и ресейл';
    return 'Другие места поиска';
  }

  function openLinkLabel(source) {
    const kind = source && source.link_kind;
    if (kind === 'official_store_entry') return 'Открыть сайт';
    if (kind === 'store_entry') return 'Открыть сайт';
    if (source && source.phrase_accepts_query === false) return 'Открыть сайт';
    return 'Открыть поиск';
  }

  function sourceDisplayKey(source) {
    const g = source && source.display_group;
    if (g === 'official' || g === 'reseller' || g === 'other' || g === 'marketplace_tail') return g;
    const title = sourceGroup(source);
    if (title === 'Официальный магазин бренда') return 'official';
    if (title === 'Реселлеры и ресейл') return 'reseller';
    if (title === 'Маркетплейсы') return 'marketplace_tail';
    return 'other';
  }

  function phraseForCopy(source, parsed) {
    const prepared = source && source.search_phrase_used;
    if (prepared && String(prepared).trim()) {
      return { text: String(prepared).trim(), note: null };
    }
    const general =
      (parsed && parsed.search_phrase)
      || (lastArgs && lastArgs.query)
      || input.value.trim()
      || '';
    if (!general) return { text: '', note: 'Нет подготовленной фразы для копирования.' };
    return {
      text: String(general).trim(),
      note: 'Общий нормализованный запрос (отдельная адаптация для площадки не сформирована).',
    };
  }

  async function copyTextWithFeedback(text, okMsg) {
    const value = String(text || '').trim();
    if (!value) {
      setStatus('Нечего копировать.', 'error');
      return false;
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(value);
        setStatus(okMsg || 'Скопировано.', 'ok');
        return true;
      }
      throw new Error('clipboard unavailable');
    } catch (_) {
      const box = el('div', 'understood glass copy-fallback');
      box.appendChild(el('p', 'understood-phrase', 'Скопируйте текст вручную:'));
      const pre = el('pre', 'copy-fallback-text', value);
      pre.setAttribute('tabindex', '0');
      box.appendChild(pre);
      try {
        const range = document.createRange();
        range.selectNodeContents(pre);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      } catch (_) { /* ignore */ }
      resultsBody.prepend(box);
      setStatus('Буфер обмена недоступен — текст выделен для ручного копирования.', 'error');
      return false;
    }
  }

  function sourceTransferSummary(source) {
    const details = Array.isArray(source.filter_details) ? source.filter_details : [];
    const applied = details.filter((d) => d && d.kind === 'applied');
    const inQuery = details.filter((d) => d && d.kind === 'in_query');
    const manual = details.filter((d) => d && (d.kind === 'manual' || d.kind === 'error'));
    const infos = details.filter((d) => d && d.kind === 'info');
    const bits = [];
    if (applied.length) bits.push('фильтры: ' + applied.map((d) => d.text).join('; '));
    if (inQuery.length) bits.push('в фразе: ' + inQuery.map((d) => d.text).join('; '));
    if (manual.length) bits.push('на сайте: ' + manual.map((d) => d.text).join('; '));
    infos.forEach((d) => { if (d.text) bits.push(d.text); });
    if (source.sort_price_note && !applied.some((d) => /сортиров/i.test(d.text || ''))) {
      bits.push(source.sort_price_note);
    }
    if (!bits.length) bits.push('дополнительные критерии в ссылку не добавлялись');
    return bits.join(' · ');
  }

  function renderSourceCard(source, thing, parsed) {
    const card = el('li', 'source-card');
    card.dataset.group = sourceDisplayKey(source);
    const head = el('div', 'source-card-head');
    const name = source.name || 'Площадка';
    head.appendChild(el('span', 'source-mark', name.trim().charAt(0).toUpperCase() || '?'));
    const titles = document.createElement('div');
    titles.appendChild(el('p', 'source-name', name));
    const metaBits = [];
    if (source.type_label || source.type) metaBits.push(source.type_label || source.type);
    if (source.link_kind === 'store_entry' || source.phrase_accepts_query === false) {
      metaBits.push('переход на сайт');
    } else if (source.link_kind === 'official_store_entry') {
      metaBits.push('официальный сайт');
    }
    if (metaBits.length) titles.appendChild(el('p', 'source-meta', metaBits.join(' · ')));
    head.appendChild(titles);
    card.appendChild(head);
    const url = safeUrl(source.url);
    const actions = el('div', 'source-actions');
    if (url) {
      const a = el('a', 'btn', openLinkLabel(source));
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      actions.appendChild(a);

      const copyPhrase = el('button', 'btn btn-ghost', 'Скопировать запрос');
      copyPhrase.type = 'button';
      copyPhrase.addEventListener('click', async () => {
        const pack = phraseForCopy(source, parsed);
        if (pack.note && !source.search_phrase_used) {
          const ok = await copyTextWithFeedback(pack.text, 'Запрос скопирован.');
          if (ok) setStatus('Запрос скопирован. ' + pack.note, 'ok');
          return;
        }
        await copyTextWithFeedback(pack.text, 'Запрос скопирован.');
      });
      actions.appendChild(copyPhrase);

      const copy = el('button', 'btn btn-ghost', 'Копировать ссылку');
      copy.type = 'button';
      copy.addEventListener('click', async () => {
        await copyTextWithFeedback(url, 'Ссылка скопирована.');
      });
      actions.appendChild(copy);

      const saveLink = el('button', 'btn btn-ghost', 'В избранное');
      saveLink.type = 'button';
      saveLink.addEventListener('click', () => {
        const label = thing || name;
        addSaved({
          type: 'link',
          item: label,
          title: label,
          place: name,
          url: url,
          query: (lastArgs && lastArgs.query) || input.value.trim(),
          search_type: lastData && lastData.photo_used ? 'photo' : 'text',
        });
      });
      actions.appendChild(saveLink);
    }
    card.appendChild(actions);
    if (!url && source.error) {
      card.appendChild(el('p', 'source-note is-error', source.error));
    }
    return card;
  }

  function focusQuery() {
    input.focus();
    const box = document.getElementById('search');
    if (box) box.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
  }

  function armScrollGuard() {
    userScrolledDuringSearch = false;
    if (scrollGuardBound) return;
    scrollGuardBound = true;
    const onScroll = () => {
      if (!busy) return;
      userScrolledDuringSearch = true;
    };
    window.addEventListener('wheel', onScroll, { passive: true });
    window.addEventListener('touchmove', onScroll, { passive: true });
    window.addEventListener('keydown', (e) => {
      if (!busy) return;
      if (e.key === 'PageDown' || e.key === 'PageUp' || e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End' || e.key === ' ') {
        userScrolledDuringSearch = true;
      }
    });
  }

  function scrollToResults() {
    if (userScrolledDuringSearch) return;
    // При наличии карточек целимся в блок предложений, иначе статус «найдено» легко пролистать мимо.
    const target =
      document.querySelector('#results-body .offers') ||
      document.getElementById('results');
    if (!target) return;
    const rect = target.getBoundingClientRect();
    const vh = window.innerHeight || 800;
    const header = document.querySelector('.site-header');
    const headerH = header ? Math.ceil(header.getBoundingClientRect().height) : 0;
    const narrow = window.innerWidth <= 720;
    const safeTop = headerH + (narrow ? 28 : 16);
    const bandTop = Math.max(safeTop, Math.round(vh * 0.18));
    const bandBottom = Math.round(vh * 0.55);
    if (rect.top >= bandTop && rect.top <= bandBottom && rect.bottom > vh * 0.4) return;
    const desired = Math.round(vh * 0.22);
    const top = Math.max(0, window.scrollY + rect.top - desired);
    window.scrollTo({ top: top, behavior: reduceMotion ? 'auto' : 'smooth' });
  }

  function countCatalogCards(data) {
    if (data && data.offers && data.offers.need_match && Array.isArray(data.offers.need_match.items)) {
      return data.offers.need_match.items.filter((o) => o && o.is_demo === false).length;
    }
    if (data && data.offers && Array.isArray(data.offers.items)) {
      return data.offers.items.filter((o) => o && o.is_demo === false).length;
    }
    return 0;
  }

  function renderMarkets(sources, p, data) {
    const n = Array.isArray(sources) ? sources.length : 0;
    if (!n) return null;
    const noCatalogCards = countCatalogCards(data) === 0;
    const markets = el('div', noCatalogCards ? 'understood glass markets-open' : 'markets-details-body');
    markets.id = 'markets-block';
    if (noCatalogCards) {
      markets.appendChild(el('h2', null, 'Поиск на сайтах магазинов'));
      markets.appendChild(
        el(
          'p',
          'understood-phrase',
          'Это поисковые ссылки, а не найденные товары из каталога VishFind. Переходов: '
            + n
            + '.'
            + (p.search_phrase ? ' Фраза: «' + p.search_phrase + '».' : '')
        )
      );
    } else {
      markets.appendChild(el('h2', null, 'Поиск на сайтах магазинов'));
      markets.appendChild(
        el(
          'p',
          'understood-phrase',
          'Дополнительные поисковые ссылки, не карточки каталога. Переходов: '
            + n
            + '.'
            + (p.search_phrase ? ' Фраза: «' + p.search_phrase + '».' : '')
        )
      );
    }
    if (data && data.web_search && data.web_search.user_requested) {
      const webCount = Array.isArray(data.web_results) ? data.web_results.length : 0;
      markets.appendChild(
        el(
          'p',
          'understood-phrase',
          webCount
            ? 'Дополнительных веб-ссылок: ' + webCount + ' (неподтверждённые страницы).'
            : 'Дополнительных веб-ссылок нет.'
        )
      );
    }

    const filterBar = el('div', 'link-group-filters');
    filterBar.setAttribute('role', 'toolbar');
    filterBar.setAttribute('aria-label', 'Фильтр групп ссылок');
    const filterDefs = [
      { id: 'all', label: 'Все' },
      { id: 'official', label: 'Официальные' },
      { id: 'other', label: 'Другие сайты' },
      { id: 'marketplace_tail', label: 'Маркетплейсы' },
      { id: 'reseller', label: 'Ресейл' },
    ];
    const groupsHost = el('div', 'link-groups-host');

    function paintGroups() {
      groupsHost.replaceChildren();
      const filtered =
        linkGroupFilter === 'all'
          ? sources
          : sources.filter((s) => sourceDisplayKey(s) === linkGroupFilter);
      if (!filtered.length) {
        groupsHost.appendChild(
          el('p', 'understood-phrase', 'В этой группе сейчас нет ссылок. Выберите «Все» или другую группу.')
        );
        return;
      }
      const groups = new Map();
      filtered.forEach((s) => {
        const title = sourceGroup(s);
        if (!groups.has(title)) groups.set(title, []);
        groups.get(title).push(s);
      });
      const titles = [];
      DISPLAY_GROUP_ORDER.forEach((t) => {
        if (groups.has(t)) titles.push(t);
      });
      groups.forEach((_, t) => {
        if (!titles.includes(t)) titles.push(t);
      });
      const thing = thingName(p, (lastArgs && lastArgs.query) || input.value.trim(), !!(lastData && lastData.photo_used));
      titles.forEach((title) => {
        const items = groups.get(title);
        if (!items || !items.length) return;
        const group = el('div', 'source-group');
        group.appendChild(el('h3', null, title));
        const list = el('ul', 'source-cards source-list');
        items.forEach((s) => list.appendChild(renderSourceCard(s, thing, p)));
        group.appendChild(list);
        groupsHost.appendChild(group);
      });
    }

    filterDefs.forEach((def) => {
      const btn = el('button', 'btn btn-ghost link-group-filter', def.label);
      btn.type = 'button';
      btn.dataset.filter = def.id;
      if (linkGroupFilter === def.id) {
        btn.classList.add('is-active');
        btn.setAttribute('aria-pressed', 'true');
      } else {
        btn.setAttribute('aria-pressed', 'false');
      }
      btn.addEventListener('click', () => {
        linkGroupFilter = def.id;
        filterBar.querySelectorAll('.link-group-filter').forEach((b) => {
          const on = b.dataset.filter === linkGroupFilter;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        paintGroups();
      });
      filterBar.appendChild(btn);
    });

    markets.appendChild(filterBar);
    markets.appendChild(groupsHost);
    paintGroups();
    if (noCatalogCards) return markets;
    const wrap = el('details', 'understood glass markets-details');
    const summary = document.createElement('summary');
    summary.textContent = 'Продолжить поиск в магазинах';
    wrap.appendChild(summary);
    wrap.appendChild(markets);
    return wrap;
  }

  function renderRecognition(p, data) {
    const photoUsed = !!(data && data.photo_used);
    const details = el('details', 'understood glass results-recog');
    const summary = document.createElement('summary');
    summary.textContent = photoUsed ? 'Как распознано фото' : 'Как распознан запрос';
    details.appendChild(summary);
    const body = el('div', 'results-params-body recog');
    const need = data && data.offers && data.offers.need_match;
    appendNeedUnderstood(body, need);
    if (aiEnabled && photoUsed) {
      const photoBlock = renderPhotoAttrs(data.photo);
      if (photoBlock) {
        body.appendChild(el('p', 'source-passed-label', 'Что видно на фото'));
        body.appendChild(photoBlock);
      }
    }
    body.appendChild(renderRecognizedSummary(p, data, { embedded: true }));
    details.appendChild(body);
    return details;
  }

  function canSimplifyQuery(p, data) {
    if (!p) return false;
    const rest = String(p.rest || '');
    if (rest.length > 24) return true;
    if (/карман|молни|застёж|застеж|шов|воротник|фурнитур/i.test(rest)) return true;
    const photo = data && data.photo;
    if (photo && (photo.hardware_and_details || photo.pockets || photo.closure)) {
      // Есть детали фото, а фраза всё ещё длиннее компактной.
      const phrase = String(p.search_phrase || '');
      if (phrase.split(/\s+/).length > 4) return true;
    }
    return false;
  }

  function simplifyAndResearch() {
    if (!lastData || !lastData.parsed) {
      setStatus('Нет текущего результата для упрощения.', 'error');
      return;
    }
    const p = lastData.parsed;
    if (!canSimplifyQuery(p, lastData)) {
      setStatus('Упрощать уже нечего — фраза и так короткая.', 'ok');
      return;
    }
    if (!Criteria || !userCriteriaHost) return;
    if (criteriaApi && criteriaApi.destroy) criteriaApi.destroy();
    const next = Criteria.stateFromParsed(p);
    // Убираем второстепенный хвост, сохраняем тип/бренд/цвет/бюджет/сортировку.
    next.rest = '';
    next.materials = [];
    next.styles = [];
    next.fits = [];
    next.conditions = [];
    next.cleared = next.cleared || {};
    next.cleared.rest = true;
    next.cleared.features = true;
    next.delivery_preference = 'any';
    const ps = lastData.price_sort || next.price_sort || 'default';
    next.price_sort = ps === 'asc' || ps === 'desc' ? ps : 'default';
    next.prefer_cheaper = next.price_sort === 'asc';
    criteriaApi = Criteria.mount(userCriteriaHost, next, criteriaMountOpts());
    // Повторный поиск без повторного vision.
    runSearch(null, { skipPhoto: true, attributes_priority: true });
  }

  function renderResultsDisclaimer() {
    const wrap = el('details', 'results-offers-note');
    const summary = document.createElement('summary');
    summary.textContent = 'О предложениях и продавцах';
    wrap.appendChild(summary);
    const note = el('p', 'results-disclaimer');
    note.textContent =
      'VishFind подбирает ссылки на сторонние сайты. '
      + 'Наличие, цену и подлинность проверяйте у продавца.';
    wrap.appendChild(note);
    return wrap;
  }

  function renderEmpty(p, data, triedPhotoWithoutAi) {
    markResultsReady();
    const box = el('div', 'understood glass result-empty');
    box.appendChild(el('h2', null, 'Поиск не дал результатов'));
    box.appendChild(
      el(
        'p',
        'understood-phrase',
        'В каталоге VishFind и в проверенных поисковых ссылках по этому запросу ничего не собрали. Измените формулировку или критерии — это не утверждение, что товара нет в продаже.'
      )
    );
    appendFilterHints(box, data && data.offers);
    const change = el('button', 'btn btn-primary', 'Изменить запрос');
    change.type = 'button';
    change.addEventListener('click', focusQuery);
    box.appendChild(change);
    resultsBody.appendChild(box);
    setNewQueryVisible(true);
    resultsBody.appendChild(renderRecognition(p, data));
    resultsBody.appendChild(renderResultsDisclaimer());
    renderSmartHints(p, triedPhotoWithoutAi, true);
  }

  function userWantsWebSearch() {
    return !!(webSearchOpt && !webSearchOpt.disabled && webSearchOpt.checked && webSearchServerEnabled);
  }

  function syncWebSearchOptUi() {
    if (!webSearchOpt) return;
    webSearchOpt.disabled = !webSearchServerEnabled;
    if (!webSearchServerEnabled) {
      webSearchOpt.checked = false;
      if (webSearchHint) {
        webSearchHint.textContent =
          'Сейчас на сервере внешний поиск ссылок выключен. Локальный разбор запроса и переходы работают без него.';
      }
    } else if (webSearchHint) {
      webSearchHint.textContent =
        'При включении поисковая фраза передаётся внешнему сервису Ollama для поиска ссылок.';
    }
  }

  function renderResults(data) {
    lastData = data;
    markResultsReady();
    resultsBody.replaceChildren();
    const p = data.parsed || {};
    const sources = Array.isArray(data.sources) ? data.sources : [];
    const realOffers = data.offers && Array.isArray(data.offers.items)
      ? data.offers.items.filter((o) => o && o.is_demo === false)
      : [];
    const needPick = data.offers && data.offers.need_match && Array.isArray(data.offers.need_match.items)
      ? data.offers.need_match.items.filter((o) => o && o.is_demo === false)
      : [];
    const triedPhotoWithoutAi = !!(imageDataUrl && !aiEnabled);

    renderSmartHints(p, triedPhotoWithoutAi, true);

    const need = data.offers && data.offers.need_match;
    const toolbar = renderResultsToolbar(need);
    if (toolbar) resultsBody.appendChild(toolbar);

    const offersBlock = renderRealOffersBlock(data.offers);
    const hasCatalogBlock = !!offersBlock;
    if (!sources.length && !realOffers.length && !needPick.length && !hasCatalogBlock) {
      renderEmpty(p, data, triedPhotoWithoutAi);
      staggerIn(resultsBody.querySelectorAll('.understood'));
      return;
    }

    // Сначала реальные карточки каталога, затем поисковые переходы (не смешиваем).
    if (offersBlock) resultsBody.appendChild(offersBlock);

    const marketsBlock = sources.length ? renderMarkets(sources, p, data) : null;
    if (marketsBlock) resultsBody.appendChild(marketsBlock);
    // Действия «Сохранить / Новый запрос» — в #query-actions у области запроса (не в выдаче).
    setNewQueryVisible(true);
    if (Array.isArray(data.web_results) && data.web_results.length) {
      const webBox = el('div', 'understood glass');
      webBox.appendChild(el('h2', null, 'Уточнение из интернета'));
      webBox.appendChild(
        el('p', 'understood-phrase', 'Неподтверждённые страницы веб-поиска — не товары с ценой.')
      );
      const ul = el('ul', 'source-list');
      data.web_results.forEach((w) => {
        const li = el('li');
        const a = el('a', null, w.title || w.url);
        a.href = w.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        li.appendChild(a);
        ul.appendChild(li);
      });
      webBox.appendChild(ul);
      resultsBody.appendChild(webBox);
    }

    const secondary = el('div', 'results-secondary');
    if (canSimplifyQuery(p, data)) {
      const simplifyBtn = el('button', 'btn btn-ghost', 'Упростить запрос');
      simplifyBtn.type = 'button';
      simplifyBtn.addEventListener('click', () => simplifyAndResearch());
      secondary.appendChild(simplifyBtn);
    }
    secondary.appendChild(renderRecognition(p, data));
    resultsBody.appendChild(secondary);
    // Общее пояснение о сторонних сайтах — свёрнутый блок в самом низу выдачи.
    resultsBody.appendChild(renderResultsDisclaimer());

    staggerIn(resultsBody.querySelectorAll('.understood, .source-card, .offers-row'));
  }

  function loadHistory() {
    try {
      const raw = JSON.parse(localStorage.getItem(historyStorageKey()) || '[]');
      if (!Array.isArray(raw)) return [];
      // Сбрасываем любые ранее сохранённые thumb/base64.
      return raw
        .filter((item) => item && typeof item === 'object')
        .map((item) => Object.assign({}, item, { thumb: null }));
    } catch (_) {
      return [];
    }
  }

  function saveHistory(list) {
    const slim = list.slice(0, 20).map((item) => Object.assign({}, item, { thumb: null }));
    try {
      localStorage.setItem(historyStorageKey(), JSON.stringify(slim));
    } catch (_) { /* квота браузера — историю в этот раз не пишем */ }
  }

  function formatWhen(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  function renderHistory() {
    if (sheetMode !== 'history' || !sheetBody) return;
    const list = loadHistory();
    sheetBody.replaceChildren();
    if (sheetToolbar) {
      const clearBtn = sheetToolbar.querySelector('button');
      if (clearBtn) clearBtn.hidden = list.length === 0;
    }
    if (!list.length) {
      sheetBody.appendChild(el('p', 'understood-phrase', 'История пока пуста. Она хранится только в этом браузере.'));
      return;
    }
    const grid = el('div', 'history-list');
    list.forEach((item) => {
      const card = el('article', 'history-card glass');
      const main = document.createElement('div');
      const open = el('button', 'history-open', item.query || (item.type === 'photo' ? 'Поиск по фото' : 'Запрос'));
      open.type = 'button';
      open.addEventListener('click', () => repeatHistory(item));
      main.appendChild(open);
      const bits = [
        item.type === 'photo' ? 'фото' : 'текст',
        formatWhen(item.at),
        typeof item.links === 'number' ? item.links + ' ссылок' : '',
        typeof item.offers === 'number' && item.offers > 0 ? item.offers + ' предложений' : '',
      ].filter(Boolean);
      main.appendChild(el('p', 'history-meta', bits.join(' · ')));
      card.appendChild(main);
      const del = el('button', 'chip-remove', 'Удалить');
      del.type = 'button';
      del.addEventListener('click', () => {
        saveHistory(loadHistory().filter((row) => row.id !== item.id));
        renderHistory();
      });
      card.appendChild(del);
      grid.appendChild(card);
    });
    sheetBody.appendChild(grid);
  }

  function repeatHistory(item) {
    if (busy) return;
    closeSheet();
    input.value = item.query || '';
      if (item.criteria && Criteria && userCriteriaHost) {
      if (criteriaApi && criteriaApi.destroy) criteriaApi.destroy();
      const restored = Criteria.stateFromParsed(item.criteria);
      restored.cleared = {};
      if (!restored.category) restored.cleared.category = true;
      if (!restored.color) restored.cleared.color = true;
      if (!restored.size) restored.cleared.size = true;
      if (!restored.brand) restored.cleared.brand = true;
      if (!restored.rest) {
        restored.cleared.rest = true;
        restored.cleared.features = true;
      }
      if (!restored.budget_min && !restored.budget_max) restored.cleared.price = true;
      criteriaApi = Criteria.mount(userCriteriaHost, restored, criteriaMountOpts());
    }
    // Старые записи истории могли содержать thumb — не восстанавливаем image/base64.
    clearPhoto();
    if (item.type === 'photo' && !item.query) {
      setStatus('Загрузите фото заново, чтобы повторить разбор.', 'error');
      if (photoBtn && aiEnabled) photoBtn.focus();
      return;
    }
    if (item.type === 'photo' && !aiEnabled && !item.query) {
      setStatus('AI по фото сейчас недоступен. Опишите вещь текстом, чтобы получить ссылки.', 'error');
      focusQuery();
      return;
    }
    const override = { query: item.query || '' };
    if (item.criteria) {
      override.attributes = {
        category: item.criteria.category || null,
        color: item.criteria.color || null,
        size: item.criteria.size || null,
        brand: item.criteria.brand || null,
        categories: item.criteria.categories || (item.criteria.category ? [item.criteria.category] : []),
        colors: item.criteria.colors || (item.criteria.color ? [item.criteria.color] : []),
        sizes: item.criteria.sizes || (item.criteria.size ? [item.criteria.size] : []),
        brands: item.criteria.brands || (item.criteria.brand ? [item.criteria.brand] : []),
        rest: item.criteria.rest || null,
        budget_min: item.criteria.budget_min != null ? item.criteria.budget_min : null,
        budget_max:
          item.criteria.budget_max != null
            ? item.criteria.budget_max
            : item.criteria.budget != null
              ? item.criteria.budget
              : null,
        budget:
          item.criteria.budget_max != null
            ? item.criteria.budget_max
            : item.criteria.budget != null
              ? item.criteria.budget
              : null,
      };
      override.attributes_priority = true;
      // Пустые поля в сохранённых критериях не должны снова подтягиваться из текста.
      const clear = [];
      if (!item.criteria.category) clear.push('category');
      if (!item.criteria.color) clear.push('color');
      if (!item.criteria.size) clear.push('size');
      if (!item.criteria.brand) clear.push('brand');
      if (!item.criteria.rest) clear.push('rest');
      if (
        item.criteria.budget_min == null
        && item.criteria.budget_max == null
        && item.criteria.budget == null
      ) {
        clear.push('budget', 'budget_min', 'budget_max');
      }
      override.clear_attributes = clear;
    }
    runSearch(null, override);
  }

  async function rememberSearch(query, data, sentPhoto) {
    const realCount = data.offers && Array.isArray(data.offers.items)
      ? data.offers.items.filter((o) => o && o.is_demo === false).length
      : 0;
    const p = data.parsed || {};
    const entry = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      type: sentPhoto ? 'photo' : 'text',
      query: query || '',
      at: new Date().toISOString(),
      links: Array.isArray(data.sources) ? data.sources.length : 0,
      offers: realCount,
      category: p.category || '',
      color: p.color || '',
      size: p.size || '',
      budget: p.budget != null ? p.budget : null,
      criteria: {
        category: p.category || null,
        color: p.color || null,
        size: p.size || null,
        brand: p.brand || null,
        categories: Array.isArray(p.categories) ? p.categories : p.category ? [p.category] : [],
        colors: Array.isArray(p.colors) ? p.colors : p.color ? [p.color] : [],
        sizes: Array.isArray(p.sizes) ? p.sizes : p.size ? [p.size] : [],
        brands: Array.isArray(p.brands) ? p.brands : p.brand ? [p.brand] : [],
        rest: p.rest || null,
        budget: p.budget != null ? p.budget : null,
        budget_min: p.budget_min != null ? p.budget_min : null,
        budget_max: p.budget_max != null ? p.budget_max : p.budget != null ? p.budget : null,
      },
      criteria_version: 2,
      // Фото/base64 в localStorage не пишем (ни оригинал, ни превью).
      thumb: null,
    };
    let list = loadHistory();
    if (entry.type === 'text') list = list.filter((item) => !(item.type === 'text' && item.query === entry.query));
    list.unshift(entry);
    saveHistory(list);
    if (sheetMode === 'history') renderHistory();
  }

  function panelSearchOptions(override) {
    if (override && override.attributes) {
      return {
        attributes: override.attributes,
        attributes_priority: !!(override && override.attributes_priority),
        clear_attributes: Array.isArray(override.clear_attributes) ? override.clear_attributes : [],
      };
    }
    if (!criteriaApi) {
      return { attributes: undefined, attributes_priority: false, clear_attributes: [] };
    }
    const priceError = criteriaApi.priceError;
    if (priceError) {
      return { error: priceError };
    }
    const attributes = criteriaApi.attributes;
    const clear_attributes = criteriaApi.clear_attributes || [];
    // Пустые массивы [] не считаются выбором — иначе priority=true затирает текст на старых серверах.
    const hasAttr = !!(attributes && (
      (Array.isArray(attributes.categories) && attributes.categories.length)
      || (Array.isArray(attributes.colors) && attributes.colors.length)
      || (Array.isArray(attributes.sizes) && attributes.sizes.length)
      || (Array.isArray(attributes.brands) && attributes.brands.length)
      || (Array.isArray(attributes.features) && attributes.features.length)
      || (attributes.category != null && attributes.category !== '')
      || (attributes.color != null && attributes.color !== '')
      || (attributes.size != null && attributes.size !== '')
      || (attributes.brand != null && attributes.brand !== '')
      || (attributes.rest != null && attributes.rest !== '')
      || (attributes.budget_min != null && attributes.budget_min !== '')
      || (attributes.budget_max != null && attributes.budget_max !== '')
      || (attributes.budget != null && attributes.budget !== '')
    ));
    // Sticky clear без выбранных чипов не отправляем: после «Сбросить фильтры»
    // иначе priority+clear затирает разбор нового текста («сумка»/«браслет» → 422).
    if (!hasAttr) {
      return { attributes: undefined, attributes_priority: false, clear_attributes: [] };
    }
    return {
      attributes,
      attributes_priority: true,
      clear_attributes,
    };
  }

  async function runSearch(ev, override) {
    if (ev) ev.preventDefault();

    // Длина: .length после trim (UTF-16), как maxlength=300 и сервер MAX_QUERY_LEN.
    let query = '';
    if (override && Object.prototype.hasOwnProperty.call(override, 'query') && override.query != null) {
      if (typeof override.query !== 'string') {
        setStatus('Запрос должен быть текстом.', 'error');
        return;
      }
      query = override.query.trim();
    } else {
      query = input.value.trim();
    }
    const packed = panelSearchOptions(override);
    if (packed.error) {
      setStatus(packed.error, 'error');
      return;
    }
    const attributes = packed.attributes;
    const attributesPriority = packed.attributes_priority;
    const clearAttributes = packed.clear_attributes || [];

    if (!query && !imageDataUrl && !attributes) {
      setStatus('Введите описание вещи или заполните критерии.', 'error');
      return;
    }
    if (query.length > 300) {
      setStatus('Запрос слишком длинный (максимум 300 символов).', 'error');
      return;
    }

    if (activeAbort) {
      try { activeAbort.abort('superseded'); } catch (_) { /* ignore */ }
    }
    const mySeq = ++searchSeq;
    const controller = new AbortController();
    activeAbort = controller;
    const timeoutMs = imageDataUrl && photoVisionAvailable ? 100_000 : 30_000;
    const timeoutId = setTimeout(() => {
      try { controller.abort('timeout'); } catch (_) { /* ignore */ }
    }, timeoutMs);

    setBusy(true);
    // «Новый запрос» доступен во время ожидания (отмена), отдельно от кнопки «Искать».
    setNewQueryVisible(true);
    armScrollGuard();
    setPickedOffers([]);
    const skipPhoto = !!(override && override.skipPhoto);
    const analyzingPhoto = !!(
      imageDataUrl &&
      photoVisionAvailable &&
      !skipPhoto &&
      !photoAnalysisDone
    );
    const sentPhoto = analyzingPhoto;
    setStatus(analyzingPhoto ? 'Смотрим фото и готовим переходы' : 'Формируем переходы');
    showSkeleton();
    scrollToResults();

    lastArgs = {
      query,
      attributes,
      attributes_priority: attributesPriority,
      clear_attributes: clearAttributes,
    };
    const started = Date.now();
    try {
      const payload = { query };
      if (attributes) payload.attributes = attributes;
      if (attributesPriority || (override && override.attributes_priority)) {
        payload.attributes_priority = true;
      }
      if (clearAttributes.length) payload.clear_attributes = clearAttributes;
      // Повторный разбор фото не запускаем при смене бюджета/сортировки/упрощении.
      if (imageDataUrl && photoVisionAvailable && !skipPhoto && !photoAnalysisDone) {
        criteriaBeforePhoto = snapshotCriteriaState();
        payload.image = imageDataUrl;
      } else if (imageDataUrl && !photoVisionAvailable && !skipPhoto) {
        // Не ждём распознавание при заведомо заблокированном vision.
        clearPhoto();
      }
      // Opt-in: без галочки сервер не вызывает Ollama web_search.
      if (userWantsWebSearch()) payload.web_search = true;
      if (criteriaApi) {
        const ps = criteriaApi.price_sort || (criteriaApi.prefer_cheaper ? 'asc' : 'default');
        if (ps && ps !== 'default') payload.price_sort = ps;
        // Совместимость: asc также как prefer_cheaper.
        if (ps === 'asc') payload.prefer_cheaper = true;
        // delivery_preference не отправляем — вне пользовательского сценария.
      }
      const excludeIds = needExcludeIdsForQuery(query);
      if (excludeIds.length) {
        payload.need_match = { exclude_ids: excludeIds };
      }
      syncNeedState(query, excludeIds);

      const r = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (mySeq !== searchSeq) return;
      let data = {};
      try {
        data = await r.json();
      } catch (_) {
        if (mySeq !== searchSeq) return;
        const err = new Error('Сервер вернул некорректный ответ.');
        err.status = r.status || 500;
        throw err;
      }
      if (!r.ok) {
        const err = new Error(data.error || 'Поиск не удался.');
        err.status = r.status;
        throw err;
      }
      await waitAtLeast(started);
      if (mySeq !== searchSeq) return;
      renderResults(data);
      // После отрисовки карточек — к блоку предложений (первый scroll шёл к скелетону).
      if (countCatalogCards(data) > 0) scrollToResults();
      if (Criteria && userCriteriaHost && data.parsed) {
        if (criteriaApi && criteriaApi.destroy) criteriaApi.destroy();
        // Синхронизация с итогом сервера + «липкий» сброс, чтобы текст не вернул очищенные поля.
        const nextState = Criteria.stateFromParsed(data.parsed);
        const fromApi = criteriaApi && criteriaApi.price_sort;
        const fromResp = data.price_sort;
        if (fromApi && fromApi !== 'default') nextState.price_sort = fromApi;
        else if (fromResp) nextState.price_sort = fromResp;
        else if ((criteriaApi && criteriaApi.prefer_cheaper) || data.prefer_cheaper) {
          nextState.price_sort = 'asc';
        } else {
          nextState.price_sort = 'default';
        }
        nextState.prefer_cheaper = nextState.price_sort === 'asc';
        nextState.delivery_preference = 'any';
        if (sentPhoto || data.photo_used) {
          photoAnalysisDone = true;
        }
        nextState.cleared = {};
        const cleared = clearAttributes || [];
        if (cleared.some((k) => k === 'budget' || k === 'price')) {
          nextState.cleared.price = true;
          nextState.cleared.price_min = true;
          nextState.cleared.price_max = true;
        } else {
          if (cleared.includes('budget_min')) nextState.cleared.price_min = true;
          if (cleared.includes('budget_max')) nextState.cleared.price_max = true;
        }
        if (cleared.includes('category') || cleared.includes('categories')) nextState.cleared.category = true;
        if (cleared.includes('color') || cleared.includes('colors')) nextState.cleared.color = true;
        if (cleared.includes('size') || cleared.includes('sizes')) nextState.cleared.size = true;
        if (cleared.includes('brand') || cleared.includes('brands')) nextState.cleared.brand = true;
        if (cleared.includes('rest') || cleared.includes('features')) {
          nextState.cleared.rest = true;
          nextState.cleared.features = true;
        }
        criteriaApi = Criteria.mount(userCriteriaHost, nextState, criteriaMountOpts());
        if (sentPhoto || data.photo_used) {
          criteriaAfterPhoto = snapshotCriteriaState();
        }
      }
      renderTechDebug(data, {
        query,
        attributes,
        attributes_priority: attributesPriority,
        clear_attributes: clearAttributes,
        ms: Date.now() - started,
        seq: mySeq,
      });
      rememberSearch(query, data, sentPhoto);
      try {
        if (query) {
          const u = new URL(window.location.href);
          u.searchParams.set('q', query);
          history.replaceState(null, '', u.pathname + u.search);
        }
      } catch (_) { /* ignore */ }
      const warnList = []
        .concat((data.parsed && data.parsed.warnings) || [])
        .concat(data.warnings || [])
        .filter(Boolean);
      const warn = warnList[0];
      const linkCount = Array.isArray(data.sources) ? data.sources.length : 0;
      const webCount = Array.isArray(data.web_results) ? data.web_results.length : 0;
      const catalogReason =
        (data.offers && data.offers.need_match && data.offers.need_match.reason) ||
        (data.offers && data.offers.catalog && data.offers.catalog.reason) ||
        null;
      const pickCount =
        data.offers && data.offers.need_match && Array.isArray(data.offers.need_match.items)
          ? data.offers.need_match.items.length
          : data.offers && Array.isArray(data.offers.items)
            ? data.offers.items.filter((o) => o && o.is_demo === false).length
            : 0;
      let doneMsg =
        pickCount > 0
          ? 'Найдено предложений: ' + pickCount + '.'
          : catalogReason === 'stale_source_only'
            ? 'Карточки каталога временно скрыты.'
            : catalogReason === 'budget_currency_unconfirmed'
              ? 'Бюджет не подтверждён: валюта источником не передана.'
              : 'Подходящих карточек в каталоге нет.';
      if (linkCount > 0 && pickCount > 0) {
        doneMsg += ' Дополнительные поисковые ссылки — в блоке ниже.';
      } else if (linkCount > 0 && !pickCount) {
        doneMsg += ' Доступны поисковые ссылки на сайты магазинов.';
      } else if (!pickCount) {
        doneMsg += ' Подходящих переходов нет.';
      }
      if (webCount > 0) doneMsg += ' Доп. веб-ссылок: ' + webCount + '.';
      else if (data.web_search && data.web_search.user_requested && data.web_search.used) {
        doneMsg += ' Дополнительных веб-ссылок нет.';
      }
      if (data.photo_used) {
        doneMsg = 'Фото разобрано. ' + doneMsg;
        setPhotoStatus('ready');
      } else if (sentPhoto) {
        // Сбой vision при текстовом fallback: не показывать фото как успешное.
        setPhotoStatus('fail');
      }
      setStatus(warn || doneMsg, warn ? 'error' : 'ok');
    } catch (err) {
      if (mySeq !== searchSeq) return;
      const aborted = err && (err.name === 'AbortError' || controller.signal.aborted);
      if (aborted && controller.signal.reason === 'superseded') return;
      const status = Number(err && err.status) || 0;
      const offline = err && err.message === 'Failed to fetch';
      const timeout = aborted && controller.signal.reason === 'timeout';
      let title = 'Поиск не удался';
      let text = (err && err.message) || 'Поиск не удался.';
      if (timeout) {
        title = analyzingPhoto ? 'Фото не разобрано' : 'Сервер не ответил';
        text = analyzingPhoto
          ? 'Сервер не ответил вовремя. Опишите вещь словами или попробуйте меньшее фото.'
          : 'Сервер не ответил вовремя.';
        if (analyzingPhoto) setPhotoStatus('fail');
      } else if (aborted) {
        if (controller.signal.reason === 'reset') {
          setStatus('Запрос отменён.', 'ok');
        }
        return;
      } else if (offline) {
        title = 'Сервер недоступен';
        text = 'Сервер недоступен. Проверьте, что сайт запущен, и попробуйте снова.';
      } else if (status === 503) {
        if (analyzingPhoto) {
          title = 'AI по фото сейчас недоступен';
          text = /перегруз|слишком много/i.test(text)
            ? text
            : 'AI по фото сейчас недоступен. Опишите вещь текстом, чтобы получить ссылки.';
          setPhotoStatus('fail');
        } else {
          title = 'Сервис временно недоступен';
        }
      } else if (status === 502) {
        title = analyzingPhoto ? 'Фото не разобрано' : 'Ошибка сервиса';
        if (analyzingPhoto) {
          // Сервер уже отдаёт понятную причину в error; действие — коротко.
          if (!/опишите/i.test(text)) {
            text = text + ' Текстовый поиск без фото доступен.';
          }
          setPhotoStatus('fail');
        }
      } else if (status === 422) {
        title = 'Запрос не распознан';
      } else if (status === 400) {
        title = 'Запрос не подошёл';
      } else if (status === 413) {
        title = 'Слишком большой запрос';
      } else if (status === 429) {
        title = 'Слишком много запросов';
      } else if (status === 500) {
        title = 'Поиск не удался';
        text = 'Внутренняя ошибка. Попробуйте ещё раз.';
      }
      const errBox = el('div', 'understood glass result-error');
      errBox.appendChild(el('h2', null, title));
      errBox.appendChild(el('p', 'understood-phrase', text));
      if (offline || timeout || status === 500 || status === 503) {
        const retry = el('button', 'btn btn-primary', 'Попробовать снова');
        retry.type = 'button';
        retry.addEventListener('click', () => runSearch(null, lastArgs || undefined));
        errBox.appendChild(retry);
      } else {
        const edit = el('button', 'btn btn-primary', 'Изменить запрос');
        edit.type = 'button';
        edit.addEventListener('click', focusQuery);
        errBox.appendChild(edit);
      }
      resultsBody.replaceChildren(errBox);
      setNewQueryVisible(true);
      setStatus(text, 'error');
    } finally {
      clearTimeout(timeoutId);
      if (activeAbort === controller) activeAbort = null;
      if (mySeq === searchSeq) setBusy(false);
    }
  }

  async function loadHealth() {
    const lead = document.getElementById('hero-lead');
    try {
      const d = await (await fetch('/api/health', { cache: 'no-store' })).json();
      aiEnabled = !!d.ai_enabled;
      const paid = d.paid_calls || null;
      const paidBlocked = !!(paid && paid.enabled && Number(paid.remaining) === 0);
      photoVisionAvailable = !!(
        aiEnabled &&
        d.recognition_configured &&
        !paidBlocked
      );
      ebayConfigured = !!(d.ebay && d.ebay.configured);
      webSearchServerEnabled = !!(d.web_search && d.web_search.enabled);
      syncWebSearchOptUi();
      if (d && d.ok) {
        applyPhotoAvailabilityUi(lead);
      } else {
        photoVisionAvailable = false;
        applyPhotoAvailabilityUi(lead);
        setReady('is-down', 'Сервис ответил с ошибкой');
      }
    } catch (_) {
      aiEnabled = false;
      photoVisionAvailable = false;
      webSearchServerEnabled = false;
      syncWebSearchOptUi();
      applyPhotoAvailabilityUi(lead);
      setReady('is-down', 'Сервис недоступен');
    }
  }

  if (photoClear) {
    photoClear.addEventListener('click', () => {
      clearPhoto();
      setStatus('Фото убрано.', 'ok');
    });
  }
  if (saveQueryBtn) {
    saveQueryBtn.addEventListener('click', () => {
      saveCurrentQuery();
    });
  }
  if (photoBtn) {
    photoBtn.addEventListener('click', () => {
      if (busy) return;
      if (!photoVisionAvailable) {
        setStatus('Разбор фото сейчас недоступен. Опишите вещь текстом.', 'error');
        return;
      }
      fileInput.click();
    });
  }
  if (fileInput) {
    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      if (file) takePhoto(file);
    });
  }
  if (dropzone) {
    dropzone.addEventListener('click', () => {
      if (busy || !photoVisionAvailable) return;
      fileInput.click();
    });
    ['dragenter', 'dragover'].forEach((name) => {
      dropzone.addEventListener(name, (e) => {
        e.preventDefault();
        if (photoVisionAvailable) dropzone.classList.add('is-drag');
      });
    });
    ['dragleave', 'drop'].forEach((name) => {
      dropzone.addEventListener(name, (e) => {
        e.preventDefault();
        dropzone.classList.remove('is-drag');
      });
    });
    dropzone.addEventListener('drop', (e) => {
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) takePhoto(file);
    });
  }

  document.querySelectorAll('.examples [data-query]').forEach((btn) => {
    btn.type = 'button';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (busy) return;
      // Только заполняет текст. Чипсы/критерии не трогаем и поиск не запускаем.
      const sample = String(btn.getAttribute('data-query') || '').trim().slice(0, 300);
      input.value = sample;
      input.focus();
      try {
        const len = input.value.length;
        input.setSelectionRange(len, len);
      } catch (_) { /* ignore */ }
      setStatus('Пример подставлен в строку. Нажмите «Искать», когда будете готовы.', 'ok');
    });
  });

  document.addEventListener('click', (e) => {
    if (e.target.closest('.ad-slot')) return;
    document.querySelectorAll('.ad-slot.is-ad').forEach((row) => row.classList.remove('is-ad'));
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (sheetEl && !sheetEl.hidden) {
      e.preventDefault();
      closeSheet();
      return;
    }
    document.querySelectorAll('.ad-slot.is-ad').forEach((row) => row.classList.remove('is-ad'));
  });

  if (sheetEl) {
    sheetEl.addEventListener('click', (e) => {
      if (e.target.closest('[data-sheet-close]')) closeSheet();
    });
    sheetEl.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || sheetEl.hidden) return;
      const focusables = sheetEl.querySelectorAll(
        'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      const list = Array.prototype.filter.call(focusables, (node) => !node.closest('[hidden]'));
      if (!list.length) return;
      const first = list[0];
      const last = list[list.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    });
  }
  if (btnSaved) {
    btnSaved.addEventListener('click', () => openSheet('saved', btnSaved));
  }
  if (btnHistory) {
    btnHistory.addEventListener('click', () => openSheet('history', btnHistory));
  }

  renderSmartHints(null, false, false);
  updateSavedCount();
  restoreCompare();
  renderAdPlacement();
  if (Criteria && userCriteriaHost) {
    criteriaApi = Criteria.mount(userCriteriaHost, Criteria.emptyState(), criteriaMountOpts());
  }

  submitBtn.addEventListener('click', runSearch);
  if (newQueryBtn) {
    newQueryBtn.addEventListener('click', (e) => {
      e.preventDefault();
      resetCurrentSearch();
    });
  }
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runSearch(e);
  });

  // Поле всегда стартует пустым. Не подставляем ?q=, историю или placeholder.
  // Восстановление — только явным кликом по истории/избранному.
  input.value = '';
  loadHealth();

  try {
    const openMode = new URLSearchParams(location.search).get('open');
    if (openMode === 'saved' && btnSaved) openSheet('saved', btnSaved);
    if (openMode === 'history' && btnHistory) openSheet('history', btnHistory);
    if (openMode === 'saved' || openMode === 'history') {
      const cleaned = new URL(location.href);
      cleaned.searchParams.delete('open');
      history.replaceState({}, '', cleaned.pathname + cleaned.search + cleaned.hash);
    }
  } catch (_) {}
})();

