/*
 * 兴语记事本 · 键位对照
 * 只负责按 derive 分组绘制输入方案，以及底部按钮的展开 / 收起。
 * 文本输入期间按 Tab 也走同一个 click 入口（由 app.js 分派），按钮仍保留原生操作。
 * 部件取自 dictionary.components，不在页面里重复维护一份字位表。
 */
(function () {
  'use strict';

  const toggle = document.getElementById('keymap-toggle');
  const panel = document.getElementById('keymap');
  const grid = document.getElementById('keymap-grid');

  if (!toggle || !panel || !grid) return;

  const components = window.XINGYU_DICTIONARY && window.XINGYU_DICTIONARY.components;
  if (!components) {
    console.error('兴语记事本：字典中未找到键位部件分组。');
    return;
  }

  const unicodeLabel = (glyph) =>
    'U+' + glyph.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');

  // 方案编码键按物理键盘前三排排列；null 是留空位，让 Z 与上排 A 错开一列。
  const rows = [
    ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', '[', ']'],
    ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';', "'"],
    [null, 'z', 'x', 'c', 'v', 'b', 'n', null, '-', '='],
  ];

  // 分隔符来自方案的 delimiter；翻页键是记事本的自定义操作，均不在 derive 里。
  const functionKeys = new Map([
    ["'", { lines: ['分隔符'], description: '分隔符，提交当前高亮项' }],
    ['-', { lines: ['上一页'], description: '上一页' }],
    ['=', { lines: ['下一页'], description: '下一页' }],
  ]);

  function makeCell(key) {
    const cell = document.createElement('div');
    cell.className = 'keycap';
    cell.setAttribute('role', 'group');

    const labelText = key.toUpperCase();
    const label = document.createElement('span');
    label.className = 'keycap-label';
    label.textContent = labelText;
    cell.append(label);

    const action = functionKeys.get(key);
    if (action) {
      cell.classList.add('is-function');
      cell.setAttribute('aria-label', `按键 ${labelText}，功能：${action.description}`);

      const glyphArea = document.createElement('span');
      glyphArea.className = 'keycap-function';
      glyphArea.setAttribute('aria-hidden', 'true');
      for (const text of action.lines) {
        const line = document.createElement('span');
        line.textContent = text;
        glyphArea.append(line);
      }
      cell.append(glyphArea);
      return cell;
    }

    const glyphs = components[key] || [];
    cell.setAttribute('aria-label', `按键 ${labelText}，对应 ${glyphs.length} 个部件`);
    cell.title = glyphs.length ? glyphs.map(unicodeLabel).join(' ') : '此键没有派生部件';

    const glyphArea = document.createElement('span');
    glyphArea.className = 'keycap-glyphs';
    glyphArea.setAttribute('aria-hidden', 'true');
    for (const glyph of glyphs) {
      const item = document.createElement('span');
      item.className = 'keycap-glyph';
      item.textContent = glyph;
      glyphArea.append(item);
    }
    cell.append(glyphArea);
    return cell;
  }

  const fragment = document.createDocumentFragment();
  for (const keys of rows) {
    const row = document.createElement('div');
    row.className = 'keymap-row';
    for (const key of keys) {
      if (key === null) {
        const space = document.createElement('span');
        space.className = 'keycap-space';
        space.setAttribute('aria-hidden', 'true');
        row.append(space);
      } else {
        row.append(makeCell(key));
      }
    }
    fragment.append(row);
  }
  grid.append(fragment);

  // 指针按下时不让按钮夺走记事本焦点：正在输入的编码和候选不会被提前提交。
  // 文本输入期间的 Tab 由 app.js 分派到这里；Shift+Tab 仍可到达按钮再做原生切换。
  toggle.addEventListener('pointerdown', (event) => {
    if (event.button === 0) event.preventDefault();
  });

  function setExpanded(expanded) {
    panel.hidden = !expanded;
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.setAttribute('aria-label', expanded ? '隐藏输入方案（Tab）' : '显示输入方案（Tab）');
  }

  toggle.addEventListener('click', () => setExpanded(panel.hidden));
  setExpanded(false);
})();
