# pr-monitor

A [Claude Code](https://claude.com/claude-code) mod that adds a pane listing the repository's open pull requests. It shows checks and review state for the ones you watch, merges the ones you mark once they are green, and asks Claude to resolve merge conflicts in an order that avoids creating new ones.

## Install

```
/plugin install pr-monitor --marketplace CodyEngel/claude-mods
```

It needs the GitHub CLI, `gh`, installed and signed in.

## Use

The pane opens when a session starts in a repository with open pull requests; `/pr-monitor` opens it at any time.

- Tick the pull requests to watch. Each shows its checks, its review state and which other watched branches it conflicts with.
- Mark any **Auto-merge when green**. They merge one at a time, least-conflicting first.
- When a marked pull request conflicts and nothing else is about to land, Claude is asked to resolve it: in a temporary worktree, merging rather than rebasing, and keeping out of files other watched pull requests touch.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `mergeMethod` | `squash` | How auto-merge merges a pull request. |
| `pollSeconds` | `60` | How often pull request state is read from GitHub (minimum 20). |
| `autoOpen` | `true` | Opens the monitor when a session starts in a repository with open pull requests. |
| `maxResolveAttempts` | `2` | Automatic resolution attempts per pull request before it is handed back to you. |

Set them with `/plugin configure pr-monitor@claude-mods`.

## License

[GPL-3.0-only](https://github.com/CodyEngel/claude-mods/blob/main/LICENSE)
