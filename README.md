# Кто шпион?

Статическая web-игра с необязательной онлайн-генерацией через Vercel Serverless Function.

## Локальный запуск

Откройте `index.html` напрямую для Offline-режима или запустите проект через Vercel CLI для проверки `/api/generate`.

Для online-режима задайте переменные окружения на сервере:

```text
GROQ_API_KEY=...
OPENROUTER_API_KEY=...
```

Не добавляйте `.env.local` в репозиторий. Файл уже исключён через `.gitignore`.

## Deployment

Импортируйте проект в Vercel. Frontend вызывает только `/api/generate`; ключи остаются в Environment Variables Vercel и не отправляются браузеру.

Цепочка генерации: Groq -> OpenRouter -> Offline Generator.
