import { Rpc } from "@opencode/plugin/rpc"
import { z } from "zod"

export const pluginID = "opencode-clockify-plugin"
export const aliasPattern = /^[a-z][a-z0-9-]{1,23}$/
export const aliasHint = "Use 2–24 lowercase letters, numbers, or hyphens, starting with a letter."
export const regions = ["global", "EU", "USA", "UK", "AU"] as const
export type Region = (typeof regions)[number]

const alias = z.string().regex(aliasPattern, aliasHint)
const name = z.string().regex(/^clockify_[a-z][a-z0-9-]{1,23}_[a-f0-9]{12}$/)
const region = z.enum(regions)
const account = z.strictObject({ alias, name, region, enabled: z.boolean() })
export type Account = z.infer<typeof account>
export const accountList = z.array(account)

const empty = z.strictObject({})
const accountName = z.strictObject({ name })
const errors = { account_error: empty }

export const ClockifyAccounts = Rpc.define({
  id: pluginID,
  methods: {
    list: {
      input: empty,
      output: z.strictObject({ accounts: z.array(account.extend({ identity: z.string().optional() })) }),
    },
    add: { input: z.strictObject({ alias, region }), output: account, errors },
    enable: { input: accountName.extend({ enabled: z.boolean() }), output: empty, errors },
    remove: { input: accountName, output: empty, errors },
    verify: {
      input: accountName.extend({ key: z.string().min(1).max(512).regex(/^[\x21-\x7e]+$/) }),
      output: z.strictObject({ id: z.string(), label: z.string() }),
      errors,
    },
    refresh: { input: empty, output: empty },
  },
  events: { changed: { schema: empty } },
})
