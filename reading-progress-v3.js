'use strict';
(() => {
  const keyPrefix = 'pakson:reading-progress:v1:';
  const firstAvailable = { english: 3, chinese: 2 };
  const totalBooks = { english: 16, chinese: 6 };
  const memory = new Set();
  let toastTimer = 0;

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

  function onPage(book, index) {
    if (book?.pages?.[index]?.page_type !== 'closing_logo') {
      hideUnlockNotice();
    }
  }

  function archiveEntry(subject, number) {
    return completed(subject, number);
  }

  function shelfBooks(books, subject, reread) {
    return books.map((book, index) => ({ ...book, sequence: index + 1 }))
      .filter(book => archiveEntry(subject, book.sequence) === reread);
  }

  function shelfMode() {
    return new URL(location.href).searchParams.get('reread') === '1';
  }

  function shelfToggle(header, visible, rerender) {
    let button = header.querySelector('.reread-toggle');
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'reread-toggle';
      button.addEventListener('click', () => {
        const url = new URL(location.href);
        if (shelfMode()) url.searchParams.delete('reread');
        else url.searchParams.set('reread', '1');
        url.searchParams.delete('page');
        history.pushState(null, '', url);
        rerender();
        window.scrollTo(0, 0);
      });
      header.append(button);
    }
    button.textContent = shelfMode() ? '學習書架' : '重讀';
    button.hidden = !visible && !shelfMode();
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
