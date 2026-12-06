import {
  Command,
  Plugin,
  SettingsPage,
  usePlugin,
  type Context,
} from "@opencode/plugin/gui";
import { createResource, createSignal, For, onCleanup, Show } from "solid-js";
import {
  aliasHint,
  aliasPattern,
  ClockifyAccounts,
  regions,
  type Account,
  type Region,
} from "./rpc.js";
import logo from "./clockify.svg?raw";

const title = "Clockify";
const settingsID = "clockify-accounts";
const regionOptions = regions.map((value) => ({
  value,
  label: value === "global" ? "Global" : value,
}));
const statusLabels = {
  connected: "Connected",
  disabled: "Disabled",
  failed: "Connection failed",
  needs_auth: "API key required",
  pending: "Connecting…",
};

async function loadView(ctx: Context) {
  const [{ accounts }, { data }] = await Promise.all([
    ctx.client.rpc(ClockifyAccounts).list({}),
    ctx.client.mcp.list(),
  ]);
  return {
    accounts,
    statuses: new Map(data.map(({ name, status }) => [name, status.status])),
  };
}

const viewCache = new WeakMap<Context, Awaited<ReturnType<typeof loadView>>>();

function ClockifySettings() {
  const ctx = usePlugin();
  const ui = ctx.ui;
  const rpc = () => ctx.client.rpc(ClockifyAccounts);
  const [alias, setAlias] = createSignal("");
  const [region, setRegion] = createSignal<Region>("global");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const [view, { refetch }] = createResource(
    async () => {
      const result = await loadView(ctx);
      viewCache.set(ctx, result);
      return result;
    },
    { initialValue: viewCache.get(ctx) },
  );

  const events = new AbortController();
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleRefresh = () => {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined;
      void refetch();
    }, 250);
  };
  const unsubscribe = rpc().events.on("changed", scheduleRefresh);
  onCleanup(() => {
    unsubscribe();
    events.abort();
    if (refreshTimer) clearTimeout(refreshTimer);
  });
  void (async () => {
    for await (const event of ctx.client.event.subscribe({
      types: ["mcp.status.changed"],
      signal: events.signal,
    })) {
      if (event.type === "mcp.status.changed") scheduleRefresh();
    }
  })().catch(() => {
    /* Manual refresh remains available. */
  });

  async function run(action: () => Promise<void>, failure: string) {
    if (busy()) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      const detail =
        cause &&
        typeof cause === "object" &&
        "type" in cause &&
        cause.type === "account_error" &&
        "message" in cause &&
        typeof cause.message === "string"
          ? ` ${cause.message}`
          : "";
      setError(`${failure}${detail}`);
    } finally {
      void refetch();
      setBusy(false);
    }
  }

  function add() {
    const value = alias().trim().toLowerCase();
    if (!aliasPattern.test(value)) {
      setError(aliasHint);
      return;
    }
    void run(async () => {
      const account = await rpc().add({ alias: value, region: region() });
      setAlias("");
      signIn(account);
    }, "Could not add the Clockify account.");
  }

  function signIn(account: Account) {
    ctx.dialogs.open((dialog) => (
      <KeyDialog
        account={account}
        onDone={() => {
          dialog.close();
          void refetch();
        }}
      />
    ));
  }

  async function signOut(account: Account) {
    const client = ctx.client;
    const { data } = await client.integration.get({
      integrationID: account.name,
    });
    await Promise.all(
      data.connections.flatMap((connection) =>
        connection.type === "credential"
          ? [client.credential.remove({ credentialID: connection.id })]
          : [],
      ),
    );
    await rpc().refresh({});
  }

  async function remove(account: Account) {
    if (
      !(await ctx.dialogs.confirm({
        title: `Remove ${account.alias}?`,
        description: "Remove this connection and its saved key from OpenCode.",
        confirm: "Remove",
        danger: true,
      }))
    )
      return;
    await run(async () => {
      await signOut(account);
      await rpc().remove({ name: account.name });
    }, "Could not remove the Clockify account.");
  }

  return (
    <ui.SettingsLayout
      title={title}
      description="Connect each Clockify account with its own API key and data region."
      actions={<ui.Button onClick={() => void refetch()}>Refresh</ui.Button>}
    >
      <ui.SettingsSection title="Add an account">
        <ui.SettingsRow id="add" title="Account alias" description={aliasHint}>
          <ui.TextInput
            label="Account alias"
            placeholder="e.g. work"
            value={alias()}
            onInput={setAlias}
            onSubmit={add}
            disabled={busy()}
          />
        </ui.SettingsRow>
        <ui.SettingsRow
          title="Data region"
          description="Select the region that issued your API key."
        >
          <ui.Select
            label="Data region"
            options={regionOptions}
            value={region()}
            onChange={setRegion}
            disabled={busy()}
          />
        </ui.SettingsRow>
        <ui.SettingsRow
          title="Save connection"
          description="You’ll be prompted for your API key."
        >
          <ui.Button
            variant="contrast"
            onClick={add}
            disabled={busy() || !alias().trim()}
          >
            Add account
          </ui.Button>
        </ui.SettingsRow>
      </ui.SettingsSection>
      <Show when={error() || view.error}>
        <p role="alert">
          {error() || "Could not load Clockify accounts. Refresh to try again."}
        </p>
      </Show>
      <Show when={!view.error && view()}>
        {(data) => (
          <ui.SettingsSection
            title="Connections"
            footer="For example: “Using Clockify work, summarize my time last week.”"
          >
            <Show when={!data().accounts.length}>
              <p>No Clockify accounts added yet.</p>
            </Show>
            <For each={data().accounts}>
              {(account) => {
                const status = () =>
                  !account.enabled
                    ? "disabled"
                    : !account.identity
                      ? "needs_auth"
                      : (data().statuses.get(account.name) ?? "pending");
                return (
                  <ui.SettingsRow
                    title={`${account.alias} · ${statusLabels[status()]}`}
                    description={[
                      account.identity,
                      account.region === "global" ? "Global" : account.region,
                      account.name,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  >
                    <ui.Menu
                      label={`Manage ${account.alias}`}
                      disabled={busy()}
                      items={[
                        {
                          label: "Enter API key…",
                          disabled: !!account.identity,
                          onSelect: () => signIn(account),
                        },
                        {
                          label: "Sign out",
                          disabled: !account.identity,
                          onSelect: () =>
                            void run(
                              () => signOut(account),
                              "Could not sign out of Clockify.",
                            ),
                        },
                        {
                          label: account.enabled ? "Disable" : "Enable",
                          onSelect: () =>
                            void run(async () => {
                              await rpc().enable({
                                name: account.name,
                                enabled: !account.enabled,
                              });
                            }, "Could not change the account’s availability."),
                        },
                        {
                          label: "Remove…",
                          onSelect: () => void remove(account),
                        },
                      ]}
                    />
                  </ui.SettingsRow>
                );
              }}
            </For>
          </ui.SettingsSection>
        )}
      </Show>
    </ui.SettingsLayout>
  );
}

function KeyDialog(props: { account: Account; onDone: () => void }) {
  const ctx = usePlugin();
  const ui = ctx.ui;
  const [key, setKey] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const controller = new AbortController();
  onCleanup(() => controller.abort());

  async function submit() {
    const value = key().trim();
    if (!value || busy()) return;
    setBusy(true);
    setError("");
    const client = ctx.client;
    const rpc = client.rpc(ClockifyAccounts);
    const name = props.account.name;
    try {
      const identity = await rpc.verify(
        { name, key: value },
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      const credential = await client.credential.create({
        integrationID: name,
        label: identity.label,
        value: {
          type: "key",
          key: value,
          metadata: { clockifyUserID: identity.id },
        },
        activate: true,
      });
      const { accounts } = await rpc.list({});
      if (!accounts.some((account) => account.name === name)) {
        await client.credential.remove({ credentialID: credential.id });
        setError("This account was removed in another window.");
        return;
      }
      await rpc.refresh({});
      setKey("");
      props.onDone();
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (
        cause &&
        typeof cause === "object" &&
        "type" in cause &&
        cause.type === "account_error" &&
        "message" in cause &&
        typeof cause.message === "string"
      ) {
        setError(cause.message);
      } else {
        setError(
          "Could not save or activate the Clockify key. Close this dialog and refresh to check the connection.",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <ui.Dialog
      title={`Connect Clockify: ${props.account.alias}`}
      description="Generate a key in Clockify under Preferences → Advanced → Manage API keys."
    >
      <ui.TextInput
        label="API key"
        type="password"
        value={key()}
        onInput={setKey}
        onSubmit={() => void submit()}
        disabled={busy()}
        autofocus
      />
      <ui.Button
        variant="contrast"
        onClick={() => void submit()}
        busy={busy()}
        disabled={!key().trim()}
      >
        Verify and connect
      </ui.Button>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
    </ui.Dialog>
  );
}

export default Plugin.define({
  icons: { logo },
  setup(ctx) {
    ctx.add(SettingsPage, {
      id: settingsID,
      icon: ctx.icons.logo,
      title,
      entries: [
        {
          id: "add",
          title: "Add a Clockify account",
          keywords: "clockify accounts api key time tracking",
        },
      ],
      render: () => <ClockifySettings />,
    });
    ctx.add(Command, {
      id: "accounts",
      title,
      keywords: "manage clockify accounts workspace time tracking mcp",
      run: () => ctx.layout.settings(settingsID),
    });
  },
});
