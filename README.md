# claude-mods

Mods for [Claude Code](https://claude.com/claude-code): plugins of function hooks that add panes, bands, toasts and hooks to the terminal and the desktop Code tab.

## Mods

| Mod | What it does |
| --- | --- |
| [cache-meter](cache-meter) | A band above the prompt showing time left on the prompt cache, how much of the context window is used, a **Compact** button, and an opt-in **Keep warm** toggle that pings the cache before it expires while you're idle (stops after 8 idle hours). |
| [code-browser](code-browser) | A pane for reading the project like a lightweight IDE: a file tree, syntax-highlighted source, and click-to-definition. Click a class to open its file, a variable or function to go to where it is declared (following Kotlin/Java, JS/TS and Python imports), click a declaration to list its usages. Back and forward (`[` `]`), an outline of the open file, and a go-to field for files, symbols and `path:line`. Open it with `/browse`. Navigation is heuristic (lexer + `git grep`), not a language server. |
| [pr-monitor](pr-monitor) | A pane listing the repository's open pull requests. Tick the ones to watch to see checks, review state and which other watched branches they conflict with. Mark any **Auto-merge when green** and it merges them one at a time, least-conflicting first, and asks Claude to resolve conflicts (in a temporary worktree, merging rather than rebasing, keeping out of files other watched PRs touch) once nothing else is about to land. |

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
