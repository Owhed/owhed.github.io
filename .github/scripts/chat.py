"""Ставит чат-бота (папка chat) на Cloudflare. Нужны секреты CF_TOKEN и BOT_TOKEN."""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

CF = os.environ.get('CF_API', 'https://api.cloudflare.com/client/v4')
TG = os.environ.get('TG_API', 'https://api.telegram.org')
cf_token = os.environ.get('CF_TOKEN', '').strip()
bot_token = os.environ.get('BOT_TOKEN', '').strip()
steam_key = os.environ.get('STEAM_KEY', '').strip()


def stop(text):
    print('::error::' + text)
    sys.exit(1)


def call(url, method='GET', body=None, token=None):
    """Ответ JSON или None и текст ошибки. Адреса с токенами в журнал не пишем."""
    req = urllib.request.Request(url, method=method, headers={'User-Agent': 'owhed-chat', 'Content-Type': 'application/json'},
                                 data=None if body is None else json.dumps(body).encode())
    if token:
        req.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            return json.load(res)['result'], ''
    except urllib.error.HTTPError as e:
        try:
            data = json.load(e)
            why = '; '.join(x.get('message', '') for x in data.get('errors') or []) or data.get('description', '')
        except ValueError:
            why = ''
        return None, f'{e.code} {why}'


missing = [n for n, v in (('CF_TOKEN', cf_token), ('BOT_TOKEN', bot_token)) if not v]
if missing:
    print('::notice::Бот не ставился, не хватает секретов: ' + ', '.join(missing))
    sys.exit()

bot, why = call(f'{TG}/bot{bot_token}/getMe')
if not bot:
    stop('Telegram не принял BOT_TOKEN: ' + why)
print('Бот: @' + bot['username'])

accounts, why = call(CF + '/accounts', token=cf_token)
if not accounts:
    stop('Cloudflare не принял CF_TOKEN или у него нет доступа к аккаунту: ' + why)
acc = f"{CF}/accounts/{accounts[0]['id']}"

# Адрес *.workers.dev: у нового аккаунта его ещё нет
sub, why = call(acc + '/workers/subdomain', token=cf_token)
if not (sub and sub.get('subdomain')):
    for name in ('owhed', 'owhed-site', f'owhed-{int(time.time()) % 100000}'):
        sub, why = call(acc + '/workers/subdomain', 'PUT', {'subdomain': name}, cf_token)
        if sub:
            break
    else:
        stop('Не получилось создать адрес workers.dev: ' + why)

bases, why = call(acc + '/d1/database?name=owhed-chat', token=cf_token)
if bases is None:
    stop('Нет доступа к базе D1, проверь права CF_TOKEN: ' + why)
base = next((b for b in bases if b['name'] == 'owhed-chat'), None)
if not base:
    base, why = call(acc + '/d1/database', 'POST', {'name': 'owhed-chat'}, cf_token)
    if not base:
        stop('Не получилось создать базу D1: ' + why)

path = 'chat/wrangler.jsonc'
config = open(path, encoding='utf-8').read()
config, n = re.subn(r'("database_id":\s*")[^"]*', lambda m: m[1] + base['uuid'], config)
assert n == 1
open(path, 'w', encoding='utf-8').write(config)

secrets = os.path.join(os.environ.get('RUNNER_TEMP', '/tmp'), 'secrets.json')
with open(os.open(secrets, os.O_CREAT | os.O_WRONLY | os.O_TRUNC, 0o600), 'w') as f:
    json.dump({'BOT_TOKEN': bot_token, **({'STEAM_KEY': steam_key} if steam_key else {})}, f)
env = {**os.environ, 'CLOUDFLARE_API_TOKEN': cf_token, 'CLOUDFLARE_ACCOUNT_ID': accounts[0]['id'], 'WRANGLER_SEND_METRICS': 'false'}
env.pop('BOT_TOKEN', None)
env.pop('STEAM_KEY', None)
try:
    done = subprocess.run(os.environ.get('WRANGLER', 'npx --yes wrangler@4.177.0').split() + ['deploy', '--secrets-file', secrets], cwd='chat', env=env)
finally:
    os.remove(secrets)
if done.returncode:
    stop('Wrangler не смог выложить бота, подробности выше')

# Первое открытие адреса подключает бота к чату
site = os.environ.get('SITE_URL') or f"https://owhed-chat.{sub['subdomain']}.workers.dev"
print('Адрес чата:', site)
for _ in range(18):
    try:
        req = urllib.request.Request(site + '/', headers={'User-Agent': 'owhed-chat'})
        text = urllib.request.urlopen(req, timeout=15).read().decode()
        if 'Бот подключён' in text or 'Чат работает' in text:
            print('Готово. Открой https://t.me/' + bot['username'] + ' и нажми «Старт».')
            sys.exit()
    except (urllib.error.URLError, TimeoutError):
        pass
    time.sleep(10)
stop('Бот выложен, но адрес пока не отвечает. Запусти ещё раз через пару минут.')
