# cache-meter

A [Claude Code](https://claude.com/claude-code) mod that adds a band above the prompt showing how long the prompt cache has left, how much of the context window is used, and a **Compact** button. An opt-in **Keep warm** toggle pings the cache before it expires while you are idle, and turns itself off after 8 idle hours.

## Install

```
/plugin install cache-meter --marketplace CodyEngel/claude-mods
```

## Use

The band shows as soon as a session starts. `/cache-meter` shows or hides it. A toast warns once when the cache is about to expire.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `cacheTtl` | `1h` | How long the API keeps this session's prompt cache after the last request (`1h` on subscription plans, `5m` on API keys or usage overage). |
| `warnMinutes` | `5` | Shows a toast once when the cache has this many minutes left. |
| `keepWarmCutoffHours` | `8` | Keep warm turns itself off once the session has had no turns for this long. |

Set them with `/plugin configure cache-meter@claude-mods`.

## License

[GPL-3.0-only](https://github.com/CodyEngel/claude-mods/blob/main/LICENSE)
