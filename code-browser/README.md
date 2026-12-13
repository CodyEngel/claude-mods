# code-browser

A [Claude Code](https://claude.com/claude-code) mod that adds a pane for reading the project like a lightweight IDE: a file tree, syntax-highlighted source, and click-to-definition, beside the conversation.

## Install

```
/plugin install code-browser --marketplace CodyEngel/claude-mods
```

## Use

Open the pane with `/browse`.

- Click a class to open its file, or a variable or function to go to where it is declared. Imports are followed for Kotlin/Java, JS/TS and Python.
- Click a declaration to list its usages.
- Go back and forward with `[` and `]`.
- An outline lists the open file's declarations.
- The go-to field takes files, symbols and `path:line`.

Navigation is heuristic (a lexer plus `git grep`), not a language server, so it can miss or mismatch a symbol.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `autoOpen` | `false` | Opens the code browser when a session starts, instead of waiting for `/browse`. |
| `columns` | `130` | How wide the pane asks to be when docked beside the conversation. |

Set them with `/plugin configure code-browser@claude-mods`.

## License

[GPL-3.0-only](https://github.com/CodyEngel/claude-mods/blob/main/LICENSE)
