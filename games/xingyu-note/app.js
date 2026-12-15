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
  const pager = document.getElementById('ime-pager');
  const prevPage = document.getElementById('ime-page-prev');
  const nextPage = document.getElementById('ime-page-next');
  const pageStatus = document.getElementById('ime-page-status');
  const exportTouch = document.getElementById('export-touch');
  const importTouch = document.getElementById('import-touch');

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
  // 手机软键盘会先把字母写进 textarea（通常是 composition 组合文本）。
  // 此时编码暂存在原文中；上屏、翻页或取消时再把它换成结果。
  let inlineDraft = false;
  let previousValue = textarea.value;

  const touchDevice = window.matchMedia('(pointer: coarse)').matches ||
    (navigator.maxTouchPoints || 0) > 0;
  document.documentElement.classList.toggle('is-touch', touchDevice);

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
    // 触屏翻页条吸在面板顶部，选中行需要避开它。
    const pagerHeight = pager && !pager.hidden && getComputedStyle(pager).display !== 'none'
      ? pager.offsetHeight + 8 : 0;
    // rowBox 已包含 panel.scrollTop 的影响，换算回滚动内容坐标。
    const rowTop = rowBox.top - panelBox.top + panel.scrollTop;
    const rowBottom = rowTop + rowBox.height;
    const viewTop = panel.scrollTop + pagerHeight;
    const viewBottom = panel.scrollTop + panel.clientHeight;
    if (rowTop < viewTop + 2) {
      panel.scrollTop = Math.max(0, rowTop - pagerHeight - 2);
    } else if (rowBottom > viewBottom - 2) {
      panel.scrollTop = Math.max(0, rowBottom + 2 - panel.clientHeight);
    }
  }

  function render() {
    if (!composer.active) {
      panel.hidden = true;
      if (pager) pager.hidden = true;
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
    if (pager) pager.hidden = composer.pageCount <= 1;
    if (pageStatus) pageStatus.textContent = (composer.page + 1) + ' / ' + composer.pageCount;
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

  function visibleBounds() {
    const viewport = window.visualViewport;
    if (viewport && viewport.width > 0 && viewport.height > 0) {
      return {
        left: viewport.offsetLeft,
        top: viewport.offsetTop,
        width: viewport.width,
        height: viewport.height,
        right: viewport.offsetLeft + viewport.width,
        bottom: viewport.offsetTop + viewport.height,
      };
    }
    const width = document.documentElement.clientWidth || window.innerWidth;
    const height = document.documentElement.clientHeight || window.innerHeight;
    return { left: 0, top: 0, width, height, right: width, bottom: height };
  }

  function positionPanel() {
    if (!composer.active || panel.hidden) return;
    const caret = measureCaret();
    const view = visibleBounds();
    // 软键盘弹出时 visualViewport 会缩小，但布局视口不一定变。
    // 先量出完整高度，再按光标上下真正可用的空间决定展开在哪边、是否滚动。
    panel.style.maxHeight = 'none';
    const naturalHeight = panel.offsetHeight;
    const width = panel.offsetWidth;

    const safeHeight = Math.max(1, view.height - EDGE * 2);
    const minLeft = view.left + EDGE;
    const maxLeft = Math.max(minLeft, view.right - EDGE - width);

    // 默认：浮层左上角在光标右侧 6.5px、下方 11.5px（与参考图坐标吻合）。
    let left = caret.left + GAP_X;
    if (left > maxLeft) {
      const fromLeftSide = caret.left - GAP_X - width;
      left = fromLeftSide >= minLeft ? fromLeftSide : maxLeft;
    }
    left = Math.max(minLeft, Math.min(left, maxLeft));

    const belowTop = caret.bottom + GAP_Y;
    const aboveTop = caret.top - GAP_Y;
    const roomBelow = view.bottom - EDGE - belowTop;
    const roomAbove = aboveTop - (view.top + EDGE);
    const minUseful = Math.min(naturalHeight, 170);
    let top = belowTop;
    let height = naturalHeight;
    let placement = 'below';

    if (naturalHeight <= roomBelow) {
      height = naturalHeight;
    } else if (naturalHeight <= roomAbove) {
      placement = 'above';
      height = naturalHeight;
    } else if (roomBelow >= roomAbove && roomBelow >= minUseful) {
      height = Math.min(naturalHeight, roomBelow);
    } else if (roomAbove > roomBelow && roomAbove >= minUseful) {
      placement = 'above';
      height = Math.min(naturalHeight, roomAbove);
    } else {
      // 上下都太窄（例如横屏且键盘展开）：至少留在可视区域内，内容可滚动。
      height = Math.min(naturalHeight, Math.max(1, safeHeight));
    }
    height = Math.max(1, Math.min(height, safeHeight));
    panel.style.maxHeight = Math.floor(height) + 'px';
    const renderedHeight = panel.offsetHeight;
    if (placement === 'above') top = aboveTop - renderedHeight;
    else if (top + renderedHeight > view.bottom - EDGE) top = view.top + EDGE;

    const maxTop = Math.max(view.top + EDGE, view.bottom - EDGE - renderedHeight);
    top = Math.max(view.top + EDGE, Math.min(top, maxTop));

    panel.style.left = left.toFixed(2) + 'px';
    panel.style.top = top.toFixed(2) + 'px';
    panel.dataset.placement = placement;
  }

  // ---------- 写入记事本 ----------

  function ensureCaretInView() {
    if (document.activeElement !== textarea) return;
    const caret = measureCaret();
    const box = textarea.getBoundingClientRect();
    const view = visibleBounds();
    const padding = 8;
    const visibleTop = Math.max(box.top, view.top) + padding;
    const visibleBottom = Math.min(box.bottom, view.bottom) - padding;
    if (caret.bottom > visibleBottom) {
      textarea.scrollTop += caret.bottom - visibleBottom;
    } else if (caret.top < visibleTop) {
      textarea.scrollTop -= visibleTop - caret.top;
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
  function finishWithText(text, draftRange) {
    const range = draftRange ||
      (inlineDraft && anchor ? { start: anchor.start, end: anchor.start + composer.code.length } : null);
    composer.reset();
    anchor = null;
    inlineDraft = false;
    render();
    // 手机软键盘的暂存编码在 textarea 里，选字时把整段编码换成一个字形。
    if (range) textarea.setSelectionRange(range.start, range.end);
    insertText(text);
    previousValue = textarea.value;
  }

  function rememberAnchor() {
    if (!anchor) {
      anchor = { start: textarea.selectionStart, end: textarea.selectionEnd };
    }
  }

  function cancelComposition() {
    const range = inlineDraft && anchor
      ? { start: anchor.start, end: anchor.start + composer.code.length }
      : null;
    composer.cancel();
    anchor = null;
    inlineDraft = false;
    render();
    if (range) {
      textarea.setRangeText('', range.start, range.end, 'end');
      previousValue = textarea.value;
      ensureCaretInView();
    }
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

  // ---------- 手机软键盘：将浏览器原生组合文本接回同一套候选状态 ----------

  function inlineDraftRange() {
    return inlineDraft && anchor
      ? { start: anchor.start, end: anchor.start + composer.code.length }
      : null;
  }

  // 只把原生输入看作一次“待上屏的编码”。外部粘贴、表情或系统输入法的成句
  // 输入不属于这里，直接保留为普通正文。
  function isSoftInputEvent(event) {
    return event.isComposing || event.inputType === 'insertCompositionText' ||
      (touchDevice && (event.inputType === 'insertText' || event.inputType === 'insertReplacementText'));
  }

  function findEdit(before, after) {
    let start = 0;
    const limit = Math.min(before.length, after.length);
    while (start < limit && before[start] === after[start]) start += 1;
    let suffix = 0;
    while (suffix < before.length - start && suffix < after.length - start &&
      before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) {
      suffix += 1;
    }
    return {
      start,
      end: after.length - suffix,
      removed: before.slice(start, before.length - suffix),
      inserted: after.slice(start, after.length - suffix),
    };
  }

  // 丢掉正在编辑的编码状态，但不改 textarea 的内容（外部改动/光标离开时用）。
  function abandonInlineDraft() {
    if (!inlineDraft) return;
    composer.reset();
    anchor = null;
    inlineDraft = false;
    render();
    previousValue = textarea.value;
  }

  function mobilePunctuation(ch) {
    if (ch === '，') return ',';
    if (ch === '。') return '.';
    if (ch === '－') return '-';
    if (ch === '＝') return '=';
    if (ch === '’') return "'";
    if (ch === '\u3000') return ' ';
    return ch;
  }

  // beforeinput 可取消的普通按键先走这里，体验与电脑键盘一致。
  function handleInlineBeforeInput(event) {
    const range = inlineDraftRange();
    if (!range || !composer.active) return false;
    const type = event.inputType || '';
    if (type === 'insertLineBreak' || type === 'insertParagraph') {
      event.preventDefault();
      const item = composer.selected();
      if (item) finishWithText(item.text, range);
      return true;
    }
    if (type !== 'insertText' || typeof event.data !== 'string' || event.data.length !== 1) return false;
    const ch = mobilePunctuation(event.data);
    if (ch === ' ' || ch === "'") {
      event.preventDefault();
      const item = composer.selected();
      if (item) finishWithText(item.text, range);
      return true;
    }
    if (ch >= '0' && ch <= '9') {
      event.preventDefault();
      const item = composer.choosePosition(ch === '0' ? 9 : Number(ch) - 1);
      if (item) finishWithText(item.text, range);
      return true;
    }
    if (ch === '-' || ch === ',' || ch === '=' || ch === '.') {
      event.preventDefault();
      if (composer.changePage(ch === '-' || ch === ',' ? -1 : 1)) render();
      return true;
    }
    return false;
  }

  // 原生组合输入不能 preventDefault；等浏览器更新完 textarea 后同步编码。
  function handleInlineInput(event, before, after) {
    if (!(inlineDraft && composer.active && anchor)) return;
    const start = anchor.start;
    const oldCode = composer.code;
    const oldLength = oldCode.length;
    const newLength = oldLength + (after.length - before.length);
    const draftRange = { start, end: start + Math.max(0, newLength) };

    // 输入必须仍发生在这段编码处；否则直接退回普通文本。
    if (newLength < 0 || before.slice(0, start) !== after.slice(0, start) ||
      before.slice(start + oldLength) !== after.slice(start + newLength)) {
      abandonInlineDraft();
      return;
    }
    if (newLength === 0) {
      composer.reset();
      anchor = null;
      inlineDraft = false;
      render();
      return;
    }

    const raw = after.slice(start, start + newLength);
    const lower = raw.toLowerCase();
    const characters = Array.from(lower);
    if (characters.every((ch) => composer.isCodeCharacter(ch))) {
      composer.reset();
      for (const ch of characters) composer.append(ch);
      render();
      ensureCaretInView();
      return;
    }

    // 软键盘把空格、标点、数字附加到组合文本时，在这里转成选字/翻页命令。
    if (lower.startsWith(oldCode) && lower.length > oldLength) {
      const suffix = lower.slice(oldLength);
      if (Array.from(suffix).length === 1) {
        const ch = mobilePunctuation(suffix);
        if (ch === ' ' || ch === "'") {
          const item = composer.selected();
          if (item) finishWithText(item.text, draftRange);
          return;
        }
        if (ch >= '0' && ch <= '9') {
          const item = composer.choosePosition(ch === '0' ? 9 : Number(ch) - 1);
          if (item) finishWithText(item.text, draftRange);
          else {
            textarea.setRangeText('', start + oldLength, start + newLength, 'end');
            previousValue = textarea.value;
            render();
          }
          return;
        }
        if (ch === '-' || ch === ',' || ch === '=' || ch === '.') {
          textarea.setRangeText('', start + oldLength, start + newLength, 'end');
          previousValue = textarea.value;
          if (composer.changePage(ch === '-' || ch === ',' ? -1 : 1)) render();
          ensureCaretInView();
          return;
        }
      }
    }

    // 不是本方案编码（例如用户临时切到了中文输入法）：留下原生文本，收起候选。
    abandonInlineDraft();
  }

  textarea.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return;

    // 手机软键盘的普通按键统一是 keyCode 229，真正内容交给 composition/input。
    // 外接键盘在原生组合期间仍可能带 isComposing=true，所以控制键放在其前面处理。
    if (event.keyCode === 229) return;

    // 文件快捷键已在文档捕获阶段处理；其他 Ctrl/Cmd/Alt 操作留给浏览器。
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    const key = event.key;

    // Tab 切换输入方案；Shift+Tab 不拦截，保留原生反向焦点导航。
    if (key === 'Tab' && !event.shiftKey) {
      event.preventDefault();
      if (keymapToggle) keymapToggle.click();
      return;
    }

    // 已有软键盘暂存编码时，后续按键交给原生编辑和上面的 input 处理，
    // 避免同一键既改 composer 又改 textarea。Esc 仍可取消整段。
    if (inlineDraft) {
      if (key === 'Escape' || key === 'Esc') {
        event.preventDefault();
        cancelComposition();
      } else if (key === 'ArrowDown' || key === 'ArrowRight') {
        event.preventDefault();
        if (composer.move(1)) render();
      } else if (key === 'ArrowUp' || key === 'ArrowLeft') {
        event.preventDefault();
        if (composer.move(-1)) render();
      } else if (key === ' ' || key === 'Spacebar' || key === 'Enter' || key === "'") {
        event.preventDefault();
        const range = inlineDraftRange();
        const item = composer.selected();
        if (item) finishWithText(item.text, range);
      } else if (key.length === 1 && key >= '0' && key <= '9') {
        event.preventDefault();
        const range = inlineDraftRange();
        const item = composer.choosePosition(key === '0' ? 9 : Number(key) - 1);
        if (item) finishWithText(item.text, range);
      } else if (key === '-' || key === ',' || key === '=' || key === '.') {
        event.preventDefault();
        const delta = key === '-' || key === ',' ? -1 : 1;
        if (composer.changePage(delta)) render();
      }
      return;
    }

    // 其他情况下，系统输入法抢先接管（例如桌面切到中文模式）就不抢原生组合。
    if (event.isComposing) return;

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

  textarea.addEventListener('beforeinput', (event) => {
    handleInlineBeforeInput(event);
  });

  textarea.addEventListener('input', (event) => {
    const before = previousValue;
    const after = textarea.value;
    previousValue = after;

    // 软键盘已经开始在 textarea 里编辑编码：每次原生更新只同步状态，
    // 不取消候选，也不另插一份字母。
    if (inlineDraft && composer.active) {
      handleInlineInput(event, before, after);
      return;
    }
    if (composer.active) {
      cancelComposition();
      return;
    }
    if (!isSoftInputEvent(event)) return;

    const edit = findEdit(before, after);
    if (edit.inserted.length !== 1) return;
    const ch = edit.inserted;

    // 不编码时，软键盘的逗号也按 half_shape 上屏全角空格。
    if (ch === ',' || ch === '，') {
      textarea.setRangeText('\u3000', edit.start, edit.end, 'end');
      previousValue = textarea.value;
      ensureCaretInView();
      return;
    }

    const normalized = /^[A-Z]$/.test(ch) ? ch.toLowerCase() : ch;
    if (!composer.isCodeCharacter(normalized)) return;
    composer.reset();
    if (!composer.append(normalized)) return;
    anchor = { start: edit.start, end: edit.start };
    inlineDraft = true;
    render();
    ensureCaretInView();
  });

  textarea.addEventListener('compositionstart', () => {
    // 手机正在组合的编码本身就在 textarea 中生存；只有桌面鼠标键盘路径下
    // 外部突然接管组合输入时，才收起原来的仅内存编码。
    if (composer.active && !inlineDraft) cancelComposition();
  });

  textarea.addEventListener('blur', () => {
    if (inlineDraft) {
      // 原生编码已在记事本里，失焦只收起候选，不重复写入原始字母。
      composer.reset();
      anchor = null;
      inlineDraft = false;
      render();
      previousValue = textarea.value;
      return;
    }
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
    if (inlineDraft) {
      const end = anchor.start + composer.code.length;
      // 原生组合过程中，浏览器会把选区放在这段状态内或覆盖它，
      // 只有光标明确去了别处才放弃候选；原生文字仍保留在记事本中。
      if (textarea.selectionStart < anchor.start || textarea.selectionEnd > end) {
        abandonInlineDraft();
      }
      return;
    }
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
    const draftRange = inlineDraftRange();
    const item = composer.choosePosition(Number(row.dataset.position));
    if (item) finishWithText(item.text, draftRange);
  });

  list.addEventListener('pointermove', (event) => {
    if (!composer.active) return;
    if (event.pointerType === 'touch') return;
    const row = event.target.closest('.ime-row');
    if (!row || !list.contains(row)) return;
    const position = Number(row.dataset.position);
    if (Number.isInteger(position) && position !== composer.highlight) {
      composer.highlight = position;
      render();
    }
  });

  function reposition() {
    if (composer.active) positionPanel();
  }

  window.addEventListener('resize', reposition);
  window.addEventListener('scroll', reposition, { passive: true });
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', reposition);
    window.visualViewport.addEventListener('scroll', reposition);
  }

  // ---------- 触屏翻页与存档按钮 ----------

  function bindTapButton(button, action) {
    if (!button) return;
    button.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();
      action();
    });
    // 实体键盘 Enter/空格或辅助技术生成的 click 没有指针按下，在这里补上。
    button.addEventListener('click', (event) => {
      if (event.detail === 0) action();
    });
  }

  bindTapButton(prevPage, () => {
    if (composer.active && composer.changePage(-1)) {
      render();
      ensureCaretInView();
    }
  });
  bindTapButton(nextPage, () => {
    if (composer.active && composer.changePage(1)) {
      render();
      ensureCaretInView();
    }
  });

  if (exportTouch) {
    // 不抢输入焦点，避免点导出时软键盘收起、组合文本丢失。
    exportTouch.addEventListener('pointerdown', (event) => event.preventDefault());
    exportTouch.addEventListener('click', exportNote);
  }
  if (importTouch) {
    importTouch.addEventListener('pointerdown', (event) => event.preventDefault());
    importTouch.addEventListener('click', requestImport);
  }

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
