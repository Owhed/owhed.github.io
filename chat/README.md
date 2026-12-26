# Анонимный чат сайта

Сообщения с сайта приходят в Telegram от бота. Ответ на сообщение («Ответить») появляется у человека на сайте.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Owhed/owhed.github.io/tree/main/chat)

1. Создай бота в [@BotFather](https://t.me/BotFather) и скопируй токен.
2. Нажми кнопку выше, вставь токен в поле `BOT_TOKEN`.
3. Открой адрес, который выдаст Cloudflare (`https://owhed-chat.….workers.dev`): он подключит бота.
4. Напиши боту `/start`.
5. Впиши этот адрес в `CHAT_URL` в `index.html`.

Чтобы заблокировать человека, ответь на его сообщение `/ban`, чтобы вернуть, `/unban`.
