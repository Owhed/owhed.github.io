# Анонимный чат сайта

Сообщения с сайта приходят в Telegram от бота. Ответ на сообщение («Ответить») появляется у человека на сайте.

1. Создай бота в [@BotFather](https://t.me/BotFather) и скопируй токен.
2. Создай токен Cloudflare с правами Workers Scripts: Edit, D1: Edit, Account Settings: Read.
3. Добавь их в секреты репозитория: `BOT_TOKEN` и `CF_TOKEN`.
4. Запусти Actions → Chat bot → Run workflow. Адрес чата будет в журнале.
5. Напиши боту `/start` и впиши адрес в `CHAT_URL` в `index.html`.

Чтобы заблокировать человека, ответь на его сообщение `/ban`, чтобы вернуть, `/unban`.
