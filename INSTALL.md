# Install

The GUI bundle is already built (`dist/gui-experimental.cjs`). Do **not** run
`vite build` just to install.

## 1. Extract

```bash
# npm-style tarball: extracts as package/
mkdir -p /opt/opencode-rooms
tar -xzf opencode-rooms-0.6.15.tgz --strip-components=1 -C /opt/opencode-rooms

# or the zip, which already has the opencode-rooms/ folder
unzip opencode-rooms-0.6.15-runtime.zip -d /opt
```

Put the extracted directory somewhere stable, for example:

```text
/opt/opencode-rooms
```

## 2. Add to OpenCode

Edit `~/.config/opencode/opencode.jsonc` and point `package` at the extracted
directory:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/opt/opencode-rooms",
      "options": {
        "root": "/root/.local/share/opencode/rooms",
        "maxBytes": 536870912,
        "freeFloorBytes": 1073741824,
        "maxRooms": 24,
        "maxMessages": 1000,
        "maxPromptBytes": 16384
      }
    }
  ]
}
```

That is the complete server install. There is no separate `npm install` step
for normal use; the OpenCode host provides `@opencode/plugin`.

## 3. Reload

OpenCode reloads config live. If the plugin was already loaded, reload the
window/app.

- **OpenCode Desktop**: a floating `Rooms` button appears bottom-right, plus a
  titlebar fallback. Use it to edit bot name, role, model, agent, prompt and
  read-only.
- **OpenCode web/TUI**: call `room_web({})` to get the local web-console URL.
  It has a live **Chat** timeline, **Tasks** board, **Bots** editor, plan
  Approve/Reject buttons, member liveness, reply quotes and Codex-style dots;
  default `http://127.0.0.1:43125/`, or an ephemeral fallback port.
  The URL includes a `?token=...`; without it the API returns 401.
  For remote access use a tunnel:

  ```bash
  cloudflared tunnel --url http://127.0.0.1:<port>
  # open the returned https://*.trycloudflare.com URL with ?token=... appended
  ```

## Optional checks

```bash
cd /opt/opencode-rooms
npm install       # only for tests/development
npm test
npm run check
```

Runtime state is capped at 512 MB by default with a 1 GB free-space floor.
