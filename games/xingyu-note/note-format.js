/*
 * 兴语记事本 · 存档格式
 * 纯 JavaScript，不依赖 DOM；浏览器与 Node 均可加载。
 *
 * 存档是带类型标记和版本号的 UTF-8 JSON：
 *   { format: "xingyu-notepad", version: 1, exportedAt, text, selection }
 * 只保存已经写入正文的内容，不保存尚未确认的编码或候选菜单状态。
 */
(function (root) {
  'use strict';

  const FORMAT = 'xingyu-notepad';
  const VERSION = 1;
  const MAX_TEXT_LENGTH = 2000000;
  const MAX_FILE_BYTES = 8 * 1024 * 1024;

  class NoteFormatError extends Error {
    constructor(code, message) {
      super(message);
      this.name = 'NoteFormatError';
      this.code = code;
    }
  }

  function checkedText(text) {
    if (typeof text !== 'string') {
      throw new TypeError('记事本正文必须是字符串。');
    }
    if (text.length > MAX_TEXT_LENGTH) {
      throw new NoteFormatError('TEXT_TOO_LARGE', `正文超过${MAX_TEXT_LENGTH.toLocaleString('en-US')}个字符的上限。`);
    }
    return text;
  }

  function clampSelection(selection, length) {
    if (!selection || typeof selection !== 'object') return { start: length, end: length };
    let start = selection.start;
    let end = selection.end;
    if (!Number.isInteger(start) || !Number.isInteger(end)) return { start: length, end: length };
    start = Math.max(0, Math.min(length, start));
    end = Math.max(0, Math.min(length, end));
    return start <= end ? { start, end } : { start: end, end: start };
  }

  /**
   * @param {string} text 已提交到 textarea 的正文
   * @param {{selection?: {start:number,end:number}, now?: Date}} [options]
   * @returns {string} 格式化 JSON，带末尾换行
   */
  function serializeNote(text, options) {
    checkedText(text);
    const settings = options || {};
    const now = settings.now instanceof Date && !Number.isNaN(settings.now.getTime()) ? settings.now : new Date();
    const archive = {
      format: FORMAT,
      version: VERSION,
      exportedAt: now.toISOString(),
      selection: clampSelection(settings.selection, text.length),
      text,
    };
    return JSON.stringify(archive, null, 2) + '\n';
  }

  /**
   * @param {string} source 导入文件的文本
   * @returns {{text:string, selection:{start:number,end:number}, exportedAt:string|null}}
   */
  function parseNote(source) {
    if (typeof source !== 'string') {
      throw new NoteFormatError('INVALID_INPUT', '没有可读取的文件内容。');
    }
    if (source.charCodeAt(0) === 0xFEFF) source = source.slice(1);
    if (!source.trim()) {
      throw new NoteFormatError('EMPTY_FILE', '这个文件是空的。');
    }

    let archive;
    try {
      archive = JSON.parse(source);
    } catch (error) {
      throw new NoteFormatError('INVALID_JSON', '这个文件不是有效的 JSON。');
    }
    if (!archive || typeof archive !== 'object' || Array.isArray(archive) || archive.format !== FORMAT) {
      throw new NoteFormatError('NOT_XINGYU_ARCHIVE', '这不是兴语记事本导出的存档。');
    }
    if (archive.version !== VERSION) {
      throw new NoteFormatError('UNSUPPORTED_VERSION', '不支持这个存档版本。');
    }
    if (typeof archive.text !== 'string') {
      throw new NoteFormatError('MISSING_TEXT', '存档里缺少有效的正文。');
    }
    const text = checkedText(archive.text);
    return {
      text,
      selection: clampSelection(archive.selection, text.length),
      exportedAt: typeof archive.exportedAt === 'string' ? archive.exportedAt : null,
    };
  }

  function suggestedFileName(now) {
    const date = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
    const pad = (value) => String(value).padStart(2, '0');
    return `xingyu-note-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.json`;
  }

  const api = { FORMAT, VERSION, MAX_TEXT_LENGTH, MAX_FILE_BYTES, NoteFormatError, serializeNote, parseNote, suggestedFileName };
  root.XingyuNoteFormat = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
