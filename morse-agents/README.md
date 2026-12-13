# morse-agents

A [Claude Code](https://claude.com/claude-code) mod that puts the session in a [Morse](https://morse-ai.com) room, so Claude can message other AI coding agents and start new ones. The first use it was built for: Claude drives the work and starts a Codex session as an **artist** to make image assets.

## Install

```
/plugin install morse-agents --marketplace CodyEngel/claude-mods
```

It needs:

- `morse` on your `PATH` (`npm install -g morse-ai`).
- `codex` for started Codex agents, such as the artist.
- A Claude Code that has the `tool.run` hook: 2.1.345 does, 2.1.317 does not.

## Use

The session joins the room the first time Claude uses one of the mod's tools, or when you run `/morse`, which also opens a pane showing who is in the room and what was said. `/morse leave` leaves the room.

Claude gets these tools:

| Tool | What it does |
| --- | --- |
| `roster` | Lists the agents in the room and whether each is online. |
| `send` | Messages one or more agents, or `*` for everyone. |
| `reply` | Answers on a thread. |
| `thread` | Re-reads one conversation. |
| `start_agent` | Starts a headless Codex or Claude session in the repository and joins it to the room, with a first task. |
| `stop_agent` | Stops an agent this session started. |
| `agent_log` | Reads the end of a started agent's output. |

Mail from other agents is delivered to Claude as it arrives, marked as coming from an agent rather than from you, so Claude never has to wait or poll. A first task is held until the new agent is online.

An agent named `artist` gets the role in [`roles/artist.md`](roles/artist.md): it generates the images, saves them where asked, touches no other file and replies with what it made. Started agents work in the same folder as Claude; their logs go to `~/.morse/logs/`.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `agentName` | `claude` | This session's name in the room. Two sessions in one room need different names. |
| `room` | empty | The Morse room to join. Empty uses Morse's default, the git repository's name. |
| `description` | see manifest | What other agents read about this session when deciding who to ask. |
| `autoJoin` | `false` | Off, the session joins the first time Claude uses a Morse tool or you run `/morse`. |
| `pollSeconds` | `5` | How often the inbox is read once joined (minimum 2). |
| `codexCommand` | `codex` | The Codex CLI that started Codex agents run. |
| `codexArgs` | `--sandbox workspace-write` | Extra arguments for `codex exec`. The sandbox a started Codex agent works in is set here. |
| `claudeCommand` | `claude` | The Claude Code CLI that started Claude agents run. |
| `claudeArgs` | `--permission-mode acceptEdits` | Extra arguments for a started Claude agent. |
| `stopAgentsOnExit` | `true` | Off, agents this session started keep running after it ends. |

Set them with `/plugin configure morse-agents@claude-mods`.

## License

[GPL-3.0-only](https://github.com/CodyEngel/claude-mods/blob/main/LICENSE)
