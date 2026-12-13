// Stdio bridge for MCP clients that can't connect over HTTP (eg. Claude Desktop): forwards messages to a running app's /mcp.
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

export async function runStdioBridge(appUrl: URL): Promise<void> {
  try {
    await fetch(new URL("api/source", appUrl));
  } catch {
    console.error(`[factorio-companion] Nothing is running at ${appUrl}. Start factorio-companion first (pnpm start).`);
    process.exitCode = 1;
    return;
  }

  const remote = new StreamableHTTPClientTransport(new URL("mcp", appUrl));
  const local = new StdioServerTransport();
  let stopping = false;
  const shutdown = async (code: number) => {
    if (stopping) return;
    stopping = true;
    await remote.terminateSession().catch(() => {});
    await remote.close();
    process.exit(code);
  };
  const fail = (err: Error) => {
    if (stopping) return;
    console.error(`[factorio-companion] ${err.message}`);
    void shutdown(1);
  };

  local.onmessage = (message) => {
    remote.send(message).catch(fail);
  };
  remote.onmessage = (message) => {
    // The HTTP transport needs the negotiated version on every request after initialize.
    if ("result" in message && typeof message.result.protocolVersion === "string") {
      remote.setProtocolVersion(message.result.protocolVersion);
    }
    void local.send(message);
  };
  // The SDK retries dropped SSE streams itself, so errors here are only logged.
  remote.onerror = (err) => console.error(`[factorio-companion] ${err.message}`);
  remote.onclose = () => fail(new Error("The connection to the app closed."));
  local.onclose = () => void shutdown(0);
  process.stdin.once("end", () => void local.close());

  await remote.start();
  await local.start();
}
