'use strict';

/**
 * Env для дочернего server.js в тестах.
 * Явно выключает Basic Auth и «шум» родительского .env (ключи, paid-call stage),
 * не трогая production-дефолты в коде.
 * Для тестов Basic Auth передайте BASIC_AUTH_ENABLED: 'true' в overrides.
 * Ключи AI/Timeweb задавайте явно в overrides, когда тест их мокает.
 */
function childEnv(overrides) {
  return Object.assign(
    {},
    process.env,
    {
      BASIC_AUTH_ENABLED: 'false',
      BASIC_AUTH_USER: '',
      BASIC_AUTH_PASSWORD: '',
      // Изоляция от локального .env разработчика
      AI_API_KEY: '',
      AI_BASE_URL: '',
      AI_MODEL: '',
      TIMEWEB_AI_API_KEY: '',
      OLLAMA_API_KEY: '',
      PAID_CALL_STAGE: '',
      PAID_CALL_LIMIT: '0',
      PAID_CALL_PATH: '',
      PHOTO_ONE_SHOT: 'false',
    },
    overrides || {}
  );
}

module.exports = { childEnv };
