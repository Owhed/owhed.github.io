"""Собирает данные Steam для сайта в steam.json.

Без ключа: статус «в игре» и недавние игры из открытого профиля.
С ключом (секрет STEAM_KEY): ещё вся библиотека и общее число часов.
"""
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

PROFILE = 'https://steamcommunity.com/id/Owhed/?xml=1'
LIBRARY = 'https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?'

HIDE = set()  # id игр, которые не показывать на сайте, например {70, 105600}


def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
    with urllib.request.urlopen(req, timeout=30) as res:
        return res.read()


def text(node, tag):
    return (node.findtext(tag) or '').strip()


def hours(value):
    return float(value.replace(',', '') or 0)


profile = ET.fromstring(get(PROFILE))
if profile.tag != 'profile':
    sys.exit('Steam не отдал профиль')

games = []
for g in profile.iter('mostPlayedGame'):
    app = re.search(r'/app/(\d+)', text(g, 'gameLink'))
    games.append({
        'id': int(app.group(1)) if app else 0,
        'name': text(g, 'gameName'),
        'hours': hours(text(g, 'hoursOnRecord')),
        'img': text(g, 'gameLogo'),
        'icon': text(g, 'gameIcon'),
    })

data = {
    'time': int(time.time()),
    'playing': text(profile, 'inGameInfo/gameName'),
    'full': False,
    'games': games,
}

key = os.environ.get('STEAM_KEY', '').strip()
if key:
    query = urllib.parse.urlencode({
        'key': key, 'steamid': text(profile, 'steamID64'), 'format': 'json',
        'include_appinfo': 1, 'include_played_free_games': 1,
    })
    try:
        owned = json.loads(get(LIBRARY + query))['response'].get('games')
    except Exception as e:  # адрес с ключом в журнал не пишем
        owned = None
        print('Библиотека не загрузилась:', type(e).__name__, getattr(e, 'code', ''))
    if owned:
        data['full'] = True
        data['games'] = sorted(({
            'id': g['appid'],
            'name': g.get('name', ''),
            'hours': round(g.get('playtime_forever', 0) / 60, 1),
            'img': f"https://cdn.cloudflare.steamstatic.com/steam/apps/{g['appid']}/capsule_184x69.jpg",
            'icon': f"https://media.steampowered.com/steamcommunity/public/images/apps/{g['appid']}/{g['img_icon_url']}.jpg" if g.get('img_icon_url') else '',
        } for g in owned), key=lambda g: -g['hours'])
    else:
        print('Библиотека пуста: проверь ключ и открыт ли список игр в настройках приватности')
else:
    print('Секрета STEAM_KEY нет: собраны только статус и недавние игры')

data['games'] = [g for g in data['games'] if g['id'] not in HIDE]

with open(sys.argv[1], 'w', encoding='utf-8') as f:
    json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
print('Игр:', len(data['games']), '| сейчас:', data['playing'] or 'не играет')
