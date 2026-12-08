# Concierge GitHub Action

Call any [Concierge](https://conciergetickets.net) tool, or update a ticket, from a GitHub Actions workflow. Zero dependencies; runs on the runner's Node.

## Examples

Reply to a ticket and close it when a fix ships (ticket ID taken from the PR body, e.g. `Concierge-Ticket: <id>`):

```yaml
on:
  pull_request:
    types: [closed]

jobs:
  notify:
    if: github.event.pull_request.merged
    runs-on: ubuntu-latest
    steps:
      - id: ticket
        run: echo "id=$(grep -oP 'Concierge-Ticket:\s*\K[0-9a-f-]{36}' <<< "$BODY")" >> "$GITHUB_OUTPUT"
        env:
          BODY: ${{ github.event.pull_request.body }}
      - if: steps.ticket.outputs.id
        uses: conciergetickets/concierge-github-action@v0
        with:
          guild-id: ${{ vars.CONCIERGE_GUILD_ID }}
          mcp-key: ${{ secrets.CONCIERGE_MCP_KEY }}
          tool: reply_to_ticket
          arguments: |
            {"ticketId": "${{ steps.ticket.outputs.id }}", "message": "A fix for this just shipped: ${{ github.event.pull_request.html_url }}", "internal": false}
```

Tag a ticket through the REST API (no MCP key needed):

```yaml
- uses: conciergetickets/concierge-github-action@v0
  with:
    guild-id: ${{ vars.CONCIERGE_GUILD_ID }}
    api-key: ${{ secrets.CONCIERGE_API_KEY }}
    ticket-id: ${{ inputs.ticket }}
    update: '{"tags": ["fixed-in-${{ github.ref_name }}"]}'
```

Post a release announcement and use the result:

```yaml
- id: announce
  uses: conciergetickets/concierge-github-action@v0
  with:
    guild-id: ${{ vars.CONCIERGE_GUILD_ID }}
    mcp-key: ${{ secrets.CONCIERGE_MCP_KEY }}
    tool: send_channel_message
    arguments: '{"channelId": "123456789012345678", "content": "${{ github.event.release.name }} is out"}'
- run: echo '${{ steps.announce.outputs.result }}'
```

Check each tool's exact arguments in [TOOLS.md](https://github.com/conciergetickets/concierge-openapi/blob/main/TOOLS.md).

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `guild-id` | yes | Discord server ID |
| `tool` | one of `tool` / `ticket-id` | Tool to call over MCP (208 available) |
| `arguments` | | JSON object of tool arguments (default `{}`) |
| `mcp-key` | with `tool` | Dashboard → panel → MCP / AI agents |
| `ticket-id` | one of `tool` / `ticket-id` | Ticket to PATCH via `/api/v1/ext/{guildId}/tickets/{id}` |
| `update` | | JSON object of ticket fields, e.g. `{"status":"CLOSED"}` |
| `api-key` | with `ticket-id` | REST key `conc_...`, Dashboard → Settings → API Keys |
| `base-url` | | Default `https://api.conciergetickets.net` |

**Output:** `result`, the JSON returned by the tool or the updated ticket.

Keep keys in repository **secrets**; the action also masks them in logs. 429 and 5xx responses are retried up to 3 times, honouring `Retry-After`. A failed call or a tool result with `isError` fails the step.

## Development

```sh
node test.mjs   # runs index.mjs against a local mock API
```

## License

MIT
