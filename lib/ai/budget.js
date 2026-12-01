'use strict';

/**
 * Дневной бюджет токенов для платных AI-вызовов.
 * Состояние в data/ai-token-budget.json — переживает рестарт процесса.
 * Запись атомарная (tmp + rename). Параллельные вызовы — через очередь процесса.
 * Жёсткая остановка при исчерпании → вызывающий откатывается на правила.
 * Журнал токенов: data/ai-token-journal.jsonl.
 */

const fs = require('fs');
const path = require('path');

const DEFAULT_STATE_PATH = path.join(__dirname, '..', '..', 'data', 'ai-token-budget.json');
const DEFAULT_JOURNAL_PATH = path.join(__dirname, '..', '..', 'data', 'ai-token-journal.jsonl');

/** Очередь внутри процесса: canSpend + recordUsage не обгоняют друг друга. */
let lockChain = Promise.resolve();

function dayKey(nowMs) {
  return new Date(nowMs || Date.now()).toISOString().slice(0, 10);
}

function resolveLimit(env) {
  const e = env || process.env;
  const n = Number(e.AI_DAILY_TOKEN_LIMIT);
  // Только положительный лимит разрешает платные вызовы.
  // 0 / NaN / отсутствует = AI по бюджету выключен (не «безлимит»).
  if (Number.isFinite(n) && n > 0) return Math.floor(n);
  return 0;
}

function resolveStatePath(filePath, env) {
  if (filePath) return filePath;
  const fromEnv = String((env || process.env).AI_BUDGET_PATH || '').trim();
  return fromEnv || DEFAULT_STATE_PATH;
}

function resolveJournalPath(filePath, env) {
  if (filePath) return filePath;
  const fromEnv = String((env || process.env).AI_TOKEN_JOURNAL_PATH || '').trim();
  return fromEnv || DEFAULT_JOURNAL_PATH;
}

function readState(filePath, env) {
  const p = resolveStatePath(filePath, env);
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    return {
      day: String(raw.day || ''),
      used_tokens: Math.max(0, Number(raw.used_tokens) || 0),
      limit: Math.max(0, Number(raw.limit) || 0),
      calls: Math.max(0, Number(raw.calls) || 0),
      updated_at: raw.updated_at || null,
      path: p,
    };
  } catch (e) {
    if (e && (e.code === 'ENOENT' || e instanceof SyntaxError)) {
      return { day: '', used_tokens: 0, limit: 0, calls: 0, updated_at: null, path: p };
    }
    const err = new Error('AI budget storage unavailable: ' + (e && e.message));
    err.code = 'AI_BUDGET_STORAGE';
    err.cause = e;
    throw err;
  }
}

function atomicWriteJson(filePath, obj) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const payload = JSON.stringify(obj, null, 2) + '\n';
  const tmp =
    filePath + '.' + process.pid + '.' + Date.now() + '.' + Math.random().toString(36).slice(2, 8) + '.tmp';
  try {
    fs.writeFileSync(tmp, payload, 'utf8');
    try {
      fs.renameSync(tmp, filePath);
    } catch (renErr) {
      // Windows: rename поверх существующего часто падает — unlink + rename.
      try {
        fs.unlinkSync(filePath);
      } catch (_) {
        /* нет файла */
      }
      fs.renameSync(tmp, filePath);
    }
  } catch (e) {
    try {
      fs.unlinkSync(tmp);
    } catch (_) {
      /* ignore */
    }
    const err = new Error('AI budget storage write failed: ' + (e && e.message));
    err.code = 'AI_BUDGET_STORAGE';
    err.cause = e;
    throw err;
  }
}

function writeState(state, filePath, env) {
  const p = resolveStatePath(filePath, env);
  const out = {
    day: String(state.day || dayKey()),
    used_tokens: Math.max(0, Number(state.used_tokens) || 0),
    limit: Math.max(0, Number(state.limit) || 0),
    calls: Math.max(0, Number(state.calls) || 0),
    updated_at: new Date().toISOString(),
  };
  atomicWriteJson(p, out);
  return Object.assign({}, out, { path: p });
}

function syncDay(env, filePath, nowMs) {
  const limit = resolveLimit(env);
  const today = dayKey(nowMs);
  const cur = readState(filePath, env);
  if (cur.day !== today) {
    return writeState({ day: today, used_tokens: 0, limit: limit, calls: 0 }, filePath, env);
  }
  if (cur.limit !== limit) {
    return writeState(
      { day: cur.day, used_tokens: cur.used_tokens, limit, calls: cur.calls },
      filePath,
      env
    );
  }
  return cur;
}

/** Грубая оценка токенов по тексту (~4 символа) — без сети. */
function estimatePromptTokens(messages) {
  let chars = 0;
  for (const m of messages || []) {
    chars += String((m && m.content) || '').length;
  }
  return Math.ceil(chars / 4);
}

/**
 * Коэффициент запаса к оценке prompt (chars/4 часто занижает vs провайдер).
 * Не меняет AI_DAILY_TOKEN_LIMIT — только резерв до вызова.
 * Override: AI_BUDGET_RESERVE_FACTOR (1..3), default 1.25.
 */
function resolveReserveFactor(env) {
  const n = Number((env || process.env).AI_BUDGET_RESERVE_FACTOR);
  if (Number.isFinite(n) && n >= 1 && n <= 3) return n;
  return 1.25;
}

/**
 * Резерв до вызова: ceil((prompt≈chars/4) * factor) + max completion.
 * @param {Array<{content?: string}>} messages
 * @param {number} maxCompletionTokens
 * @param {object} [env]
 */
function estimateCallBudget(messages, maxCompletionTokens, env) {
  const out = Math.max(0, Math.floor(Number(maxCompletionTokens) || 0));
  const prompt = estimatePromptTokens(messages);
  const factor = resolveReserveFactor(env);
  return Math.ceil(prompt * factor) + out;
}

/**
 * Можно ли делать платный вызов.
 * Без положительного AI_DAILY_TOKEN_LIMIT — отказ (не безлимит).
 * @param {number} [needTokens] — если задан, требуем used+need ≤ limit (без списания).
 */
function canSpend(env, filePath, nowMs, needTokens) {
  try {
    const st = syncDay(env, filePath, nowMs);
    if (!st.limit || st.limit <= 0) {
      return {
        ok: false,
        reason: 'no_positive_daily_limit',
        ...st,
        remaining: 0,
      };
    }
    if (st.used_tokens >= st.limit) {
      return {
        ok: false,
        reason: 'daily_token_limit',
        ...st,
        remaining: 0,
      };
    }
    const remaining = Math.max(0, st.limit - st.used_tokens);
    const need = Math.max(0, Math.ceil(Number(needTokens) || 0));
    if (need > 0 && st.used_tokens + need > st.limit) {
      return {
        ok: false,
        reason: 'insufficient_reserve',
        ...st,
        remaining,
        need,
      };
    }
    return {
      ok: true,
      reason: null,
      ...st,
      remaining,
      need: need || null,
    };
  } catch (e) {
    if (e && e.code === 'AI_BUDGET_STORAGE') {
      return { ok: false, reason: 'storage_unavailable', used_tokens: 0, limit: 0, remaining: 0 };
    }
    throw e;
  }
}

/**
 * Атомарно резервирует estimate токенов (увеличивает used_tokens до ответа провайдера).
 * При нехватке остатка — запрос не должен уходить.
 */
function reserveTokens(needTokens, env, filePath, nowMs) {
  const need = Math.max(0, Math.ceil(Number(needTokens) || 0));
  try {
    const st = syncDay(env, filePath, nowMs);
    if (!st.limit || st.limit <= 0) {
      return {
        ok: false,
        reason: 'no_positive_daily_limit',
        reserved: 0,
        ...st,
        remaining: 0,
      };
    }
    if (st.used_tokens >= st.limit) {
      return {
        ok: false,
        reason: 'daily_token_limit',
        reserved: 0,
        ...st,
        remaining: 0,
      };
    }
    if (need > 0 && st.used_tokens + need > st.limit) {
      return {
        ok: false,
        reason: 'insufficient_reserve',
        reserved: 0,
        need,
        ...st,
        remaining: Math.max(0, st.limit - st.used_tokens),
      };
    }
    if (need <= 0) {
      return {
        ok: true,
        reason: null,
        reserved: 0,
        need: 0,
        ...st,
        remaining: Math.max(0, st.limit - st.used_tokens),
      };
    }
    const next = writeState(
      {
        day: st.day,
        used_tokens: st.used_tokens + need,
        limit: st.limit,
        calls: st.calls,
      },
      filePath,
      env
    );
    return {
      ok: true,
      reason: null,
      reserved: need,
      need,
      ...next,
      remaining: Math.max(0, next.limit - next.used_tokens),
    };
  } catch (e) {
    if (e && e.code === 'AI_BUDGET_STORAGE') {
      return { ok: false, reason: 'storage_unavailable', reserved: 0, used_tokens: 0, limit: 0, remaining: 0 };
    }
    throw e;
  }
}

/** Освободить резерв без фактического usage (ошибка до/без ответа). */
function releaseTokens(reserved, env, filePath, nowMs) {
  const n = Math.max(0, Math.ceil(Number(reserved) || 0));
  if (n <= 0) return syncDay(env, filePath, nowMs);
  const st = syncDay(env, filePath, nowMs);
  return writeState(
    {
      day: st.day,
      used_tokens: Math.max(0, st.used_tokens - n),
      limit: st.limit,
      calls: st.calls,
    },
    filePath,
    env
  );
}

/**
 * После ответа: used = used - reserved + actual; journal по факту.
 * @param {number} reserved
 * @param {{ prompt_tokens?: number, completion_tokens?: number, total_tokens?: number, cached_tokens?: number }} usage
 */
function settleTokens(reserved, usage, meta, env, filePath, journalPath, nowMs) {
  const hold = Math.max(0, Math.ceil(Number(reserved) || 0));
  const u = usage || {};
  const actual =
    Math.max(0, Number(u.total_tokens) || 0) ||
    Math.max(0, Number(u.prompt_tokens) || 0) + Math.max(0, Number(u.completion_tokens) || 0);

  const st = syncDay(env, filePath, nowMs);
  const nextUsed = Math.max(0, st.used_tokens - hold + actual);
  const next = writeState(
    {
      day: st.day,
      used_tokens: nextUsed,
      limit: st.limit,
      calls: st.calls + 1,
    },
    filePath,
    env
  );

  const jp = resolveJournalPath(journalPath, env);
  try {
    fs.mkdirSync(path.dirname(jp), { recursive: true });
    const row = {
      ts: new Date(nowMs || Date.now()).toISOString(),
      day: next.day,
      purpose: (meta && meta.purpose) || null,
      model: (meta && meta.model) || null,
      enable_thinking: !!(meta && meta.enable_thinking),
      query_norm: (meta && meta.query_norm) || null,
      cached_hit: !!(meta && meta.cached_hit),
      prompt_tokens: Math.max(0, Number(u.prompt_tokens) || 0),
      completion_tokens: Math.max(0, Number(u.completion_tokens) || 0),
      cached_tokens: Math.max(0, Number(u.cached_tokens) || 0),
      total_tokens: actual,
      reserved_tokens: hold,
      day_used: next.used_tokens,
      day_limit: next.limit,
    };
    fs.appendFileSync(jp, JSON.stringify(row) + '\n', 'utf8');
  } catch (e) {
    if (e && e.code === 'AI_BUDGET_STORAGE') throw e;
  }

  if (next.limit > 0 && next.used_tokens > next.limit) {
    const err = new Error(
      `Дневной лимит токенов превышен после вызова (${next.used_tokens}/${next.limit}).`
    );
    err.code = 'AI_BUDGET_EXCEEDED';
    err.budget = next;
    err.recorded = true;
    throw err;
  }

  return { ...next, journal_path: jp, reserved: hold, actual };
}

/**
 * Записать расход. Если лимит уже исчерпан до записи — бросает AI_BUDGET_EXCEEDED.
 * @param {{ prompt_tokens?: number, completion_tokens?: number, total_tokens?: number, cached_tokens?: number }} usage
 * @param {{ purpose?: string, model?: string, enable_thinking?: boolean, query_norm?: string, cached_hit?: boolean }} [meta]
 */
function recordUsage(usage, meta, env, filePath, journalPath, nowMs) {
  const st = syncDay(env, filePath, nowMs);
  if (st.limit > 0 && st.used_tokens >= st.limit) {
    const err = new Error(
      `Дневной лимит токенов исчерпан (${st.used_tokens}/${st.limit}). Откат на правила.`
    );
    err.code = 'AI_BUDGET_EXCEEDED';
    err.budget = st;
    throw err;
  }

  const u = usage || {};
  const total =
    Math.max(0, Number(u.total_tokens) || 0) ||
    Math.max(0, Number(u.prompt_tokens) || 0) + Math.max(0, Number(u.completion_tokens) || 0);
  const next = writeState(
    {
      day: st.day,
      used_tokens: st.used_tokens + total,
      limit: st.limit,
      calls: st.calls + 1,
    },
    filePath,
    env
  );

  const jp = resolveJournalPath(journalPath, env);
  try {
    fs.mkdirSync(path.dirname(jp), { recursive: true });
    const row = {
      ts: new Date(nowMs || Date.now()).toISOString(),
      day: next.day,
      purpose: (meta && meta.purpose) || null,
      model: (meta && meta.model) || null,
      enable_thinking: !!(meta && meta.enable_thinking),
      query_norm: (meta && meta.query_norm) || null,
      cached_hit: !!(meta && meta.cached_hit),
      prompt_tokens: Math.max(0, Number(u.prompt_tokens) || 0),
      completion_tokens: Math.max(0, Number(u.completion_tokens) || 0),
      cached_tokens: Math.max(0, Number(u.cached_tokens) || 0),
      total_tokens: total,
      day_used: next.used_tokens,
      day_limit: next.limit,
    };
    fs.appendFileSync(jp, JSON.stringify(row) + '\n', 'utf8');
  } catch (e) {
    // Учёт в state уже записан; журнал — best-effort.
    if (e && e.code === 'AI_BUDGET_STORAGE') throw e;
  }

  if (next.limit > 0 && next.used_tokens > next.limit) {
    const err = new Error(
      `Дневной лимит токенов превышен после вызова (${next.used_tokens}/${next.limit}).`
    );
    err.code = 'AI_BUDGET_EXCEEDED';
    err.budget = next;
    err.recorded = true;
    throw err;
  }

  return { ...next, journal_path: jp };
}

/**
 * Сериализует async-работу с бюджетом внутри процесса (защита от parallel overrun).
 * @template T
 * @param {() => Promise<T>|T} fn
 * @returns {Promise<T>}
 */
function withLock(fn) {
  const run = lockChain.then(() => fn());
  lockChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

/** Только для тестов: сброс очереди. */
function _resetLockForTests() {
  lockChain = Promise.resolve();
}

function publicStatus(env, filePath, nowMs) {
  try {
    const st = syncDay(env, filePath, nowMs);
    return {
      day: st.day,
      used_tokens: st.used_tokens,
      limit: st.limit || null,
      calls: st.calls,
      remaining: st.limit ? Math.max(0, st.limit - st.used_tokens) : null,
      ok: !st.limit || st.used_tokens < st.limit,
      updated_at: st.updated_at,
      persistent: true,
      storage: 'file',
      path: st.path,
    };
  } catch (e) {
    return {
      day: null,
      used_tokens: 0,
      limit: null,
      calls: 0,
      remaining: null,
      ok: false,
      updated_at: null,
      persistent: true,
      storage: 'unavailable',
      error: e && e.code === 'AI_BUDGET_STORAGE' ? 'storage_unavailable' : 'error',
    };
  }
}

module.exports = {
  DEFAULT_STATE_PATH,
  DEFAULT_JOURNAL_PATH,
  dayKey,
  resolveLimit,
  canSpend,
  reserveTokens,
  releaseTokens,
  settleTokens,
  estimatePromptTokens,
  estimateCallBudget,
  resolveReserveFactor,
  recordUsage,
  publicStatus,
  syncDay,
  readState,
  writeState,
  withLock,
  _resetLockForTests,
};
