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

  // --- Background audio prefetcher (prevents 5-10s cold fetch stalls on page turn) ---
  const warmedAudio = new Set();
  const audioQueue = [];
  let activeFetches = 0;
  const MAX_CONCURRENT_PREFETCH = 2;

  function enqueueAudioUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return;
    let abs;
    try { abs = new URL(rawUrl, document.baseURI).href; } catch { return; }
    if (warmedAudio.has(abs)) return;
    warmedAudio.add(abs);
    audioQueue.push(abs);
    pumpAudioQueue();
  }

  function pumpAudioQueue() {
    if (document.hidden) return;
    while (activeFetches < MAX_CONCURRENT_PREFETCH && audioQueue.length) {
      const url = audioQueue.shift();
      activeFetches++;
      fetch(url, { credentials: 'same-origin' })
        .then(res => (res.ok ? res.arrayBuffer() : null))
        .catch(() => { warmedAudio.delete(url); })
        .finally(() => {
          activeFetches--;
          pumpAudioQueue();
        });
    }
  }

  function collectPageAudio(page) {
    const urls = [];
    if (!page || page.page_type === 'closing_logo') return urls;
    if (page.audio) urls.push(page.audio);
    if (Array.isArray(page.questions)) {
      for (const q of page.questions) {
        if (q?.audio) urls.push(q.audio);
        if (q?.prompt_audio) urls.push(q.prompt_audio);
        if (q?.correct_audio) urls.push(q.correct_audio);
      }
    }
    return urls;
  }

  let warmTimer = 0;
  function warmAudioNeighbours(book, index) {
    if (!book?.pages?.length || document.hidden) return;
    clearTimeout(warmTimer);
    const run = () => {
      if (document.hidden) return;
      const offsets = [1, 2, 3, -1];
      for (const off of offsets) {
        const i = index + off;
        if (i < 0 || i >= book.pages.length) continue;
        for (const url of collectPageAudio(book.pages[i])) {
          enqueueAudioUrl(url);
        }
      }
    };
    const node = window.paksonReader?.state?.audio?.node;
    if (!node || node.readyState >= 3 || !book.pages[index]?.audio) {
      run();
    } else {
      const trigger = () => { clearTimeout(warmTimer); run(); };
      node.addEventListener('canplay', trigger, { once: true });
      warmTimer = setTimeout(() => {
        node.removeEventListener('canplay', trigger);
        run();
      }, 1200);
    }
  }

  // Also warm unlocked shelf entry_audio gently after shelf loads
  window.addEventListener('pakson:shelf-ready', () => {
    const links = document.querySelectorAll('.book-link[data-entry-audio]:not([aria-disabled="true"])');
    let count = 0;
    for (const link of links) {
      if (count >= 4) break;
      enqueueAudioUrl(link.dataset.entryAudio);
      count++;
    }
  });

  // --- Audio loading & playback progress HUD (for all 22 books) ---
  let audioHudBound = false;
  let audioHudSync = null;

  function formatSec(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const whole = Math.floor(sec);
    const m = Math.floor(whole / 60);
    const s = whole % 60;
    return m + ':' + String(s).padStart(2, '0');
  }

  function ensureAudioHud() {
    if (audioHudBound) {
      audioHudSync?.();
      return;
    }
    const shell = document.getElementById('bookShell');
    const reader = window.paksonReader;
    const audio = reader?.state?.audio;
    const node = audio?.node;
    if (!shell || !audio || !node) return;
    audioHudBound = true;

    const hud = document.createElement('div');
    hud.className = 'pakson-audio-hud';
    hud.hidden = true;
    hud.innerHTML =
      '<div class="pakson-audio-track" aria-hidden="true"><div class="pakson-audio-fill"></div></div>' +
      '<button type="button" class="pakson-audio-pill" tabindex="-1" aria-live="polite">' +
        '<span class="pakson-audio-icon" aria-hidden="true"></span>' +
        '<span class="pakson-audio-label"></span>' +
      '</button>';
    shell.append(hud);

    const fill = hud.querySelector('.pakson-audio-fill');
    const pill = hud.querySelector('.pakson-audio-pill');
    const label = hud.querySelector('.pakson-audio-label');

    let rafId = 0;
    let hidePillTimer = 0;
    let pauseDebounceTimer = 0;
    let lastPageId = null;

    function currentContext() {
      const st = window.paksonReader?.state;
      const book = st?.book;
      const page = book?.pages?.[st?.index];
      const isZh = subjectOf(book) === 'chinese';
      const hasAudio = !!page && page.page_type !== 'closing_logo' &&
        (!!page.audio || page.page_type === 'word_practice');
      return { st, book, page, isZh, hasAudio };
    }

    function stopRaf() {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    }

    function setState(mode, text, pct, clickable = false) {
      hud.dataset.audioState = mode;
      pill.disabled = !clickable;
      pill.dataset.clickable = clickable ? 'true' : 'false';
      if (text !== undefined) label.textContent = text;
      if (pct !== null && pct !== undefined) {
        fill.style.width = Math.max(0, Math.min(100, pct)).toFixed(2) + '%';
      }
    }

    function tickPlaying() {
      rafId = 0;
      const { st, hasAudio } = currentContext();
      if (!st?.ready || st.turning || !hasAudio || node.paused || node.ended || document.hidden) return;
      const dur = Number.isFinite(node.duration) && node.duration > 0 ? node.duration : 0;
      const cur = Number.isFinite(node.currentTime) && node.currentTime >= 0 ? node.currentTime : 0;
      const pct = dur > 0 ? (cur / dur) * 100 : 0;
      const timeText = dur > 0 ? `${formatSec(cur)} / ${formatSec(dur)}` : formatSec(cur);
      setState('playing', timeText, pct, false);
      rafId = requestAnimationFrame(tickPlaying);
    }

    function renderHud() {
      clearTimeout(pauseDebounceTimer);
      const { st, page, isZh, hasAudio } = currentContext();
      if (!st?.ready || !hasAudio || shell.querySelector('.start-gate')) {
        stopRaf();
        clearTimeout(hidePillTimer);
        hud.hidden = true;
        return;
      }
      hud.hidden = false;
      hud.dataset.turning = st.turning ? 'true' : 'false';
      if (page.page_id !== lastPageId) {
        lastPageId = page.page_id;
        clearTimeout(hidePillTimer);
        hud.dataset.pillHidden = 'false';
        fill.style.width = '0%';
      }

      const audioState = st.audio.state;
      const hasSrc = !!node.getAttribute('src');
      const isPlayingNow = !node.paused && !node.ended && hasSrc && (audioState === 'playing' || node.currentTime > 0.02);
      const isBuffering = !isPlayingNow && (audioState === 'loading' ||
        (hasSrc && !node.paused && !node.ended && node.readyState < 2));

      if (audioState === 'error') {
        stopRaf();
        clearTimeout(hidePillTimer);
        hud.dataset.pillHidden = 'false';
        setState('error', isZh ? '聲音載入失敗・點擊重試' : 'Audio error · Tap to retry', 0, true);
        return;
      }

      if (isBuffering) {
        stopRaf();
        clearTimeout(hidePillTimer);
        hud.dataset.pillHidden = 'false';
        setState('loading', isZh ? '正在載入聲音…' : 'Loading audio…', null, false);
        return;
      }

      if (isPlayingNow) {
        clearTimeout(hidePillTimer);
        hud.dataset.pillHidden = 'false';
        const dur = Number.isFinite(node.duration) && node.duration > 0 ? node.duration : 0;
        const cur = Number.isFinite(node.currentTime) && node.currentTime >= 0 ? node.currentTime : 0;
        const pct = dur > 0 ? (cur / dur) * 100 : 0;
        const timeText = dur > 0 ? `${formatSec(cur)} / ${formatSec(dur)}` : (isZh ? '播放中…' : 'Playing…');
        setState('playing', timeText, pct, false);
        if (!rafId && !document.hidden) rafId = requestAnimationFrame(tickPlaying);
        return;
      }

      if (audioState === 'ended' || node.ended) {
        stopRaf();
        setState('ended', isZh ? '已播完' : 'Done', 100, false);
        clearTimeout(hidePillTimer);
        hidePillTimer = setTimeout(() => {
          if (hud.dataset.audioState === 'ended') hud.dataset.pillHidden = 'true';
        }, 1200);
        return;
      }

      if (audioState === 'paused' || (node.paused && hasSrc)) {
        stopRaf();
        pauseDebounceTimer = setTimeout(() => {
          const curCtx = currentContext();
          if (!curCtx.hasAudio || curCtx.st?.turning) return;
          if (!node.paused || node.ended || curCtx.st.audio.state === 'loading') return;
          hud.dataset.pillHidden = 'false';
          const dur = Number.isFinite(node.duration) && node.duration > 0 ? node.duration : 0;
          const cur = Number.isFinite(node.currentTime) && node.currentTime >= 0 ? node.currentTime : 0;
          const pct = dur > 0 ? (cur / dur) * 100 : 0;
          setState('paused', curCtx.isZh ? '點擊播放聲音' : 'Tap to play audio', pct, true);
        }, 180);
        return;
      }

      // Idle on a page with audio (e.g. before first tap on cover)
      stopRaf();
      hud.dataset.pillHidden = 'false';
      setState('idle', isZh ? '點擊播放聲音' : 'Tap to play audio', 0, true);
    }

    pill.addEventListener('click', event => {
      event.stopPropagation();
      const { st, page, hasAudio } = currentContext();
      if (!st?.ready || st.turning || !hasAudio) return;
      const mode = hud.dataset.audioState;
      if (!['paused', 'error', 'idle'].includes(mode)) return;
      if (page.page_type === 'word_practice') {
        const media = window.PaksonPractice?.mediaFor?.(page, false) || page;
        void st.audio.play(media, mode === 'error');
      } else {
        void st.audio.play(page, mode === 'error');
      }
      renderHud();
    });

    const events = [
      'loadstart', 'loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough',
      'waiting', 'stalled', 'play', 'playing', 'timeupdate', 'pause', 'ended', 'error', 'emptied'
    ];
    for (const ev of events) {
      node.addEventListener(ev, renderHud);
    }
    new MutationObserver(renderHud).observe(shell, {
      attributes: true,
      attributeFilter: ['class', 'data-reader-page', 'aria-busy']
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopRaf();
      else {
        pumpAudioQueue();
        renderHud();
      }
    });

    audioHudSync = renderHud;
    renderHud();
  }

  function onPage(book, index) {
    if (book?.pages?.[index]?.page_type !== 'closing_logo') {
      hideUnlockNotice();
    }
    warmAudioNeighbours(book, index);
    ensureAudioHud();
  }

  document.addEventListener('DOMContentLoaded', () => {
    const shell = document.getElementById('bookShell');
    if (!shell) return;
    const bootObserver = new MutationObserver(() => {
      const st = window.paksonReader?.state;
      if (st?.ready && st.book) {
        warmAudioNeighbours(st.book, st.index || 0);
        ensureAudioHud();
      }
    });
    bootObserver.observe(shell, { attributes: true, attributeFilter: ['class', 'data-reader-page', 'aria-busy'] });
    setTimeout(() => {
      const st = window.paksonReader?.state;
      if (st?.ready && st.book) {
        warmAudioNeighbours(st.book, st.index || 0);
        ensureAudioHud();
      }
    }, 300);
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
    keyPrefix
  };
})();
