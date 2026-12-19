import ui from "@opencode/ui";
import { localApi } from "./api";

export function signInDialog(ctx: WindowContext, onDone: () => void) {
  const dialog = ctx.GetService("Dialog");
  const { request, rpc } = localApi(ctx);
  const key = ctx.CreateEditor();
  key.SetText("");
  const changed = ctx.CreateSignal();
  let alias = "",
    name = "",
    error = "";
  let isBusy = false;
  let generation = 0;
  function clear() {
    generation++;
    key.SetText("");
    error = "";
    isBusy = false;
    changed.Fire();
  }
  async function submit() {
    const value = key.Text().trim();
    if (isBusy || !value) return;
    const account = name;
    const token = generation;
    isBusy = true;
    error = "";
    changed.Fire();
    let isVerifying = true;
    try {
      const identity = await rpc<{ id: string; label: string }>("verify", {
        name: account,
        key: value,
      });
      if (token !== generation) return;
      if (!dialog.IsOpen("key")) return clear();
      isVerifying = false;
      const credential = await request<{ id: string }>(
        "POST",
        "/api/credential",
        {
          integrationID: account,
          label: identity.label,
          value: {
            type: "key",
            key: value,
            metadata: { clockifyUserID: identity.id },
          },
          activate: true,
        },
      );
      const { accounts } = await rpc<{ accounts: { name: string }[] }>("list");
      if (!accounts.some((item) => item.name === account)) {
        await request(
          "DELETE",
          `/api/credential/${ctx.GetService("Server").EncodeUri(credential.id)}`,
        );
        if (token === generation)
          error = "This account was removed in another window.";
        return;
      }
      await rpc("refresh");
      if (token === generation) {
        key.SetText("");
        if (dialog.IsOpen("key")) dialog.Close();
      }
      onDone();
    } catch (cause) {
      if (token === generation)
        error = isVerifying
          ? String(cause)
          : "Could not save or activate the Clockify key. Close this dialog and refresh to check the connection.";
    } finally {
      if (token === generation && !dialog.IsOpen("key")) clear();
      if (token === generation) {
        isBusy = false;
        changed.Fire();
      }
    }
  }
  ctx.AddDialog({
    id: "key",
    onDismiss: clear,
    render: (view) =>
      view.Memo("key", `${changed.Version()}:${key.Version()}`, () =>
        ui.col({ w: "full", gap: 12 }, [
          ui.dialogHeader({
            title: `Connect Clockify: ${alias}`,
            description:
              "Generate a key in Clockify under Preferences → Advanced → Manage API keys.",
          }),
          ui.col({ w: "full", px: 20, pb: 20, gap: 12 }, [
            ui.field({
              key: "api-key",
              editor: key,
              secure: true,
              label: "Clockify API key",
              placeholder: "API key",
              disabled: isBusy,
              onSubmit: submit,
            }),
            error &&
              ui.text(error, {
                role: "alert",
                color: "status-danger",
                wrap: true,
              }),
            ui.button({
              text: isBusy ? "Verifying…" : "Connect",
              variant: "contrast",
              disabled: isBusy || !key.Text().trim(),
              onPress: submit,
            }),
          ]),
        ]),
      ),
  });
  return (label: string, id: string) => {
    clear();
    name = id;
    alias = label;
    dialog.Open("key");
  };
}
