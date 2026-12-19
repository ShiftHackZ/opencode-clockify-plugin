import plugin from "@opencode/plugin";
import ui from "@opencode/ui";
import { localApi } from "./api";
import { signInDialog } from "./sign-in";

interface Account {
  name: string;
  alias: string;
  enabled: boolean;
  region: string;
  identity?: string;
}

const labels = {
  connected: "Connected",
  disabled: "Disabled",
  failed: "Connection failed",
  needs_auth: "API key required",
  pending: "Connecting…",
};
interface Mcp {
  name: string;
  status: { status: keyof typeof labels };
}

const regions = ["global", "EU", "USA", "UK", "AU"].map((value) => ({
  value,
  label: value === "global" ? "Global" : value,
}));
const page = "clockify-accounts";
const aliasHint =
  "Use 2–24 lowercase letters, numbers, or hyphens, starting with a letter.";

export default plugin.defineWindow((ctx) => {
  const server = ctx.GetService("Server");
  const app = ctx.GetService("App");
  const changed = ctx.CreateSignal();
  const alias = ctx.CreateEditor();
  const { rpc, request, signOut } = localApi(ctx);
  const signIn = signInDialog(ctx, refresh);
  let accounts: Account[] | undefined;
  let connections: Mcp[] = [];
  let region = "global";
  let isBusy = false,
    isLoading = false;
  let error = "",
    loadError = "";
  let revision = 0;

  const listMcp = () => request<Mcp[]>("GET", "/api/mcp");
  async function refresh() {
    const current = ++revision;
    isLoading = true;
    loadError = "";
    changed.Fire();
    try {
      const data = await rpc<{ accounts: Account[] }>("list");
      const servers = await listMcp();
      if (
        !Array.isArray(data.accounts) ||
        !Array.isArray(servers) ||
        servers.some((item) => !item?.status?.status)
      )
        throw new Error("Invalid account data");
      if (current !== revision) return;
      accounts = data.accounts;
      connections = servers;
    } catch {
      if (current === revision)
        loadError = "Could not load Clockify accounts. Refresh to try again.";
    } finally {
      if (current === revision) {
        isLoading = false;
        changed.Fire();
      }
    }
  }
  let isSettingsOpen = false;
  let pending: TaskHandle | undefined;
  function schedule() {
    if (!isSettingsOpen) return;
    if (pending) task.cancel(pending);
    pending = task.delay(0.25, () => {
      pending = undefined;
      if (isSettingsOpen && !isBusy) task.spawn(refresh);
    });
  }
  server.OnEvent("mcp.status.changed", { server: "local" }).Connect(schedule);
  server.OnEvent("credential.updated", { server: "local" }).Connect(schedule);
  server
    .OnEvent(`rpc.${ctx.id}.changed`, { server: "local" })
    .Connect(schedule);
  server.Connected.Connect(schedule);
  app.RouteChanged.Connect(({ settingsPage }) => {
    if (!isSettingsOpen || settingsPage === `${ctx.id}.${page}`) return;
    isSettingsOpen = false;
    if (pending) task.cancel(pending);
    pending = undefined;
    changed.Fire();
  });

  async function run(action: () => Promise<void>) {
    if (isBusy) return;
    isBusy = true;
    error = "";
    changed.Fire();
    try {
      await action();
    } catch (cause) {
      error = String(cause);
    } finally {
      isBusy = false;
      await refresh();
    }
  }

  function add() {
    const value = alias.Text().trim().toLowerCase();
    if (!/^[a-z][a-z0-9-]{1,23}$/.test(value)) {
      error = aliasHint;
      changed.Fire();
      return;
    }
    return run(async () => {
      const account = await rpc<Account>("add", { alias: value, region });
      signIn(account.alias, account.name);
      alias.SetText("");
    });
  }

  function row(account: Account) {
    const { name, enabled } = account;
    const mcp = connections.find((item) => item.name === name);
    const status = !enabled
      ? "disabled"
      : !account.identity
        ? "needs_auth"
        : (mcp?.status.status ?? "pending");
    async function manage() {
      const choice = await ctx.GetService("Menu").OpenAsync({
        anchorKey: name,
        align: "end",
        items: [
          {
            id: "sign-in",
            title: "Enter API key…",
            enabled: !account.identity,
          },
          { id: "sign-out", title: "Sign out", enabled: !!account.identity },
          { id: "toggle", title: enabled ? "Disable" : "Enable" },
          { id: "remove", title: "Remove…", danger: true },
        ],
      });
      if (choice === "sign-in" && !account.identity)
        signIn(account.alias, name);
      if (choice === "sign-out" && account.identity)
        await run(() => signOut(name));
      if (choice === "toggle")
        await run(() => rpc<void>("enable", { name, enabled: !enabled }));
      if (
        choice === "remove" &&
        (await ctx.GetService("Dialog").ConfirmAsync({
          title: `Remove ${account.alias}?`,
          body: "Remove this connection and its saved key from OpenCode.",
          confirmLabel: "Remove",
          destructive: true,
        }))
      )
        await run(async () => {
          await signOut(name);
          await rpc("remove", { name });
        });
    }
    return ui.settingsRow(
      {
        id: name,
        title: `${account.alias} · ${labels[status]}`,
        description: [
          account.identity,
          account.region === "global" ? "Global" : account.region,
          name,
        ]
          .filter(Boolean)
          .join(" · "),
      },
      ui.button({
        key: name,
        text: "Manage",
        label: `Manage ${account.alias}`,
        disabled: isBusy || isLoading,
        onPress: manage,
      }),
    );
  }

  ctx.AddSettingsPage({
    id: page,
    title: "Clockify",
    icon: `${ctx.id}:logo`,
    description:
      "Connect each Clockify account with its own API key and data region.",
    entries: [
      {
        id: "add",
        title: "Add a Clockify account",
        keywords: "clockify accounts api key time tracking",
      },
    ],
    renderActions: (view) =>
      view.Memo("refresh", changed.Version(), () =>
        ui.button({
          text: "Refresh",
          disabled: isBusy || isLoading,
          onPress: () => {
            error = "";
            return refresh();
          },
        }),
      ),
    render: (view) => {
      if (!isSettingsOpen) {
        isSettingsOpen = true;
        task.defer(() => {
          if (isSettingsOpen && !isBusy) return refresh();
        });
      }
      return view.Memo(
        "accounts",
        `${changed.Version()}:${alias.Version()}`,
        () =>
          ui.col({ w: "full", gap: 14 }, [
            ui.settingsList({ title: "Add an account" }, [
              ui.settingsRow(
                { id: "add", title: "Account alias", description: aliasHint },
                ui.field({
                  key: "alias",
                  editor: alias,
                  label: "Account alias",
                  placeholder: "e.g. work",
                  w: 180,
                  disabled: isBusy,
                  onSubmit: add,
                }),
              ),
              ui.settingsRow(
                {
                  id: "region",
                  title: "Data region",
                  description: "Select the region that issued your API key.",
                },
                ui.select({
                  value: region,
                  options: regions,
                  disabled: isBusy,
                  label: "Data region",
                  onChange: (event) => {
                    region = event.value ?? region;
                    changed.Fire();
                  },
                }),
              ),
              ui.settingsRow(
                {
                  id: "save",
                  title: "Save connection",
                  description: "You’ll be prompted for your API key.",
                },
                ui.button({
                  text: "Add account",
                  variant: "contrast",
                  disabled: isBusy || !alias.Text().trim(),
                  onPress: add,
                }),
              ),
            ]),
            (error || loadError) &&
              ui.text(error || loadError, {
                role: "alert",
                color: "status-danger",
                wrap: true,
              }),
            !accounts &&
              !loadError &&
              ui.text("Loading accounts…", { role: "status" }),
            accounts &&
              !loadError &&
              ui.settingsList(
                { title: "Connections" },
                accounts.length
                  ? accounts.map(row)
                  : [
                      ui.settingsRow({
                        id: "empty",
                        title: "No Clockify accounts added yet.",
                      }),
                    ],
              ),
            ui.text(
              "For example: “Using Clockify work, summarize my time last week.”",
              { size: 12, color: "text-weak", wrap: true },
            ),
          ]),
      );
    },
  });
  ctx.AddCommand({
    id: "accounts",
    title: "Clockify",
    keywords: "manage clockify accounts workspace time tracking mcp",
    run: () => ctx.GetService("Layout").OpenSettings(page),
  });
});
