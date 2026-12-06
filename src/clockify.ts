import { z } from "zod"
import type { Region } from "./rpc.js"

export const endpoint = "https://api.clockify.me/mcp-server/mcp"
const apiHosts: Record<Region, string> = {
  global: "api.clockify.me",
  EU: "euc1.clockify.me",
  USA: "use2.clockify.me",
  UK: "euw2.clockify.me",
  AU: "apse2.clockify.me",
}

const profile = z.object({
  id: z.string().min(1),
  email: z.string().nullish(),
  name: z.string().nullish(),
})

export async function verifyKey(region: Region, key: string, signal: AbortSignal) {
  const response = await fetch(`https://${apiHosts[region]}/api/v1/user`, {
    headers: { "x-api-key": key, accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  })
  if (response.status === 401 || response.status === 403) return undefined
  if (!response.ok) throw new Error("Clockify profile unavailable")
  const user = profile.parse(await response.json())
  return { id: user.id, label: user.email || user.name || user.id }
}
