# SnowTab v0.0.1

Chrome разширение с Manifest V3, TypeScript и Vite. При натискане на иконата
показва „SnowTab v0.0.1 — OK“ върху активната страница за 3 секунди.
Повторно натискане заменя съобщението и започва нов период от 3 секунди.

Тази версия не съдържа снеговалеж, Canvas, Angular, сървър или външни услуги.

## Подготовка и компилация

Изисква Node.js 22.12+ (или 24 LTS) и npm.

```sh
npm ci
npm run typecheck
npm run build
```

При блокиран npm.ps1 в Windows PowerShell използвайте `npm.cmd` вместо `npm`.
Production build се записва в `dist/`; build командата проверява и TypeScript.

## Локално инсталиране и тестване в Chrome

1. Компилирайте проекта с `npm run build`.
2. Отворете `chrome://extensions` и включете **Developer mode**.
3. Изберете **Load unpacked** и посочете папката `dist/`.
4. Отворете обикновена уеб страница, например `https://example.com`.
5. От менюто Extensions натиснете SnowTab (или първо го закачете в лентата).
6. Проверете, че горе вдясно се появява точно „SnowTab v0.0.1 — OK“
   и изчезва след около 3 секунди. Натиснете няколко пъти: трябва да има само едно съобщение.
7. След промяна на кода компилирайте отново и натиснете **Reload** на
   разширението в `chrome://extensions`.

Chrome забранява инжектирането в защитени страници като `chrome://extensions`
и Chrome Web Store. Тествайте върху стандартна HTTP/HTTPS страница.

## Структура и разрешения

- `public/manifest.json` — Manifest V3, копиран от Vite в `dist/manifest.json`.
- `src/background.ts` — service worker, който обработва натискането на иконата.
- `src/content.ts` — временното съобщение; инжектира се само при натискане.
- `vite.config.ts` — компилира `background.js` и `content.js` в `dist/`.

Единствените разрешения са `activeTab` (временен достъп след действие на
потребителя) и `scripting` (инжектиране на съобщението). Няма постоянни
host permissions, автоматични content scripts или мрежови заявки.
