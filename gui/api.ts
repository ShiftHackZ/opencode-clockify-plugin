export interface Integration {
  methods: { id: string; type: string }[];
  connections: { id: string; type: string }[];
}

export function localApi(ctx: WindowContext) {
  const server = ctx.GetService("Server");
  function local() {
    if (!ctx.GetService("Servers").Endpoint("local")?.sameMachine)
      throw new Error("Account management requires the local OpenCode server.");
    return { server: "local" };
  }

  async function rpc<T>(method: string, input: object = {}): Promise<T> {
    const result = await server
      .RpcAsync<{ output?: T; type?: string; message?: string }>(
        ctx.id,
        method,
        input,
        local(),
      )
      .catch(() => {
        throw new Error(`Could not run ${method}.`);
      });
    if (!result.ok || result.json?.output === undefined)
      throw new Error(
        result.json?.type === "account_error" && result.json.message
          ? result.json.message
          : `Could not run ${method}.`,
      );
    return result.json.output;
  }

  async function request<T = void>(
    method: HttpMethod,
    path: string,
    body?: object,
  ): Promise<T> {
    const result = await server.RequestAsync<{ data: T }>(
      method,
      path,
      body,
      local(),
    );
    // Never include a credential request or a callback URL in an error.
    if (!result.ok)
      throw new Error(`OpenCode request failed (${result.status}).`);
    return result.json?.data as T;
  }

  const integration = (id: string) =>
    `/api/integration/${server.EncodeUri(id)}`;
  async function signOut(id: string) {
    const { connections } = await request<Integration>("GET", integration(id));
    for (const connection of connections) {
      if (connection.type === "credential")
        await request(
          "DELETE",
          `/api/credential/${server.EncodeUri(connection.id)}`,
        );
    }
    await rpc("refresh");
  }
  return { rpc, request, integration, signOut };
}
