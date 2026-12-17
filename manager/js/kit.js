/* elite-ui-design kit: 依存なし。window.Kit に操作部品を用意する */
(function () {
  const EASE = 'cubic-bezier(.22, 1, .36, 1)';
  const $ = (t) => (typeof t === 'string' ? document.querySelector(t) : t);
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const tween = (ms) => `transform ${calm() ? 1 : ms}ms ${EASE}`;

  // 指の動きを追う共通処理。向きは最初の8pxで決め、途中で変えない
  function drag(el, axis, { start, move, end }) {
    let id = null, x0, y0, t0, locked = false, last, v = 0, d = 0;
    el.addEventListener('pointerdown', (e) => {
      if (id !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
      id = e.pointerId; x0 = e.clientX; y0 = e.clientY; locked = false; d = v = 0;
      last = axis === 'x' ? x0 : y0; t0 = e.timeStamp;
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      const dx = e.clientX - x0, dy = e.clientY - y0;
      if (!locked) {
        if (Math.hypot(dx, dy) < 8) return;
        const horizontal = Math.abs(dx) > Math.abs(dy);
        if (horizontal !== (axis === 'x') || (start && start(axis === 'x' ? dx : dy, e) === false)) { id = null; return; }
        locked = true;
        try { el.setPointerCapture(id); } catch (_) {}
      }
      const now = axis === 'x' ? e.clientX : e.clientY, dt = e.timeStamp - t0;
      if (dt > 0) v = 0.6 * ((now - last) / dt) + 0.4 * v;
      last = now; t0 = e.timeStamp; d = axis === 'x' ? dx : dy;
      move(d);
    });
    const finish = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      if (!locked) return;
      locked = false;
      if (e.timeStamp - t0 > 80) v = 0;            // 止めてから離したときは速さを使わない
      if (e.type === 'pointerup') swallowClick(el); // スワイプ直後の誤タップを防ぐ
      end(e.type === 'pointercancel' ? 0 : d, e.type === 'pointercancel' ? 0 : v);
    };
    el.addEventListener('pointerup', finish);
    el.addEventListener('pointercancel', finish);
  }
  function swallowClick(el) {
    const stop = (e) => { e.stopPropagation(); e.preventDefault(); };
    el.addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => el.removeEventListener('click', stop, { capture: true }), 60);
  }

  // キーボードの高さを --kb に入れる。
  // 揺れの原因は「Safari が画面全体をずらす」動きと、それを直そうとするこちらの動きが重なること。
  // そこで、欄を指で押したときは、Safari に任せず、キーボードが出る前に欄をキーボードより上へ
  // 中身のスクロールだけで移してからフォーカスする。欄はもう見えているので Safari は画面をずらさない。
  const TEXTY = 'input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=button]):not([type=submit]):not([type=reset]):not([type=range]):not([type=color]):not([type=date]):not([type=time]):not([type=datetime-local]):not([type=month]):not([type=week]), textarea';
  const FIELD = TEXTY + ', select, input[type=date], input[type=time], input[type=datetime-local], input[type=month]';
  let kbApplied = 0;
  function viewport() {
    const vv = window.visualViewport, root = document.documentElement;
    if (!vv) return;
    // キーボードの高さは種類（数字・文字）ごとに前回の実測を覚えておき、出る前の予想に使う
    const kind = (el) => (/^(numeric|decimal|tel)$/.test(el?.inputMode || '') || /^(number|tel)$/.test(el?.type || '') ? 'n' : 't');
    const guess = (el) => {
      const v = Number(localStorage.getItem('k-kbh-' + kind(el)));
      return v > 120 && v < innerHeight * 0.7 ? v : Math.round(innerHeight * (kind(el) === 'n' ? 0.42 : 0.47));
    };
    const open = () => Math.round(Math.max(0, innerHeight - vv.height)) > 80;
    let timer = 0, check = 0, lastResize = 0;
    const set = (kb) => {
      if (kb === kbApplied) return;
      root.style.setProperty('--kb', kb + 'px');
      root.classList.toggle('k-kb', kb > 0);  // 画面の高さは変えず、下に余白を足すだけ（見えている中身は動かない）
      kbApplied = kb;
    };

    // 指で欄を押したとき（短いタップだけ。長押しや動かしたときは Safari の標準の動きのまま）
    let tap = null;
    document.addEventListener('touchstart', (e) => {
      const t = e.touches[0];
      tap = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, at: e.timeStamp, el: e.target.closest?.(TEXTY) } : null;
    }, { passive: true, capture: true });
    document.addEventListener('touchmove', (e) => {
      if (tap && Math.hypot(e.touches[0].clientX - tap.x, e.touches[0].clientY - tap.y) > 10) tap = null;
    }, { passive: true, capture: true });
    document.addEventListener('touchend', (e) => {
      const t = tap; tap = null;
      const el = t?.el;
      if (!el || e.timeStamp - t.at > 450 || document.activeElement === el || el.disabled || el.readOnly || vv.scale > 1.01) return;
      if (e.target.closest?.(TEXTY) !== el || !el.isConnected) return;
      e.preventDefault();                    // Safari 自身のフォーカス（と画面ずらし）を止める
      const kb = open() ? Math.max(kbApplied, Math.round(innerHeight - vv.height)) : Math.max(kbApplied, guess(el));
      set(kb);
      reveal(el, kb, true);                  // キーボードの上に収まるよう、中身だけ動かす（必要なときだけ）
      el.focus({ preventScroll: true });     // 指の操作の中で呼ぶのでキーボードは出る
    }, { capture: true });

    // ほかの方法でのフォーカス（キーボード上の矢印など）は、余白を足すだけで Safari に任せる
    document.addEventListener('focusin', (e) => {
      const el = e.target;
      if (!el?.matches?.(FIELD) || vv.scale > 1.01) return;
      if (!kbApplied) set(guess(el));
      const at = Date.now();
      clearTimeout(check); check = setTimeout(() => { if (lastResize < at) settle(); }, 900);
    });

    // キーボードの動きが落ち着いてから、実際の高さと比べる
    function settle() {
      const zoomed = vv.scale > 1.01;
      let kb = zoomed ? 0 : Math.round(Math.max(0, innerHeight - vv.height));
      if (kb <= 80) kb = 0;
      const el = document.activeElement;
      if (!kb) {
        set(0);
        // 閉じたときだけ、Safari がずらしたままの画面を戻す（開いている間に戻すと上下に揺れる）
        if (!zoomed && vv.offsetTop > 0) window.scrollTo(0, 0);
        return;
      }
      try { localStorage.setItem('k-kbh-' + kind(el), String(kb)); } catch { /* 保存できなくても動く */ }
      // 余白は増やすだけ（減らすと中身やシートが下へ動くため。閉じたときにまとめて戻す）
      if (kb > kbApplied) set(kb);
      // それでも欄が隠れているときだけ、隠れている分だけ動かす
      reveal(el, kbApplied);
    }
    const update = () => { lastResize = Date.now(); clearTimeout(timer); timer = setTimeout(settle, 150); };
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
  }

  // 入力中の欄が、キーボードや上の見出しに隠れているときだけ、中身のスクロールで見える位置へ動かす。
  // before=true はキーボードが出る前（kb の分が下に隠れる前提で計算する）
  function reveal(el = document.activeElement, kb, before = false) {
    if (!el || !el.matches?.('input, textarea, select')) return;
    let sc = el.parentElement;
    while (sc && !(sc.scrollHeight > sc.clientHeight && /(auto|scroll)/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    if (!sc) return;
    if (kb === undefined) kb = kbApplied;
    const vv = window.visualViewport;
    const box = sc.getBoundingClientRect();
    // 実際に見える範囲（Safari が画面全体をずらしている分も含める）
    const viewTop = vv ? vv.offsetTop : 0;
    const viewBottom = vv && !before && innerHeight - vv.height > 80 ? vv.offsetTop + vv.height : viewTop + innerHeight - kb;
    const visBottom = Math.min(box.bottom, viewBottom) - 16;
    const visTop = Math.max(box.top + 44, viewTop + 8);  // 上に固定された見出しの分
    const r = el.getBoundingClientRect();
    // 押す前（before）は指で触れた欄なので上側は見えている。キーボードに隠れる場合だけ動かす
    if ((before || r.top >= visTop) && r.bottom <= visBottom) return;
    if (visBottom - visTop < r.height) return;           // 収まる場所がないときは動かさない
    sc.scrollTop += r.bottom > visBottom ? r.bottom - visBottom : r.top - visTop;
  }

  function sheet(target, { scrim, app, onClose } = {}) {
    const el = $(target), sc = $(scrim), back = $(app);
    let opener = null, isOpen = false;
    el.inert = true;
    const open = ({ focus } = {}) => {
      if (isOpen) return;
      isOpen = true; opener = document.activeElement; hideUndo(); // 通知をシートに重ねない
      el.inert = false; if (back) back.inert = true;
      el.style.transition = el.style.transform = '';
      el.classList.add('is-open'); if (sc) { sc.style.opacity = ''; sc.classList.add('is-open'); }
      const f = focus && $(focus);
      // タップと同じ処理の中でフォーカスしないと、iPhoneでキーボードが出ない
      if (f) { el.style.visibility = 'visible'; f.focus({ preventScroll: true }); el.style.visibility = ''; }
      else { el.tabIndex = -1; el.focus({ preventScroll: true }); }
    };
    const close = () => {
      if (!isOpen) return;
      isOpen = false;
      if (el.contains(document.activeElement)) document.activeElement.blur();
      el.style.transition = el.style.transform = '';
      el.classList.remove('is-open'); if (sc) { sc.style.opacity = sc.style.transition = ''; sc.classList.remove('is-open'); }
      el.inert = true; if (back) back.inert = false;
      if (opener && opener.focus) opener.focus({ preventScroll: true });
      if (onClose) onClose();
    };
    if (sc) sc.addEventListener('click', close);
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && isOpen && !e.isComposing) close(); });
    el.querySelectorAll('[data-k-close]').forEach((b) => b.addEventListener('click', close));
    el.querySelectorAll('[data-k-drag]').forEach((h) => drag(h, 'y', {
      start() { el.style.transition = 'none'; if (sc) sc.style.transition = 'none'; },
      move(d) {
        const y = d > 0 ? d : d * 0.15;            // 上へは抵抗を付ける
        el.style.transform = `translateY(${y}px)`;
        if (sc) sc.style.opacity = String(1 - Math.max(0, y) / el.offsetHeight);
      },
      end(d, v) {
        if (sc) sc.style.transition = '';
        if (d > 0 && (d > el.offsetHeight * 0.35 || v > 0.5)) { void el.offsetHeight; close(); return; }
        el.style.transition = tween(260); el.style.transform = 'translateY(0)';
        if (sc) sc.style.opacity = '';
      },
    }));
    return { open, close, get isOpen() { return isOpen; } };
  }

  function pager(target, { index = 0, onChange } = {}) {
    const el = $(target), track = el.querySelector('.k-track');
    let i = index;
    const count = () => track.children.length;
    const place = (px, ms) => {
      track.style.transition = ms ? tween(ms) : 'none';
      track.style.transform = `translateX(calc(${-100 * i}% + ${px}px))`;
    };
    const mark = () => [...track.children].forEach((p, n) => { p.inert = n !== i; });
    const go = (n, { animate = true } = {}) => {
      const next = Math.max(0, Math.min(count() - 1, n)), changed = next !== i;
      i = next; place(0, animate ? 340 : 0); mark();
      if (changed && onChange) onChange(i);
    };
    drag(el, 'x', {
      start: (d, e) => e.clientX - d > 20,         // 左端はSafariの「戻る」に譲る
      move(d) {
        const edge = (i === 0 && d > 0) || (i === count() - 1 && d < 0);
        place(edge ? d * 0.25 : d, 0);
      },
      end(d, v) {
        const w = el.clientWidth;
        if (d < 0 && (d < -w * 0.35 || v < -0.5)) go(i + 1);
        else if (d > 0 && (d > w * 0.35 || v > 0.5)) go(i - 1);
        else go(i);
      },
    });
    place(0, 0); mark();
    return { go, get index() { return i; } };
  }

  // 右または左へ動かして確定。ratio は確定までの進み具合(0〜1)
  function swipeRow(target, { onRight, onLeft, onProgress } = {}) {
    const el = $(target), front = el.querySelector('[data-k-front]') || el;
    const need = () => Math.min(120, el.clientWidth * 0.35);
    const allowed = (d) => (d > 0 ? onRight : onLeft);
    const set = (x, ms) => { front.style.transition = ms ? tween(ms) : 'none'; front.style.transform = x ? `translateX(${x}px)` : ''; };
    drag(el, 'x', {
      start: (d, e) => !!allowed(d) && e.clientX - d > 20,
      move(d) {
        const x = allowed(d) ? d : d * 0.15;
        set(x, 0);
        if (onProgress) onProgress(x, Math.min(1, Math.abs(x) / need()));
      },
      end(d, v) {
        const act = allowed(d);
        const hit = act && (Math.abs(d) > need() || (Math.abs(v) > 0.5 && v * d > 0 && Math.abs(d) > 24));
        set(0, 220);
        if (onProgress) onProgress(0, 0);
        if (hit) act();
      },
    });
  }

  let bar, timer;
  function hideUndo() { clearTimeout(timer); if (bar) { bar.classList.remove('is-open'); bar.inert = true; } }
  function undo(message, restore, { label = '元に戻す', ms = 5000 } = {}) {
    if (!bar) { bar = document.createElement('div'); bar.className = 'k-undo'; bar.setAttribute('role', 'status'); document.body.append(bar); }
    bar.textContent = '';
    const text = document.createElement('span'), btn = document.createElement('button');
    text.textContent = message; btn.type = 'button'; btn.textContent = label;
    btn.onclick = () => { hideUndo(); restore(); };
    bar.append(text, btn); bar.inert = false;
    requestAnimationFrame(() => bar.classList.add('is-open'));
    clearTimeout(timer); timer = setTimeout(hideUndo, ms);
  }

  window.Kit = { viewport, reveal, sheet, pager, swipeRow, undo };
})();
