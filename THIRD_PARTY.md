# Локальные зависимости

Все готовые файлы поставляются в `app/vendor`; при использовании приложения обращений к CDN нет. Исходный код приложения написан отдельно, без копирования реализации Anki.

| Библиотека | Версия | Назначение | Лицензия |
|---|---|---|---|
| [sql.js](https://github.com/sql-js/sql.js) | 1.14.1 | SQLite в WebAssembly | MIT, `sql.js.LICENSE` |
| [fflate](https://github.com/101arrowz/fflate) | 0.8.2 | ZIP/DEFLATE | MIT, `fflate.LICENSE` |
| [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) | 6.0.1 | FSRS-6, готовая UMD-сборка | MIT, `fsrs.LICENSE` |
| [srs-kit](https://github.com/open-spaced-repetition/srs-kit) | 1.0.1 | Включён в сборку ts-fsrs | MIT, `srs-kit.LICENSE` |
| [fzstd](https://github.com/101arrowz/fzstd) | 0.1.1 | Zstandard | MIT, `fzstd.LICENSE` |

Скачаны готовые артефакты из npm registry; локальная компиляция не выполнялась. Форматы полей сверены с публичными описаниями Anki `proto/anki/import_export.proto`, `proto/anki/notetypes.proto` и схемой SQLite. При будущих изменениях формата может потребоваться обновление импортера.

## Автономные пакеты сервера

- CPython 3.13.18: готовые Windows и macOS install-only runtime из [Astral python-build-standalone](https://github.com/astral-sh/python-build-standalone), выпуск 20261211. Лицензии Python и включённых компонентов сохранены внутри `runtime`.
- [mkcert](https://github.com/FiloSottile/mkcert) v1.4.4: официальные готовые бинарники, BSD-3-Clause, `runtime/mkcert-LICENSE.txt`. Используется только выпуск локальных сертификатов; команда `-install` не вызывается.
- `RUNTIME-SOURCES.json` перечисляет URL и SHA-256 скачанных файлов. У всех Python-runtime SHA-256 дополнительно сверяется с digest GitHub release. Готовые runtime не компилируются локально.
