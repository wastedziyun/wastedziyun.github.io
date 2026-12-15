/*
 * 兴语记事本 · 交互层
 * 负责：键盘分派、候选浮层渲染、跟随光标、把选中的字形写入 textarea。
 * 输入规则和候选排序在 ime.js；字表在自动生成的 dictionary.js。
 */
(function () {
  'use strict';

  const textarea = document.getElementById('notepad');
  const panel = document.getElementById('ime');
  const list = document.getElementById('ime-list');
  const codeEl = document.getElementById('ime-code');
  const live = document.getElementById('ime-live');
  const mirror = document.getElementById('caret-mirror');
  const keymapToggle = document.getElementById('keymap-toggle');
  const archiveStatus = document.getElementById('archive-status');
  const importFile = document.getElementById('import-file');

  if (!window.XingyuIME || !window.XINGYU_DICTIONARY || !window.XingyuNoteFormat) {
    console.error('兴语记事本：未找到 dictionary.js、ime.js 或 note-format.js。');
    return;
  }

  const { createEngine, Composer } = window.XingyuIME;
  const noteFormat = window.XingyuNoteFormat;
  const engine = createEngine(window.XINGYU_DICTIONARY);
  const composer = new Composer(engine);

  // 本次编码开始时 textarea 的选区；上屏时替换的是这段选区，而不是在别处插入。
  let anchor = null;

  const GAP_X = 6.5;
  const GAP_Y = 11.5;
  const EDGE = 8;

  function unicodeLabel(glyph) {
    const codePoint = glyph.codePointAt(0);
    return 'U+' + codePoint.toString(16).toUpperCase().padStart(4, '0');
  }

  // ---------- 候选菜单 ----------

  function ensureHighlightVisible() {
    const row = list.children[composer.highlight];
    if (!row || panel.clientHeight >= panel.scrollHeight) return;
    const panelBox = panel.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    // rowBox 已包含 panel.scrollTop 的影响，换算回滚动内容坐标。
    const rowTop = rowBox.top - panelBox.top + panel.scrollTop;
    const rowBottom = rowTop + rowBox.height;
    const viewTop = panel.scrollTop;
    const viewBottom = viewTop + panel.clientHeight;
    if (rowTop < viewTop + 2) {
      panel.scrollTop = Math.max(0, rowTop - 2);
    } else if (rowBottom > viewBottom - 2) {
      panel.scrollTop = Math.max(0, rowBottom + 2 - panel.clientHeight);
    }
  }

  function render() {
    if (!composer.active) {
      panel.hidden = true;
      list.replaceChildren();
      codeEl.textContent = '';
      live.textContent = '';
      textarea.setAttribute('aria-expanded', 'false');
      textarea.removeAttribute('aria-activedescendant');
      return;
    }

    codeEl.textContent = composer.code;

    const items = composer.pageItems();
    const fragment = document.createDocumentFragment();
    items.forEach((candidate, index) => {
      const row = document.createElement('li');
      row.className = 'ime-row' + (index === composer.highlight ? ' is-active' : '');
      row.id = 'ime-option-' + index;
      row.dataset.position = String(index);
      row.dataset.kind = candidate.kind;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', index === composer.highlight ? 'true' : 'false');

      // schema 的 alternative_select_labels：十个小标签随页位置轮换。
      const label = document.createElement('span');
      label.className = 'ime-label';
      label.setAttribute('aria-hidden', 'true');
      label.textContent = (engine.labels[index] || String(index + 1)) + '.';

      const glyph = document.createElement('span');
      glyph.className = 'ime-text' + (candidate.kind === 'echo' ? ' is-echo' : '');
      glyph.textContent = candidate.text;

      const comment = document.createElement('span');
      comment.className = 'ime-comment';
      comment.setAttribute('aria-hidden', 'true');
      // schema comment_format 把补全词条的注释变为波浪号；完全匹配与 echo 没有注释。
      if (candidate.kind === 'completion') comment.textContent = '~';

      if (candidate.kind === 'echo') {
        row.setAttribute('aria-label', `第 ${index + 1} 项，原码 ${candidate.text}`);
      } else {
        row.title = unicodeLabel(candidate.text);
        row.setAttribute('aria-label', `第 ${index + 1} 项，${unicodeLabel(candidate.text)}`);
      }

      row.append(label, glyph, comment);
      fragment.append(row);
    });

    list.replaceChildren(fragment);
    panel.hidden = false;
    panel.scrollTop = panel.clientHeight < panel.scrollHeight ? panel.scrollTop : 0;
    textarea.setAttribute('aria-expanded', 'true');
    textarea.setAttribute('aria-activedescendant', 'ime-option-' + composer.highlight);

    const selected = composer.selected();
    const chosenLabel = selected && selected.kind !== 'echo'
      ? unicodeLabel(selected.text)
      : selected ? '原码 ' + selected.text : '';
    live.textContent =
      `编码 ${composer.code.toUpperCase()}，第 ${composer.page + 1} 页，共 ${composer.pageCount} 页；` +
      `候选 ${composer.highlight + 1}，${chosenLabel}。`;

    ensureHighlightVisible();
    positionPanel();
  }

  // ---------- 光标位置与浮层定位 ----------

  const marker = document.createElement('span');
  marker.className = 'caret-marker';
  marker.textContent = '\u200b';

  const MIRROR_STYLE_PROPERTIES = [
    'direction', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontStretch',
    'fontVariantLigatures', 'fontVariantNumeric', 'fontKerning', 'fontOpticalSizing',
    'fontFeatureSettings', 'fontVariationSettings', 'fontSynthesis', 'lineHeight',
    'letterSpacing', 'wordSpacing', 'textAlign', 'textIndent', 'textTransform',
    'textRendering', 'tabSize', 'hyphens', 'whiteSpace', 'overflowWrap', 'wordBreak',
    'lineBreak', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
    'borderTopStyle', 'borderRightStyle', 'borderBottomStyle', 'borderLeftStyle',
    'boxSizing', 'textSizeAdjust',
  ];

  function measureCaret() {
    const computed = getComputedStyle(textarea);
    const box = textarea.getBoundingClientRect();
    const style = mirror.style;
    for (const property of MIRROR_STYLE_PROPERTIES) {
      if (computed[property] !== undefined && computed[property] !== '') {
        style[property] = computed[property];
      }
    }
    // clientWidth 不含滚动条，textarea 的文字在这些宽度内折行。
    style.width = textarea.clientWidth + 'px';
    style.left = (box.left - textarea.scrollLeft) + 'px';
    style.top = (box.top - textarea.scrollTop) + 'px';

    const value = textarea.value;
    const caretAt = textarea.selectionEnd == null ? value.length : textarea.selectionEnd;
    mirror.replaceChildren(
      document.createTextNode(value.slice(0, caretAt)),
      marker,
      document.createTextNode(value.slice(caretAt)),
    );

    const rect = marker.getBoundingClientRect();
    const lineHeight = parseFloat(computed.lineHeight) || rect.height || 70;
    return { left: rect.left, top: rect.top, bottom: rect.top + lineHeight, height: lineHeight };
  }

  function positionPanel() {
    if (!composer.active || panel.hidden) return;
    const caret = measureCaret();
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const viewWidth = window.innerWidth;
    const viewHeight = window.innerHeight;

    // 默认：浮层左上角在光标右侧 6.5px、下方 11.5px（与参考图坐标吻合）。
    let left = caret.left + GAP_X;
    if (left + width > viewWidth - EDGE) {
      const fromLeftSide = caret.left - GAP_X - width;
      left = fromLeftSide >= EDGE ? fromLeftSide : Math.max(EDGE, viewWidth - EDGE - width);
    }
    left = Math.max(EDGE, Math.min(left, Math.max(EDGE, viewWidth - EDGE - width)));

    let top = caret.bottom + GAP_Y;
    if (top + height > viewHeight - EDGE) {
      const above = caret.top - GAP_Y - height;
      if (above >= EDGE) {
        top = above;
      } else {
        // 上下都放不下时优先留在视口内，浮层本身可滚动。
        top = Math.max(EDGE, Math.min(caret.bottom + GAP_Y, viewHeight - EDGE - height));
      }
    }
    top = Math.max(EDGE, top);

    panel.style.left = left.toFixed(2) + 'px';
    panel.style.top = top.toFixed(2) + 'px';
    panel.dataset.placement = top < caret.top ? 'above' : 'below';
  }

  // ---------- 写入记事本 ----------

  function ensureCaretInView() {
    if (document.activeElement !== textarea) return;
    const caret = measureCaret();
    const box = textarea.getBoundingClientRect();
    const padding = 8;
    if (caret.bottom > box.bottom - padding) {
      textarea.scrollTop += caret.bottom - box.bottom + padding;
    } else if (caret.top < box.top + padding) {
      textarea.scrollTop -= box.top + padding - caret.top;
    }
  }

  function insertText(text) {
    const usedCommand = typeof document.execCommand === 'function' &&
      document.execCommand('insertText', false, text);

    if (!usedCommand) {
      // 极少数环境不允许 execCommand 时直接替换选区，并发出同样的 input 通知。
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      textarea.setRangeText(text, start, end, 'end');
      textarea.dispatchEvent(new InputEvent('input', {
        bubbles: true,
        inputType: 'insertText',
        data: text,
      }));
    }
    ensureCaretInView();
  }

  // 清理本次编码、收起菜单，再写入上屏文本。composer 必须先清空，
  // 这样 execCommand 触发的 input 事件不会被误认成“外部改动”而打断。
  function finishWithText(text) {
    composer.reset();
    anchor = null;
    render();
    insertText(text);
  }

  function rememberAnchor() {
    if (!anchor) {
      anchor = { start: textarea.selectionStart, end: textarea.selectionEnd };
    }
  }

  function cancelComposition() {
    composer.cancel();
    anchor = null;
    render();
  }

  // ---------- 存档：导出 / 导入 ----------

  let statusTimer = 0;

  function showArchiveStatus(message, isError) {
    if (!archiveStatus) return;
    window.clearTimeout(statusTimer);
    archiveStatus.textContent = message;
    archiveStatus.classList.toggle('is-error', Boolean(isError));
    if (!message) return;
    statusTimer = window.setTimeout(() => {
      archiveStatus.textContent = '';
      archiveStatus.classList.remove('is-error');
    }, isError ? 8000 : 5000);
  }

  function exportNote() {
    try {
      const json = noteFormat.serializeNote(textarea.value, {
        selection: { start: textarea.selectionStart, end: textarea.selectionEnd },
      });
      const fileName = noteFormat.suggestedFileName();
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      link.style.display = 'none';
      document.body.append(link);
      link.click();
      link.remove();
      // 部分浏览器异步读取 Blob，延迟释放更稳妥。
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      showArchiveStatus('已导出到下载文件夹', false);
    } catch (error) {
      const message = error && error.name === 'NoteFormatError' ? error.message : '导出失败，请重试。';
      showArchiveStatus(`导出失败：${message}`, true);
    }
  }

  // 导入成功时整篇替换，保留原内容的撤销入口（浏览器允许 execCommand 时）。
  function replaceNoteFromArchive(text, selection) {
    textarea.focus();
    textarea.setSelectionRange(0, textarea.value.length);
    const usedCommand = typeof document.execCommand === 'function' &&
      document.execCommand('insertText', false, text);
    if (!usedCommand || textarea.value !== text) {
      textarea.value = text;
      textarea.dispatchEvent(new InputEvent('input', {
        bubbles: true,
        inputType: 'insertText',
        data: text,
      }));
    }
    textarea.setSelectionRange(selection.start, selection.end);
    ensureCaretInView();
  }

  function requestImport() {
    if (!importFile) return;
    cancelComposition();
    showArchiveStatus('', false);
    importFile.value = '';
    importFile.click();
  }

  if (importFile) {
    importFile.addEventListener('cancel', () => {
      textarea.focus();
    });

    importFile.addEventListener('change', async () => {
      const file = importFile.files && importFile.files[0];
      if (!file) return;
      const sizeLimit = noteFormat.MAX_FILE_BYTES / (1024 * 1024);
      if (file.size > noteFormat.MAX_FILE_BYTES) {
        showArchiveStatus(`导入失败：文件超过${sizeLimit} MB上限。`, true);
        importFile.value = '';
        return;
      }
      try {
        const archive = noteFormat.parseNote(await file.text());
        replaceNoteFromArchive(archive.text, archive.selection);
        const count = Array.from(archive.text).length.toLocaleString('en-US');
        showArchiveStatus(`已导入：${count} 个字符`, false);
      } catch (error) {
        const message = error && error.name === 'NoteFormatError' ? error.message : '无法读取这个文件。';
        showArchiveStatus(`导入失败：${message}`, true);
      } finally {
        importFile.value = '';
      }
    });
  }

  // ---------- 键盘 ----------

  function isLetter(key) {
    return key.length === 1 && /^[A-Za-z]$/.test(key);
  }

  function isCodeKey(key) {
    return isLetter(key) || key === '[' || key === ']' || key === ';';
  }

  function chooseHighlighted() {
    const item = composer.chooseHighlighted();
    if (!item) return false;
    finishWithText(item.text);
    return true;
  }

  textarea.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return;

    // 如果系统输入法抢先接管（例如系统仍处于中文模式），不抢它的原生组合输入。
    if (event.isComposing || event.keyCode === 229) {
      if (composer.active) cancelComposition();
      return;
    }

    // 文件快捷键已在文档捕获阶段处理；其他 Ctrl/Cmd/Alt 操作留给浏览器。
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    const key = event.key;

    // Tab 切换输入方案；Shift+Tab 不拦截，保留原生反向焦点导航。
    if (key === 'Tab' && !event.shiftKey) {
      event.preventDefault();
      if (keymapToggle) keymapToggle.click();
      return;
    }

    if (!composer.active) {
      if (isCodeKey(key)) {
        event.preventDefault();
        rememberAnchor();
        if (composer.append(key)) render();
        return;
      }
      // Rime punctuator 的 half_shape：不编码时，逗号直接上屏全角空格。
      if (key === ',') {
        event.preventDefault();
        insertText('\u3000');
        return;
      }
      // 其余字符（换行、空格、句点、数字、标点）保持 textarea 原生行为。
      return;
    }

    // ---- 正在编码 ----
    if (key === 'Backspace') {
      event.preventDefault();
      composer.backspace();
      if (!composer.active) anchor = null;
      render();
      return;
    }

    if (key === 'Escape' || key === 'Esc') {
      event.preventDefault();
      cancelComposition();
      return;
    }

    if (key === ' ' || key === 'Spacebar') {
      event.preventDefault();
      chooseHighlighted();
      return;
    }

    if (key === 'Enter') {
      event.preventDefault();
      chooseHighlighted();
      return;
    }

    if (key === "'") {
      // 简化版 Rime 分段：引号上屏本段当前高亮项；若退到 echo 则为原码。
      event.preventDefault();
      chooseHighlighted();
      return;
    }

    if (key.length === 1 && key >= '0' && key <= '9') {
      event.preventDefault();
      const position = key === '0' ? 9 : Number(key) - 1;
      const item = composer.choosePosition(position);
      if (item) finishWithText(item.text);
      return;
    }

    if (key === '-' || key === ',' || key === '=' || key === '.') {
      event.preventDefault();
      const delta = key === '-' || key === ',' ? -1 : 1;
      if (composer.changePage(delta)) render();
      return;
    }

    if (key === 'ArrowDown' || key === 'ArrowRight') {
      event.preventDefault();
      if (composer.move(1)) render();
      return;
    }

    if (key === 'ArrowUp' || key === 'ArrowLeft') {
      event.preventDefault();
      if (composer.move(-1)) render();
      return;
    }

    if (isCodeKey(key)) {
      event.preventDefault();
      if (composer.append(key)) render();
      return;
    }

    // 其他键在编码期间按浏览器原生方式处理；input/selectionchange 会取消本次编码。
  });

  // 在捕获阶段处理文件快捷键，焦点即使暂时在页脚按钮上也有效。
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    const key = (event.key || '').toLowerCase();
    const wantExport = key === 'e' || event.code === 'KeyE';
    const wantImport = key === 'i' || event.code === 'KeyI';
    if (!wantExport && !wantImport) return;
    event.preventDefault();
    if (event.repeat) return;
    if (wantExport) exportNote();
    else requestImport();
  }, true);

  textarea.addEventListener('input', () => {
    if (composer.active) cancelComposition();
  });

  textarea.addEventListener('compositionstart', () => {
    if (composer.active) cancelComposition();
  });

  textarea.addEventListener('blur', () => {
    if (!composer.active) return;
    // 标准输入法失焦时提交未完成的原始编码；这里不用 execCommand（焦点已经离开）。
    const raw = composer.code;
    composer.reset();
    anchor = null;
    render();
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    textarea.setRangeText(raw, start, end, 'end');
    textarea.dispatchEvent(new InputEvent('input', {
      bubbles: true,
      inputType: 'insertText',
      data: raw,
    }));
  });

  textarea.addEventListener('scroll', () => {
    if (composer.active) positionPanel();
  }, { passive: true });

  document.addEventListener('selectionchange', () => {
    if (!composer.active || !anchor) return;
    if (document.activeElement !== textarea) return;
    if (textarea.selectionStart !== anchor.start || textarea.selectionEnd !== anchor.end) {
      cancelComposition();
    }
  });

  // ---------- 鼠标 / 触屏选择候选 ----------

  list.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault(); // 保持 textarea 的焦点与光标
    if (!composer.active) return;
    const row = event.target.closest('.ime-row');
    if (!row || !list.contains(row)) return;
    const item = composer.choosePosition(Number(row.dataset.position));
    if (item) finishWithText(item.text);
  });

  list.addEventListener('pointermove', (event) => {
    if (!composer.active) return;
    const row = event.target.closest('.ime-row');
    if (!row || !list.contains(row)) return;
    const position = Number(row.dataset.position);
    if (Number.isInteger(position) && position !== composer.highlight) {
      composer.highlight = position;
      render();
    }
  });

  window.addEventListener('resize', () => {
    if (composer.active) positionPanel();
  });

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => {
      if (composer.active) positionPanel();
    }).observe(textarea);
  }

  // 首次显示前预载字形字体及 UI 字体；加载完成后重新测量、重绘。
  if (document.fonts && typeof document.fonts.load === 'function') {
    const reload = () => {
      if (composer.active) render();
    };
    Promise.all([
      document.fonts.load('400 48px "Message From Aliens"'),
      document.fonts.load('400 38px "Message From Aliens"'),
      document.fonts.load('300 32px "Open Sans Web"'),
      document.fonts.load('700 38px "Open Sans Web"'),
    ]).then(reload).catch(() => {});
    document.fonts.ready.then(reload).catch(() => {});
    document.fonts.addEventListener('loadingdone', reload);
  }

  // 供调试和自动化测试观察只读状态，不参与输入逻辑。
  window.XingyuNotepad = { engine, composer };
})();
