"""One set of beginner instructions for the setup website and server console."""
import html
from urllib.parse import urljoin


def steps(phone, setup_url, app_url):
    if phone == 'iphone':
        return [
            ('Скачай профиль в Safari',
             ['Открой эту страницу именно в Safari — браузере с иконкой компаса. Нажми кнопку ниже, затем «Разрешить» и «Закрыть». Должно появиться сообщение «Профиль загружен».',
              'Если открылся файл или папка «Загрузки», скопируй адрес этой страницы в адресную строку Safari и повтори. Просто сохранить файл в «Файлы» недостаточно.'],
             ('Скачать профиль для iPhone',urljoin(setup_url,'/PocketCards.mobileconfig'))),
            ('Установи загруженный профиль',
             ['Открой приложение «Настройки» на iPhone. Нажми «Профиль загружен», если такой пункт появился в начале настроек.',
              'Другой путь: Настройки → Основные → VPN и управление устройством → Pocket Cards — личный компьютер → Установить.',
              'Введи код-пароль разблокировки iPhone (не пароль Apple ID) и подтверди «Установить», если спросят ещё раз.',
              'Не открывай раздел VPN, не добавляй конфигурацию VPN и не входи в учётную запись учебного учреждения — это не нужно. Если профиля нет, скачай его снова: неустановленный профиль удаляется iOS через 8 минут.'],None),
            ('Включи доверие сертификату — это отдельный шаг',
             ['Настройки → Основные → Об этом устройстве → Доверие сертификатам.',
              'Найди Pocket Cards Personal Local CA, включи переключатель полного доверия и подтверди действие.',
              'Если этого переключателя нет, вернись к шагу 2: профиль ещё не установлен. Сертификат нужен для защищённого соединения с твоим компьютером.'],None),
            ('Вернись в Safari и открой приложение',
             ['Нажми «Открыть Pocket Cards» ниже. Страница должна открыться без предупреждения о сертификате. Если предупреждение осталось, проверь шаги 2 и 3.'],
             ('Открыть Pocket Cards',app_url)),
            ('Добавь иконку на главный экран',
             ['В Safari нажми «Поделиться» — значок квадрата со стрелкой вверх. Если его нет, открой меню страницы рядом с адресной строкой (кнопка меню или «…»), затем выбери «Поделиться».',
              'Выбери «На экран Домой». Если пункт не виден, прокрути список действий. Включи «Открывать как веб-приложение», если есть такой переключатель, и нажми «Добавить».'],None),
            ('Открой новую иконку и загрузи карточки',
             ['Перейди на главный экран iPhone и нажми иконку Pocket Cards. Дождись надписи «Готово к работе без интернета».',
              'Нажми «Добавить», выбери свой файл .apkg в «Файлах» и дождись завершения загрузки. Оставь приложение открытым, пока идёт импорт.'],None),
            ('Проверь, что всё работает без компьютера',
             ['Включи авиарежим и отдельно выключи Wi-Fi на iPhone. Полностью закрой Pocket Cards и снова открой через иконку.',
              'Открой карточку, покажи ответ, проверь звук, если он есть. Поставь оценку, перезапусти приложение и проверь сохранение ответа.',
              'Если всё работает, окно сервера на компьютере можно закрыть. Завтра просто открывай иконку Pocket Cards. Прогресс сохраняется на телефоне.'],None),
        ]
    if phone != 'android':
        raise ValueError('Unknown phone type')
    return [
        ('Скачай сертификат для Android',
         ['Открой эту страницу в Chrome на телефоне. Нажми «Скачать сертификат Android» и сохрани файл PocketCards-CA.crt.'],
         ('Скачать сертификат Android',urljoin(setup_url,'/ca.crt'))),
        ('Установи сертификат в настройках телефона',
         ['В «Настройках» найди «Установка сертификата» → «Сертификат центра сертификации (CA)». Выбери скачанный PocketCards-CA.crt и подтверди установку. Может понадобиться PIN телефона.',
          'Это не сертификат Wi-Fi или VPN. Названия пунктов зависят от производителя телефона.'],None),
        ('Открой приложение в Chrome',
         ['Вернись в Chrome и нажми кнопку ниже. Предупреждений о сертификате быть не должно. Если они остаются, проверь шаг 2.'],
         ('Открыть Pocket Cards',app_url)),
        ('Добавь иконку',
         ['В меню Chrome «⋮» выбери «Установить приложение» или «Добавить на главный экран». В некоторых версиях это «Установить и создать ярлык».',
          'Если отдельная установка для локального адреса недоступна, создай ярлык и открывай его в том же Chrome.'],None),
        ('Загрузи карточки и проверь офлайн-режим',
         ['Открой Pocket Cards через иконку, дождись «Готово к работе без интернета» и загрузи .apkg кнопкой «Добавить».',
          'Включи авиарежим и отдельно выключи Wi-Fi. Перезапусти приложение, проверь вопрос, ответ, звук и сохранение ответа после ещё одного перезапуска. Затем компьютер можно выключить.'],None),
    ]


def render_page(phone, setup_url, app_url, fingerprint):
    esc=html.escape
    style='''body{font:16px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;max-width:640px;margin:32px auto;padding:0 22px 40px;color:#294d3b;background:#f6f5ee}h1{font-size:34px;line-height:1.15;letter-spacing:-1px}h2{font-size:21px;line-height:1.4}a{color:inherit}.choice,.button{display:block;background:#294d3b;color:white;padding:16px 20px;border-radius:14px;text-decoration:none;margin:14px 0;font-weight:600}.choice.secondary{background:#e5eadb;color:#294d3b}.step{background:#fffef9;border:1px solid #dfe3d8;border-radius:18px;padding:8px 20px 16px;margin:18px 0}.hint{font-size:14px;color:#6b796b}code{overflow-wrap:anywhere;font-size:12px}summary{cursor:pointer}p{overflow-wrap:anywhere}'''
    head='<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Установка Pocket Cards</title><style>'+style+'</style></head><body>'
    if phone is None:
        return (head+'<h1>Какой у тебя телефон?</h1><p>Выбери свой телефон — покажем только подходящую инструкцию.</p>'
            '<a class="choice" href="/setup/iphone">У меня iPhone →</a><a class="choice secondary" href="/setup/android">У меня Android →</a>'
            '<p class="hint">Компьютер и телефон подключи к одной Wi-Fi-сети. Оставь окно сервера на компьютере открытым до завершения установки.</p></body></html>').encode()
    title='iPhone' if phone=='iphone' else 'Android'
    body=head+'<a href="/setup">← Выбрать другой телефон</a><h1>Установка на '+title+'</h1><p>Выполняй шаги на телефоне. Компьютер и телефон — в одной Wi-Fi-сети. Окно сервера пока не закрывай.</p>'
    for number,(heading,paragraphs,action) in enumerate(steps(phone,setup_url,app_url),1):
        body+='<section class="step"><h2>'+str(number)+'. '+esc(heading)+'</h2>'
        body+=''.join('<p>'+esc(text)+'</p>' for text in paragraphs)
        if action: body+='<a class="button" href="'+esc(action[1],quote=True)+'">'+esc(action[0])+'</a>'
        body+='</section>'
    body+='<details><summary>Если страница не открывается</summary><p>Проверь общую Wi-Fi-сеть. При запросе брандмауэра компьютера разреши доступ в частной домашней сети. VPN или гостевая Wi-Fi-сеть могут мешать соединению. Не выключай защиту компьютера.</p><p>Адрес установки: '+esc(setup_url)+'</p></details>'
    body+='<details><summary>О сертификате и сохранении данных</summary><p>Профиль содержит только личный сертификат этого компьютера. Он не настраивает VPN и не управляет телефоном. Закрытый ключ остаётся на компьютере.</p><p>Отпечаток SHA-256: <code>'+esc(fingerprint)+'</code></p><p>Сохраняй копии прогресса через настройки Pocket Cards. Не удаляй приложение и не очищай его данные без копии прогресса.</p></details></body></html>'
    return body.encode()


def console_guide(info, phone='iphone'):
    title='iPhone' if phone=='iphone' else 'Android'
    app_url=info['app'] if phone=='iphone' else info['fallback']
    lines=['','POCKET CARDS — УСТАНОВКА НА '+title.upper(),'',
           'Компьютер и телефон подключи к одной Wi-Fi-сети.',
           'Не закрывай это окно до завершения установки.',
           'Если Windows спросит о брандмауэре, разреши доступ в частной домашней сети.',
           'На телефоне открой '+('Safari' if phone=='iphone' else 'Chrome')+' и введи адрес:',info['setup'],
           'На открывшейся странице нажми «У меня '+title+'».','',
           'ДАЛЬШЕ ДЕЛАЙ НА ТЕЛЕФОНЕ:']
    for number,(heading,paragraphs,action) in enumerate(steps(phone,info['setup'],app_url),1):
        lines+=['',str(number)+'. '+heading]+['   '+text for text in paragraphs]
        if action: lines+=['   '+action[0]+': '+action[1]]
    lines+=['','Если у тебя другой телефон, выбери его на странице установки.',
            'Адрес установки: '+info['setup'],
            'В обычные дни сервер не нужен. Он понадобится для обновления приложения.',
            'Остановить сервер: Ctrl+C.']
    return '\n'.join(lines)
