# claude-mods

Mods for [Claude Code](https://claude.com/claude-code): plugins of function hooks that add panes, bands, toasts and hooks to the terminal and the desktop Code tab.

## Mods

| Mod | What it does |
| --- | --- |
| [cache-meter](cache-meter) | A band above the prompt showing time left on the prompt cache, how much of the context window is used, a **Compact** button, and an opt-in **Keep warm** toggle that pings the cache before it expires while you're idle (stops after 8 idle hours). |
| [code-browser](code-browser) | A pane for reading the project like a lightweight IDE: a file tree, syntax-highlighted source, and click-to-definition. Click a class to open its file, a variable or function to go to where it is declared (following Kotlin/Java, JS/TS and Python imports), click a declaration to list its usages. Back and forward (`[` `]`), an outline of the open file, and a go-to field for files, symbols and `path:line`. Open it with `/browse`. Navigation is heuristic (lexer + `git grep`), not a language server. |
| [pr-monitor](pr-monitor) | A pane listing the repository's open pull requests. Tick the ones to watch to see checks, review state and which other watched branches they conflict with. Mark any **Auto-merge when green** and it merges them one at a time, least-conflicting first, and asks Claude to resolve conflicts (in a temporary worktree, merging rather than rebasing, keeping out of files other watched PRs touch) once nothing else is about to land. |
| [morse-agents](morse-agents) | Puts the session in a [Morse](https://morse-ai.com) room. Claude gets tools to message other agents and to start new ones as headless sessions (a Codex **artist** for image assets, with a role the mod ships), and their replies are delivered to Claude as they arrive, so it never parks in a wait. `/morse` joins the room and opens a pane of who is there and what was said. Needs `morse` on your PATH (`npm install -g morse-ai`) and a Claude Code that has the `tool.run` hook (2.1.345 does, 2.1.317 does not). |

## Installing a mod

At the prompt of a terminal session, with the mod's name from the table above:

```
/plugin install morse-agents --marketplace CodyEngel/claude-mods
```

Answer `y` to add the marketplace, then pick a scope. From a shell:

```bash
claude plugin install morse-agents --marketplace CodyEngel/claude-mods
```

In the desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `CodyEngel/claude-mods`, then **Add plugin**.

`morse-agents` needs [`morse`](https://morse-ai.com) on your `PATH`, and `codex` for the artist. `pr-monitor` needs `gh`.

## Using a mod

```bash
claude --plugin-dir ./cache-meter
```

Each mod's settings live in its `.claude-plugin/plugin.json` under `userConfig`.

## Developing

```bash
claude plugin validate ./cache-meter
claude plugin test ./cache-meter
```

The plugin API is early access and may change between Claude Code releases.

## License

[GPL-3.0](LICENSE)
