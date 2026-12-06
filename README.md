# OpenCode Clockify Plugin

Use Clockify reports and timers from OpenCode Desktop. Each account has its
own alias, API key, region, and tool namespace. The plugin connects to
[Clockify’s official hosted MCP server](https://clockify.me/help/integrations-and-add-ons/use-clockify-mcp-server-to-connect-to-ai-agent)
at `https://api.clockify.me/mcp-server/mcp`.

## Quick install

For OpenCode Desktop V2, install the plugin from [npm](https://www.npmjs.com/package/@morozinc/opencode-clockify-plugin):

```sh
opencode plugin add @morozinc/opencode-clockify-plugin
```

## Build from source

Requires OpenCode Desktop V2 and Node.js 20.19+ or 22.12+. The plugin was
built against OpenCode 2.4.3 and uses its experimental Desktop plugin API.

```sh
cd opencode-clockify-plugin
npm ci
npm run build
```

Append this directory’s absolute path to `plugins` in your global OpenCode
config (`~/.config/opencode/opencode.json(c)` or its XDG equivalent):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/absolute/path/to/opencode-clockify-plugin"],
}
```

## Usage

1. Select OpenCode Desktop’s own server. Open **Settings > Clockify** or choose
   **Clockify** from the command palette.
2. Enter an alias and pick the account’s Clockify data region. Get the API key
   from **Clockify > Preferences > Advanced > Manage API keys**. The plugin
   checks the key against the regional profile API before saving it.
3. Use the alias in chat: “Using Clockify work, summarize my time last week.”

![Clockify settings with the account alias and data region selector](docs/screenshots/add-account.png)

OpenCode keeps the API key in its credential store. **Disable** hides the tools
and keeps the key. **Sign out** clears the key. **Remove** also deletes the alias.
You can revoke keys in Clockify.

The plugin asks for approval before write tools run. If a timer or other write
times out, check Clockify before retrying.

## License and credits

[MIT License](LICENSE). Developed by [Moroz Inc.](https://moroz.cc).

Logo from [Simple Icons](https://simpleicons.org/).

This project is not affiliated with OpenCode or Anomaly.
