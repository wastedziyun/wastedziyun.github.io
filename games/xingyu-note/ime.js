/*
 * 兴语记事本 · 微型输入引擎
 * 纯 JavaScript，不依赖 DOM，浏览器与 Node 均可加载。
 *
 * 行为依据（非 librime 源码移植，只实现记事本所需子集）：
 * - 只认识方案 speller.alphabet 中的字母与 [ ] ;
 * - 完全匹配优先，随后是前缀补全（enable_completion）；
 * - 同等条件下，补全按剩余码长升序、再按完整编码排序；
 * - 同码词条按上游逐词表顺序，同字位只出现一次；
 * - 没有命中时退回原始拉丁字符（echo）。
 */
(function (root) {
  'use strict';

  function compareCodes(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
  }

  /**
   * @param {{pageSize:number, labels:string[], alphabet:string, entries:[string,string][]}} dictionary
   * @returns {{lookup:(input:string)=>Candidate[], paginate:(items:any[],page:number)=>any[], pageSize:number, labels:string[], alphabet:string, stats:object}}
   */
  function createEngine(dictionary) {
    if (!dictionary || !Array.isArray(dictionary.entries)) {
      throw new TypeError('XingyuIME.createEngine 需要包含 entries 的字表');
    }
    const pageSize = Math.max(1, Number(dictionary.pageSize) || 10);
    const labels = Array.isArray(dictionary.labels) ? dictionary.labels.slice() : [];
    const allowed = new Set(Array.from(String(dictionary.alphabet || '')));

    // Map 会记住同码词条的插入顺序；每个词条保留原始下标，便于检查稳定性。
    const exactIndex = new Map();
    for (let order = 0; order < dictionary.entries.length; order += 1) {
      const pair = dictionary.entries[order];
      if (!Array.isArray(pair) || pair.length !== 2) continue;
      const code = String(pair[0]);
      const text = String(pair[1]);
      if (!code || !text) continue;
      let bucket = exactIndex.get(code);
      if (!bucket) {
        bucket = [];
        exactIndex.set(code, bucket);
      }
      bucket.push({ text, code, order });
    }

    // Prism::ExpandSearch 返回按键字典序排列的匹配编码；Dictionary::LookupWords
    // 的堆比较器把完全匹配放最前，再按剩余码长、完整编码排列。
    const codes = Array.from(exactIndex.keys()).sort(compareCodes);

    function lookup(input) {
      if (typeof input !== 'string' || input.length === 0) return [];
      const query = input;
      const seenText = new Set();
      const result = [];

      function append(code, kind) {
        const bucket = exactIndex.get(code);
        if (!bucket) return;
        for (const item of bucket) {
          if (seenText.has(item.text)) continue;
          seenText.add(item.text);
          result.push({ text: item.text, code: item.code, kind, order: item.order });
        }
      }

      if (exactIndex.has(query)) append(query, 'exact');

      const completions = [];
      for (const code of codes) {
        if (code.length > query.length && code.startsWith(query)) completions.push(code);
      }
      completions.sort(function (a, b) {
        const byRemaining = a.length - b.length;
        return byRemaining || compareCodes(a, b);
      });
      for (const code of completions) append(code, 'completion');

      return result;
    }

    function paginate(items, page) {
      const start = page * pageSize;
      return items.slice(start, start + pageSize);
    }

    return {
      lookup,
      paginate,
      pageSize,
      labels,
      alphabet: dictionary.alphabet || '',
      allowed,
      stats: dictionary.stats || {},
      displayName: dictionary.displayName || '',
    };
  }

  /**
   * 管理一次尚未上屏的编码：候选翻页、高亮与选字。
   * 不关心光标和 DOM；拿到 pick/select 的返回值后由界面层写入文本。
   */
  class Composer {
    constructor(engine) {
      if (!engine || typeof engine.lookup !== 'function') {
        throw new TypeError('XingyuIME.Composer 需要一个输入引擎');
      }
      this.engine = engine;
      this.reset();
    }

    reset() {
      this.code = '';
      this.candidates = [];
      this.page = 0;
      this.pageSize = this.engine.pageSize || 10;
      this.highlight = 0;
    }

    get active() {
      return this.code.length > 0;
    }

    get pageCount() {
      return Math.max(1, Math.ceil(this.candidates.length / this.pageSize));
    }

    get globalHighlight() {
      return this.page * this.pageSize + this.highlight;
    }

    isCodeCharacter(ch) {
      if (typeof ch !== 'string' || ch.length !== 1) return false;
      if (this.engine.allowed instanceof Set) return this.engine.allowed.has(ch);
      return String(this.engine.alphabet || '').includes(ch);
    }

    refresh() {
      this.page = 0;
      this.highlight = 0;
      if (!this.code) {
        this.candidates = [];
        return;
      }
      const hits = this.engine.lookup(this.code);
      this.candidates = hits.length
        ? hits
        : [{ text: this.code, code: this.code, kind: 'echo', order: -1 }];
    }

    /** 追加一个编码字符。大写 A–Z 按小写处理；其他键返回 false。 */
    append(ch) {
      if (typeof ch !== 'string' || ch.length !== 1) return false;
      const normalized = /^[A-Z]$/.test(ch) ? ch.toLowerCase() : ch;
      if (!this.isCodeCharacter(normalized)) return false;
      this.code += normalized;
      this.refresh();
      return true;
    }

    backspace() {
      if (!this.active) return false;
      this.code = this.code.slice(0, -1);
      this.refresh();
      return true;
    }

    /** 在当前页内移动高亮；越界会翻到相邻页，整体循环。 */
    move(delta) {
      const total = this.candidates.length;
      if (!total || !Number.isInteger(delta) || delta === 0) return false;
      let next = (this.globalHighlight + delta) % total;
      if (next < 0) next += total;
      this.page = Math.floor(next / this.pageSize);
      this.highlight = next % this.pageSize;
      return true;
    }

    /** 翻页并把高亮放到新页第一项；只有一页时返回 false。 */
    changePage(delta) {
      if (!this.active || this.pageCount <= 1 || !Number.isInteger(delta)) return false;
      const pages = this.pageCount;
      this.page = ((this.page + delta) % pages + pages) % pages;
      this.highlight = 0;
      return true;
    }

    setPage(page) {
      if (!Number.isInteger(page) || page < 0 || page >= this.pageCount) return false;
      this.page = page;
      this.highlight = 0;
      return true;
    }

    pageItems() {
      const start = this.page * this.pageSize;
      return this.candidates.slice(start, start + this.pageSize);
    }

    selected() {
      return this.candidates[this.globalHighlight] || null;
    }

    /** 选取当前页的第 index 项（从 0 开始，对应数字键 1–0）。 */
    choosePosition(index) {
      if (!this.active) return null;
      const item = this.pageItems()[index];
      if (!item) return null;
      this.reset();
      return item;
    }

    /** 上屏当前高亮项；没有候选时返回 null。 */
    chooseHighlighted() {
      const item = this.selected();
      if (!item) return null;
      this.reset();
      return item;
    }

    /** Esc：取消整段尚未上屏的编码，不写入任何内容。 */
    cancel() {
      const hadInput = this.active;
      this.reset();
      return hadInput;
    }
  }

  const api = { createEngine, Composer };
  root.XingyuIME = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
