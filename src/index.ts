import { randomBytes } from "node:crypto"
import { Plugin } from "@opencode/plugin"
import { endpoint, verifyKey } from "./clockify.js"
import { accountList, ClockifyAccounts, pluginID, type Account } from "./rpc.js"

const storageKey = "accounts"
const readTools = new Set([
  "get_current_user_profile", "get_current_time", "get_current_timer",
  "get_summary_report", "get_detailed_report", "list_clients", "list_users",
  "list_projects", "list_tasks", "list_tags",
])

type AccountState = {
  accounts: Account[]
  queue: Promise<void>
  registries: Set<(inventoryChanged: boolean) => Promise<void>>
}

const stateKey = Symbol.for(`${pluginID}.accounts.v1`)
const host = globalThis as typeof globalThis & { [stateKey]?: AccountState }
const state = host[stateKey] ??= { accounts: [], queue: Promise.resolve(), registries: new Set() }

function serialize<T>(work: () => Promise<T>): Promise<T> {
  const result = state.queue.then(work)
  state.queue = result.then(() => undefined, () => undefined)
  return result
}

async function reconcile(inventoryChanged: boolean) {
  const active = [...state.registries]
  const results = await Promise.allSettled(active.map((reload) => reload(inventoryChanged)))
  if (results.some((result, index) => result.status === "rejected" && state.registries.has(active[index]))) {
    throw new Error("Could not refresh all Clockify connections. Use /reload to retry.")
  }
}

export default Plugin.define({
  id: pluginID,
  setup(ctx) {
    return serialize(async () => {
      state.accounts = accountList.parse((await ctx.storage.get(storageKey)) ?? [])
      let credentials = new Map<string, { key: string; label: string }>()

      await ctx.integration.transform((editor) => {
        for (const { name, alias } of state.accounts) {
          editor.update(name, (integration) => { integration.name = `Clockify: ${alias}` })
          editor.method.update({ integrationID: name, method: { type: "key", label: "Clockify API key" } })
        }
      })

      async function loadCredentials() {
        const next = new Map<string, { key: string; label: string }>()
        await Promise.all(state.accounts.map(async ({ name }) => {
          const connection = await ctx.integration.connection.active(name)
          if (connection?.type !== "credential") return
          const value = await ctx.integration.connection.resolve(connection)
          if (value?.type === "key" && typeof value.metadata?.clockifyUserID === "string") {
            next.set(name, { key: value.key, label: connection.label })
          }
        }))
        credentials = next
      }

      await loadCredentials()
      await ctx.mcp.transform((editor) => {
        for (const { name, region, enabled } of state.accounts) {
          const credential = credentials.get(name)
          if (!credential) continue
          editor.set(name, {
            type: "remote",
            url: endpoint,
            protocol: "legacy",
            oauth: false,
            headers: {
              "x-api-key": credential.key,
              ...(region === "global" ? {} : { region }),
            },
            disabled: !enabled,
          })
        }
      })

      await ctx.permission.hook("evaluate", (event) => {
        const account = state.accounts.find(({ name }) => event.action.startsWith(`${name}_`))
        if (!account || readTools.has(event.action.slice(account.name.length + 1))) return
        event.effect = "ask"
        event.message = `Approve this Clockify action for ${account.alias}.`
      })

      await ctx.session.hook("context", (event) => {
        const accounts = state.accounts.filter(({ enabled, name }) => enabled && credentials.has(name))
        if (!accounts.length) return
        event.system.push({
          type: "text",
          text: [
            "Clockify accounts are independent. Select the named account and workspace for each operation.",
            ...accounts.map(({ alias, name, region }) => `- ${alias} (${region}): ${name}`),
            "If more than one Clockify account is available and the intended account is ambiguous, ask before calling a tool. Report an unavailable account instead of falling back to another.",
            "Keep report date ranges bounded. Change Clockify data only when the user explicitly requests the change. If a write times out, check whether it took effect before retrying.",
          ].join("\n"),
        })
      })

      async function reload(inventoryChanged: boolean) {
        if (inventoryChanged) await ctx.integration.reload()
        await loadCredentials()
        await ctx.mcp.reload()
      }

      const registration = await ctx.rpc.register(ClockifyAccounts, {
        list: async () => ({
          accounts: state.accounts.map((account) => {
            const credential = credentials.get(account.name)
            return credential ? { ...account, identity: credential.label } : account
          }),
        }),
        add: ({ alias, region }, rpc) => serialize(async () => {
          if (state.accounts.some((account) => account.alias === alias)) {
            return rpc.error("account_error", `The alias "${alias}" already exists.`, {})
          }
          const account = { alias, region, name: `clockify_${alias}_${randomBytes(6).toString("hex")}`, enabled: true }
          await save([...state.accounts, account], true)
          return account
        }),
        enable: ({ name, enabled }, rpc) => serialize(async () => {
          if (!state.accounts.some((account) => account.name === name)) {
            return rpc.error("account_error", "This account was removed in another window.", {})
          }
          await save(state.accounts.map((account) => account.name === name ? { ...account, enabled } : account), false)
          return {}
        }),
        remove: ({ name }, rpc) => serialize(async () => {
          if (await ctx.integration.connection.active(name)) {
            return rpc.error("account_error", "Sign out before removing this account.", {})
          }
          await save(state.accounts.filter((account) => account.name !== name), true)
          return {}
        }),
        verify: async ({ name, key }, rpc) => {
          const account = state.accounts.find((account) => account.name === name)
          if (!account) return rpc.error("account_error", "This account no longer exists.", {})
          try {
            const identity = await verifyKey(account.region, key, rpc.signal)
            return identity ?? rpc.error("account_error", "Clockify rejected the API key. Check the key and data region.", {})
          } catch {
            return rpc.error("account_error", "Could not verify the API key with Clockify. Try again.", {})
          }
        },
        refresh: () => serialize(async () => {
          await reconcile(false)
          await notify()
          return {}
        }),
      })

      async function notify() {
        await registration.events.emit("changed", {}).catch(() => undefined)
      }

      async function save(next: Account[], inventoryChanged: boolean) {
        await ctx.storage.set(storageKey, next)
        state.accounts = next
        try {
          await reconcile(inventoryChanged)
        } finally {
          await notify()
        }
      }

      const events = new AbortController()
      state.registries.add(reload)
      // Each location updates its own credential snapshot after external changes.
      void (async () => {
        for await (const event of ctx.event.subscribe({ types: ["credential.updated", "credential.switched"], signal: events.signal })) {
          if (!state.accounts.some(({ name }) => name === event.data.integrationID)) continue
          await serialize(async () => {
            if (!events.signal.aborted) await reload(false)
          }).catch(() => undefined)
        }
      })().catch(() => undefined)

      return () => {
        events.abort()
        state.registries.delete(reload)
      }
    })
  },
})
