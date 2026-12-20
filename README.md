# opencode-agent-handoff

GUI-плагин для **OpenCode Desktop**: автоматически определяет установленные на сервере текущей сессии CLI-агенты (`claude`, `codex`, `agy`, `gemini`, `qwen`, `aider` + кастомные из `options.agents`), открывает выбранного во вкладке встроенного терминала в папке сессии и передаёт ему редактируемый контекст сессии.

Работает как с локальными сессиями, так и при подключении OpenCode Desktop по SSH (агент и проверка `PATH` выполняются на сервере, где открыта сессия).

## Установка

### Вариант 1. Из GitHub в `opencode.json`

Добавьте плагин в глобальный `~/.config/opencode/opencode.json` (на машине, где запущен OpenCode Desktop):

```json
{
  "plugins": [
    "agent-handoff@git+https://github.com/iBoundless/opencode-agent-handoff.git"
  ]
}
```

### Вариант 2. Локально

Склонируйте репозиторий в папку автозагрузки `~/.opencode/plugins/agent-handoff` или укажите путь к папке в `plugins` вашего `opencode.json`. Сборка не нужна: плагин в формате OpenCode Desktop (контракт 1.22) лежит в `gui/` (`gui/plugin.toml` + `gui/init.ts`), хост загружает исходники напрямую.

При подключении OpenCode Desktop по SSH плагин указывается в `opencode.json` на компьютере с Desktop: GUI-плагины загружает клиент, а не удалённый сервер.

### Разрешения

Плагин запрашивает возможности `terminal` (открыть вкладку терминала и выбрать её) и `server-write` (запустить проверку `PATH` и создать терминал на сервере сессии). Подтвердите их в Desktop при первом включении плагина.

## Использование

1. Откройте сессию в OpenCode Desktop.
2. Введите `/handoff` в поле ввода или выберите **«Передать сессию CLI-агенту»** (`Hand off session to CLI agent`) в палитре команд.
3. Выберите один из найденных на машине агентов (результат определения кэшируется на 60 секунд).
4. Проверьте и при необходимости отредактируйте предпросмотр промпта, затем нажмите **«Запустить»** (или **«Без контекста»**).

## Настройка опций

В `opencode.json` можно передать дополнительные опции:

```jsonc
{
  "plugins": [
    {
      "package": "agent-handoff@git+https://github.com/iBoundless/opencode-agent-handoff.git",
      "options": {
        // Дополнительные или переопределённые CLI-агенты
        "agents": [
          { "id": "my-agent", "title": "My Agent", "bin": "my-agent", "promptFlag": "--prompt" }
        ]
      }
    }
  ]
}
```

## Разработка

```bash
npm install
npm run typecheck
npm test
```

## Лицензия

[MIT](LICENSE)
