# opencode-agent-handoff

GUI-плагин для **OpenCode Desktop**: автоматически определяет установленные на сервере текущей сессии CLI-агенты (`claude`, `codex`, `agy`, `gemini`, `qwen`, `aider` + кастомные из `options.agents`), открывает выбранного во вкладке встроенного терминала в папке сессии и передаёт ему редактируемый контекст сессии.

Работает как с локальными сессиями, так и при подключении OpenCode Desktop по SSH (агент и проверка `PATH` выполняются на сервере, где открыта сессия).

## Установка на компьютере с Desktop

Скачайте [ZIP плагина](https://github.com/iBoundless/opencode-agent-handoff/releases/latest/download/opencode-agent-handoff.zip) и распакуйте в `%APPDATA%\rune-opencode\plugins` на Windows или `~/.config/opencode/plugins/` на Linux и macOS. Внутри должна появиться папка `agent-handoff` с файлом `plugin.toml`.

Для установки на Windows можно выполнить в PowerShell:

```powershell
$plugins = "$env:APPDATA\rune-opencode\plugins"
$zip = "$env:TEMP\opencode-agent-handoff.zip"
New-Item -ItemType Directory -Force $plugins | Out-Null
Invoke-WebRequest "https://github.com/iBoundless/opencode-agent-handoff/releases/latest/download/opencode-agent-handoff.zip" -OutFile $zip -ErrorAction Stop
Expand-Archive $zip -DestinationPath $plugins -Force
```

На Linux и macOS:

```bash
mkdir -p ~/.config/opencode/plugins
curl -fsSL -o /tmp/opencode-agent-handoff.zip https://github.com/iBoundless/opencode-agent-handoff/releases/latest/download/opencode-agent-handoff.zip
unzip -o /tmp/opencode-agent-handoff.zip -d ~/.config/opencode/plugins
```

Откройте Desktop заново, включите «Agent Handoff» в «Настройки > Расширения > Плагины» и разрешите возможности `terminal` (открыть вкладку терминала) и `server-write` (проверить `PATH` и создать терминал на сервере сессии). На сервере устанавливать ничего не нужно: агенты и проверка `PATH` и так выполняются на машине, где открыта сессия. Обновление: распакуйте новый ZIP поверх, Desktop попросит подтвердить изменённый плагин. Удаление: отключите плагин и удалите папку `agent-handoff` с клиента.

Подключать плагин через `plugins` в `opencode.json` сервера не нужно: при работе по SSH Desktop запрашивает GUI-плагины у сервера, а сервер OpenCode 2.5.1 отдаёт только старые CommonJS-бандлы и формат `plugin.toml` не передаёт.

## Использование

1. Откройте сессию в OpenCode Desktop.
2. Введите `/handoff` в поле ввода или выберите **«Передать сессию CLI-агенту»** (`Hand off session to CLI agent`) в палитре команд.
3. Выберите один из найденных на машине агентов (результат определения кэшируется на 60 секунд).
4. Проверьте и при необходимости отредактируйте предпросмотр промпта, затем нажмите **«Запустить»** (или **«Без контекста»**).

## Настройка опций

При установке из ZIP используется встроенный список агентов. Опции из `opencode.json` плагин получает только тогда, когда подключён записью в `plugins`, а при работе по SSH это требует сервера, который отдаёт GUI-плагины в формате `plugin.toml` (сервер 2.5.1 этого не умеет). Формат записи:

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
