'use strict';
(() => {
  const keyPrefix = 'pakson:reading-progress:v1:';
  const firstAvailable = { english: 3, chinese: 2 };
  const totalBooks = { english: 16, chinese: 6 };
  const memory = new Set();
  let toastTimer = 0;

  // --- Reading progress storage ---
  function key(subject, number, item) {
    return keyPrefix + subject + ':' + number + ':' + item;
  }

  function has(subject, number, item) {
    const id = key(subject, number, item);
    try {
      return localStorage.getItem(id) === '1' || memory.has(id);
    } catch {
      return memory.has(id);
    }
  }

  function save(subject, number, item) {
    const id = key(subject, number, item);
    memory.add(id);
    try { localStorage.setItem(id, '1'); } catch {}
  }

  function completed(subject, number) {
    return has(subject, number, 'complete');
  }

  function allowed(subject, number) {
    const start = firstAvailable[subject];
    if (!start || !Number.isInteger(number) || number < 1) return false;
    if (number <= start) return true;
    for (let earlier = start; earlier < number; earlier++) {
      if (!completed(subject, earlier)) return false;
    }
    return true;
  }

  function subjectOf(book) {
    return book?.language?.startsWith('zh') ? 'chinese' : 'english';
  }

  function readerAllowed(book) {
    if (!book) return false;
    return allowed(subjectOf(book), book.chapter_number);
  }

  function mark(book, page, kind) {
    if (!readerAllowed(book) || !page?.page_id) return;
    save(subjectOf(book), book.chapter_number, kind + ':' + page.page_id);
  }

  // --- Closing-logo unlock toast ---
  function hideUnlockNotice() {
    clearTimeout(toastTimer);
    const toast = document.querySelector('#bookShell .pakson-unlock-toast');
    if (toast) toast.dataset.visible = 'false';
  }

  function showUnlockNotice(subject, number, newlyCompleted) {
    const shell = document.getElementById('bookShell');
    if (!shell) return;
    const isZh = subject === 'chinese';
    const total = totalBooks[subject] || number;
    const start = firstAvailable[subject] || 1;
    const hasNext = number >= start && number < total;
    const isLast = number >= total;
    let text;
    if (isZh) {
      if (hasNext) text = newlyCompleted ? '好叻呀！已解鎖下一本！' : '下一本已經解鎖咗喇！';
      else if (isLast) text = '好叻呀！已經讀完最後一本！';
      else text = '好叻呀！讀完呢本喇！';
    } else {
      if (hasNext) text = newlyCompleted ? 'Well done! Next book unlocked!' : 'Next book is unlocked!';
      else if (isLast) text = 'Amazing! You finished the last book!';
      else text = 'Well done! Book completed!';
    }
    let toast = shell.querySelector('.pakson-unlock-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'pakson-unlock-toast';
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      shell.append(toast);
    }
    toast.textContent = text;
    toast.dataset.visible = 'true';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toast) toast.dataset.visible = 'false';
    }, 3200);
  }

  function completeByLogo(book) {
    if (!book || !readerAllowed(book)) {
      return { completed: false, newlyCompleted: false, unlockedNext: false };
    }
    const subject = subjectOf(book);
    const number = book.chapter_number;
    const newlyCompleted = !completed(subject, number);
    if (newlyCompleted) {
      save(subject, number, 'complete');
      if (window.parent !== window) {
        try { window.parent.dispatchEvent(new Event('pakson:progress-changed')); } catch {}
      }
    }
    showUnlockNotice(subject, number, newlyCompleted);
    const total = totalBooks[subject] || number;
    const nextNumber = number + 1;
    return {
      completed: true,
      newlyCompleted,
      subject,
      number,
      unlockedNext: nextNumber <= total && allowed(subject, nextNumber)
    };
  }

  // --- Cover-page full-book audio preload gate (blocks turning until 100% loaded & ready icon shown) ---
  let gateState = 'idle'; // 'idle' | 'loading' | 'ready' | 'error' | 'dismissed'
  let gateStarted = false;
  let gateEl = null;
  let gateReadyBtn = null;
  let failedUrls = [];

  function collectBookAudioUrls(book) {
    const urls = new Set();
    function walk(obj) {
      if (!obj || typeof obj !== 'object') return;
      if (Array.isArray(obj)) {
        for (const x of obj) walk(x);
        return;
      }
      for (const [k, v] of Object.entries(obj)) {
        if (k === 'audio' && typeof v === 'string' && v.includes('/') && /\.(mp3|m4a|wav)(\?.*)?$/i.test(v)) {
          try { urls.add(new URL(v, document.baseURI).href); } catch {}
        } else if (v && typeof v === 'object') {
          walk(v);
        }
      }
    }
    walk(book);
    return [...urls];
  }

  function isBookVisible() {
    if (document.hidden) return false;
    const embedded = window.parent !== window && new URL(location.href).searchParams.get('embedded') === '21';
    if (!embedded) return true;
    try {
      const frame = window.frameElement;
      return !frame || frame.classList.contains('is-open');
    } catch {
      return true;
    }
  }

  async function fetchAudioWithRetry(url, maxRetries = 2) {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const res = await fetch(url, { credentials: 'same-origin' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        await res.arrayBuffer();
        return true;
      } catch {
        if (attempt < maxRetries) {
          await new Promise(r => setTimeout(r, 400 * (attempt + 1)));
        }
      }
    }
    return false;
  }

  function setShellLocked(locked) {
    const shell = document.getElementById('bookShell');
    if (!shell) return;
    shell.classList.toggle('pakson-gate-locking', locked);
  }

  function ensureGateDom(isZh) {
    const shell = document.getElementById('bookShell');
    if (!shell) return null;
    if (!gateEl) {
      gateEl = document.createElement('div');
      gateEl.className = 'pakson-cover-gate';
      gateEl.setAttribute('role', 'region');
      gateEl.setAttribute('aria-label', isZh ? '全書語音載入進度' : 'Book audio loading progress');
      gateEl.innerHTML =
        '<div class="pakson-gate-card">' +
          '<div class="pakson-gate-head">' +
            '<span class="pakson-gate-spinner" aria-hidden="true"></span>' +
            '<span class="pakson-gate-text"></span>' +
            '<span class="pakson-gate-pct">0%</span>' +
          '</div>' +
          '<div class="pakson-gate-track" aria-hidden="true"><div class="pakson-gate-fill"></div></div>' +
          '<button type="button" class="pakson-gate-retry" hidden></button>' +
        '</div>';
      const stop = e => {
        if (gateState === 'loading' || gateState === 'error') {
          if (!e.target.closest('.pakson-gate-retry')) {
            e.preventDefault();
            e.stopPropagation();
            if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
          }
        }
      };
      for (const ev of ['pointerdown', 'pointermove', 'pointerup', 'touchstart', 'touchmove', 'touchend', 'mousedown', 'click']) {
        gateEl.addEventListener(ev, stop, true);
      }
      gateEl.querySelector('.pakson-gate-retry').addEventListener('click', e => {
        e.stopPropagation();
        const book = window.paksonReader?.state?.book || window.BOOK_DATA;
        if (book) void runCoverPreload(book, failedUrls.length ? failedUrls : null);
      });
      shell.append(gateEl);
    }

    if (!gateReadyBtn) {
      gateReadyBtn = document.createElement('button');
      gateReadyBtn.type = 'button';
      gateReadyBtn.className = 'pakson-ready-icon';
      gateReadyBtn.hidden = true;
      gateReadyBtn.setAttribute('aria-label', isZh ? '語音已載入完成，開始閱讀' : 'Audio ready, start reading');
      gateReadyBtn.innerHTML =
        '<span class="pakson-ready-circle" aria-hidden="true">' +
          '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z"/></svg>' +
        '</span>' +
        '<span class="pakson-ready-label">' + (isZh ? '可以翻頁閱讀' : 'Ready · Start') + '</span>';
      gateReadyBtn.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        gateState = 'dismissed';
        gateReadyBtn.hidden = true;
        const reader = window.paksonReader;
        if (reader?.state?.ready && reader.state.index === 0 && reader.state.book?.pages?.length > 1) {
          reader.turnTo(1, { autoplay: true });
        }
      });
      shell.append(gateReadyBtn);
    }
    return gateEl;
  }

  function updateGateUI(isZh, done, total, errorCount = 0) {
    const el = ensureGateDom(isZh);
    if (!el) return;
    const textEl = el.querySelector('.pakson-gate-text');
    const pctEl = el.querySelector('.pakson-gate-pct');
    const fillEl = el.querySelector('.pakson-gate-fill');
    const retryBtn = el.querySelector('.pakson-gate-retry');
    const pct = total > 0 ? Math.round((done / total) * 100) : 100;

    if (errorCount > 0) {
      el.dataset.state = 'error';
      textEl.textContent = isZh
        ? `有 ${errorCount} 段語音未載入`
        : `${errorCount} audio clip(s) failed`;
      pctEl.textContent = `${done}/${total}`;
      fillEl.style.width = `${pct}%`;
      retryBtn.textContent = isZh ? '重試載入' : 'Retry';
      retryBtn.hidden = false;
      el.hidden = false;
      if (gateReadyBtn) gateReadyBtn.hidden = true;
      setShellLocked(true);
      return;
    }

    el.dataset.state = 'loading';
    retryBtn.hidden = true;
    textEl.textContent = isZh
      ? `正在載入全書語音（${done}/${total}）`
      : `Loading book audio (${done}/${total})`;
    pctEl.textContent = `${pct}%`;
    fillEl.style.width = `${pct}%`;
    el.hidden = false;
    if (gateReadyBtn) gateReadyBtn.hidden = true;
    setShellLocked(true);
  }

  function showReadyIcon(isZh) {
    ensureGateDom(isZh);
    gateState = 'ready';
    setShellLocked(false);
    if (gateEl) gateEl.hidden = true;
    const st = window.paksonReader?.state;
    const onCover = !st || st.index === 0;
    if (gateReadyBtn) gateReadyBtn.hidden = !onCover;
    // Also remove any built-in start-gate duplicate if present
    document.querySelector('#bookShell .start-gate')?.remove();
  }

  async function runCoverPreload(book, retrySubset = null) {
    const isZh = subjectOf(book) === 'chinese';
    const allUrls = collectBookAudioUrls(book);
    const total = allUrls.length;
    const targets = retrySubset && retrySubset.length ? [...retrySubset] : [...allUrls];
    let done = total - targets.length;
    failedUrls = [];

    // Stop any premature audio while cover preload is running
    try { window.paksonReader?.state?.audio?.navigation?.(); } catch {}

    if (total === 0) {
      showReadyIcon(isZh);
      return;
    }

    gateState = 'loading';
    updateGateUI(isZh, done, total, 0);

    const concurrency = 5;
    let cursor = 0;

    async function worker() {
      while (cursor < targets.length) {
        const idx = cursor++;
        const url = targets[idx];
        const ok = await fetchAudioWithRetry(url, 2);
        if (ok) {
          done++;
        } else {
          failedUrls.push(url);
        }
        updateGateUI(isZh, done, total, 0);
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, () => worker()));

    if (failedUrls.length > 0) {
      gateState = 'error';
      updateGateUI(isZh, done, total, failedUrls.length);
      return;
    }

    // Brief 120ms beat at 100% so user clearly sees completion before the start icon appears
    updateGateUI(isZh, total, total, 0);
    await new Promise(r => setTimeout(r, 120));
    showReadyIcon(isZh);
  }

  let turnGuarded = false;
  function guardReaderTurn() {
    if (turnGuarded) return;
    const reader = window.paksonReader;
    if (!reader || typeof reader.turnTo !== 'function') return;
    turnGuarded = true;
    const origTurnTo = reader.turnTo.bind(reader);
    reader.turnTo = (...args) => {
      if (gateState === 'loading' || gateState === 'error') return Promise.resolve(false);
      return origTurnTo(...args);
    };
  }

  function maybeStartCoverPreload() {
    guardReaderTurn();
    if (gateStarted) return;
    const shell = document.getElementById('bookShell');
    const book = window.paksonReader?.state?.book || window.BOOK_DATA;
    if (!shell || !book || !isBookVisible()) return;
    gateStarted = true;
    void runCoverPreload(book);
  }

  // Block keyboard page turns while loading on cover
  document.addEventListener('keydown', e => {
    if (gateState === 'loading' || gateState === 'error') {
      if (['ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', ' ', 'Enter'].includes(e.key)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }
  }, true);

  function onPage(book, index) {
    if (book?.pages?.[index]?.page_type !== 'closing_logo') {
      hideUnlockNotice();
    }
    if (index > 0 && gateReadyBtn) {
      gateState = 'dismissed';
      gateReadyBtn.hidden = true;
    } else if (index === 0 && gateState === 'ready' && gateReadyBtn) {
      gateReadyBtn.hidden = false;
    }
    maybeStartCoverPreload();
  }

  document.addEventListener('DOMContentLoaded', () => {
    const shell = document.getElementById('bookShell');
    if (!shell) return;
    // Immediately lock shell on cover before first frame if visible
    const book = window.BOOK_DATA;
    if (book && isBookVisible()) {
      maybeStartCoverPreload();
    }
    // Watch for embedded iframe becoming visible (english-books.html)
    const obs = new MutationObserver(() => maybeStartCoverPreload());
    obs.observe(shell, { attributes: true, attributeFilter: ['class', 'data-reader-page', 'aria-busy'] });
    try {
      if (window.frameElement) {
        new MutationObserver(() => maybeStartCoverPreload()).observe(window.frameElement, {
          attributes: true,
          attributeFilter: ['class', 'aria-hidden']
        });
      }
    } catch {}
    document.addEventListener('visibilitychange', () => maybeStartCoverPreload());
    window.addEventListener('focus', () => maybeStartCoverPreload());
  });

  // --- Shelf layout: NEVER move or hide completed books, NO 重讀 mode ---
  function shelfBooks(books, subject, reread) {
    if (reread) return [];
    return books.map((book, index) => ({ ...book, sequence: index + 1 }));
  }

  function shelfMode() {
    return false;
  }

  function shelfToggle(header) {
    header?.querySelector('.reread-toggle')?.remove();
  }

  function lockCard(card, image, title, book) {
    card.removeAttribute('href');
    card.setAttribute('role', 'link');
    card.setAttribute('aria-disabled', 'true');
    card.setAttribute('aria-label', book.title + '，尚未解鎖');
    const face = document.createElement('span');
    face.className = 'locked-cover';
    const icon = document.createElement('span');
    icon.className = 'book-lock';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = '<svg viewBox="0 0 24 24"><path d="M7 11V7a5 5 0 0 1 10 0v4"/><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M12 14v3"/></svg>';
    face.append(image, icon);
    card.replaceChildren(face, title);
  }

  window.PaksonProgress = {
    allowed,
    readerAllowed,
    completed,
    mark,
    onPage,
    completeByLogo,
    shelfBooks,
    shelfMode,
    shelfToggle,
    lockCard,
    keyPrefix,
    getGateState: () => gateState
  };
})();
