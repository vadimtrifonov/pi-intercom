# Pi Intercom

Pi Intercom is a [Pi](https://pi.dev) extension for agents that message each other through [Rex](https://www.superlogical.com/rex) or [Herdr TUI](https://herdr.dev/tui/).
It shows messages from other agents as their own items in the transcript and lets each agent message the others.

## Install

```bash
pi install git:github.com/vadimtrifonov/pi-intercom
```

## How it works

An agent message is text in an envelope that names its sender:

```text
<intercom from="reviewer">The review is done.</intercom>
```

Rex or Herdr TUI types the message into the recipient's terminal.
Input that starts with `<intercom from="<sender>">` becomes a custom message with `customType: "intercom"` instead of a user message.
The message starts a turn when the agent is idle and steers the current turn when it is busy.
A message that arrives while you have unsent text in the editor leaves that text as it is.
A message that is still waiting when you abort the turn, or restore the queued messages to the editor, goes into the transcript without starting a turn.

In a Rex or Herdr TUI pane, the extension adds the `intercom` tool, which takes a recipient and a message.
The tool reports that the message was submitted, not that the agent read it.

| | Rex | Herdr TUI |
|---|---|---|
| Recipient | A pane's label or ID in any session on the same Rex server | An agent's name or pane ID |
| Sender | The pane's six-character ID, then its label when no other pane has that label | The agent's name, or its pane ID when it has no name |
| Refused | A label or ID that several panes match, a pane that does not run Pi, a Pi that waits for its user at a dialog | A pane without an agent |

## Limits

- A message sent to a busy agent does not appear among Pi's pending messages; it appears in the transcript when the agent takes it.
- A message that arrives while Pi compacts the session on `/compact`, or summarizes a branch on `/tree`, goes into the transcript without starting a turn.

## Development

```bash
mise install    # Node
mise deps       # npm packages
mise run check  # type check and run tests
```
