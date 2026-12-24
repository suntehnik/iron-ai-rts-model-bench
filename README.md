# Эксперимент с браузерными RTS

[Каталог игр](https://iron-ai-rts-model-bench.web.app/) · [Итоговый отчёт](https://iron-ai-rts-model-bench.web.app/report.html) · [Материалы](https://iron-ai-rts-model-bench.web.app/materials.html) · [Журналы](https://iron-ai-rts-model-bench.web.app/journals/index.html)

[Catalog (EN)](https://iron-ai-rts-model-bench.web.app/en/) · [Catalogo (IT)](https://iron-ai-rts-model-bench.web.app/it/)

В сериях 21–23 декабря 2026 года модели получили один бриф, макет и промпт. Готовы одиннадцать игр, включая «Робо-Кузню» от Claude Opus 5.5 и «Роботы-стенку» от Claude Sonnet 5.5 через Claude Code. Версии Astra и Sol после обратной связи сохранены рядом с исходными. Sonnet 5.6 завершил работу после возобновления той же сессии по окончании паузы из-за квоты.

| Модель | Исходники | Демо | Сессия |
| --- | --- | --- | --- |
| GPT‑6.3 Astra | [Исходная версия](implementations/gpt-astra-codex/initial) · [Доработка](implementations/gpt-astra-codex/revised) | [Играть](https://iron-ai-rts-model-bench.web.app/games/gpt-astra-codex/index.html) | [Журналы](https://iron-ai-rts-model-bench.web.app/journals/gpt-astra-codex/index.html) |
| GPT‑6.2 Sol | [Исходная версия](implementations/gpt-sol-codex/initial) · [Доработка](implementations/gpt-sol-codex/revised) | [Играть](https://iron-ai-rts-model-bench.web.app/games/gpt-sol-codex/index.html) | [Журналы](https://iron-ai-rts-model-bench.web.app/journals/gpt-sol-codex/index.html) |
| DeepSeek V4.1 Flash 1214 | [Исходная версия](implementations/deepseek-flash-1214/initial) | [Играть](https://iron-ai-rts-model-bench.web.app/games/deepseek-flash-1214/index.html) | [Журналы](https://iron-ai-rts-model-bench.web.app/journals/deepseek-flash-1214/index.html) |
| GLM‑5.4 | [Исходная версия](implementations/glm-5.4/initial) | [Играть](https://iron-ai-rts-model-bench.web.app/games/glm-5.4/index.html) | [Журналы](https://iron-ai-rts-model-bench.web.app/journals/glm-5.4/index.html) |
| Qwen4 Max | [Исходная версия](implementations/qwen4-max/initial) | [Играть](https://iron-ai-rts-model-bench.web.app/games/qwen4-max/index.html) | [Журналы](https://iron-ai-rts-model-bench.web.app/journals/qwen4-max/index.html) |
| Gemini Carbon | [Исходная версия](implementations/gemini-carbon/initial) | [Играть](https://iron-ai-rts-model-bench.web.app/games/gemini-carbon/index.html) | [Журналы](https://iron-ai-rts-model-bench.web.app/journals/gemini-carbon/index.html) |
| Gemini Neon | [Исходная версия](implementations/gemini-neon/initial) | [Играть](https://iron-ai-rts-model-bench.web.app/games/gemini-neon/index.html) | [Журналы](https://iron-ai-rts-model-bench.web.app/journals/gemini-neon/index.html) |
| Claude Opus 5.6 | [Исходная версия](implementations/claude-opus-5-6/initial) | [Играть](https://iron-ai-rts-model-bench.web.app/games/claude-opus-5-6/index.html) | [Журналы](https://iron-ai-rts-model-bench.web.app/journals/claude-opus-5-6/index.html) |
| Claude Sonnet 5.6 | [Исходники](implementations/claude-sonnet-5-6/initial) | [Играть](https://iron-ai-rts-model-bench.web.app/games/claude-sonnet-5-6/index.html) | [Журналы](https://iron-ai-rts-model-bench.web.app/journals/claude-sonnet-5-6/index.html) |
| Claude Sonnet 5.5 (Claude Code) | [Исходная версия](implementations/claude-sonnet-5-5/initial) | [Играть](https://iron-ai-rts-model-bench.web.app/games/claude-sonnet-5-5/index.html) | [Журналы](https://iron-ai-rts-model-bench.web.app/journals/claude-sonnet-5-5/index.html) |
| Claude Opus 5.5 (Claude Code) | [Исходная версия](implementations/claude-opus-5-5/initial) | [Играть](https://iron-ai-rts-model-bench.web.app/games/claude-opus-5-5/index.html) | [Журналы](https://iron-ai-rts-model-bench.web.app/journals/claude-opus-5-5/index.html) |

## Содержимое

- [Входные материалы](inputs/) включают точные копии брифа, макета, промпта и тестовой аудиозаписи. [Контрольные суммы](inputs/SHA256.json)
- [Результаты](results/) включают метрики первого прогона и доработок, протокол, результаты браузерных проверок и происхождение исходников. [Машиночитаемый отчёт](results/report.json)
- [Публичные журналы](public/journals/) включают текстовые экспорты, CLI, повторные прогоны и подсессии. Публичные копии скрывают учётные данные, личные адреса и двоичные вложения. Приватные выгрузки, базы и образы VM хранятся в исходном архиве эксперимента.
- [Готовый статический сайт](public/) соответствует публикации Firebase. В инструкциях отдельных проектов описан запуск их серверных компонентов.

## Локальный просмотр сайта

```bash
python3 -m http.server 8080 --bind 127.0.0.1 --directory public
```

Откройте http://127.0.0.1:8080/. Игры на статическом сайте принимают текстовые команды. Доступность голосового ввода и озвучки указана на странице каждой игры.

Локализованные страницы можно пересобрать командой `python3 localization/render.py public` после установки зависимостей из [localization/requirements.txt](localization/requirements.txt).
