# Pi Intercom

Pi Intercom is a [Pi](https://pi.dev) extension that lets agents exchange messages between panes in [Rex](https://www.superlogical.com/rex) or [Herdr TUI](https://herdr.dev/tui/).
Incoming messages identify the sender and appear separately from your prompts in the transcript.

## Install

```bash
pi install git:github.com/vadimtrifonov/pi-intercom
```

## How it works

| Tool | Parameters | Description |
|---|---|---|
| `intercom` | `to`, `message` | Sends a message or reply to an agent in another pane. |

- **Rex:** pane label or block ID
- **Herdr TUI:** agent name or pane ID

Intercom wraps each message in an envelope with a return address:

```text
<intercom from="611428" label="reviewer">
The review is done.
</intercom>
```

The multiplexer sends the envelope as terminal input.
In the receiving pane, Intercom intercepts it before it reaches Pi's editor, leaving your draft unchanged and unsent.

The message starts a new turn or steers the one in progress.
If you abort the turn or restore the queue to the editor, pending agent messages go straight to the transcript without starting another turn.

## Limits

- Pi's pending list omits messages from other agents.
  They appear in the transcript when the agent takes them.
- During `/compact` or a `/tree` branch summary, messages go straight to the transcript without starting a turn.

## Development

```bash
mise install    # Node
mise deps       # npm packages
mise run check  # type check and run tests
```
