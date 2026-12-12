// Minimal Source RCON client (the protocol Factorio's --rcon-bind speaks).
import net from "node:net";

const SERVERDATA_AUTH = 3;
const SERVERDATA_AUTH_RESPONSE = 2;
const SERVERDATA_EXECCOMMAND = 2;

export class RconError extends Error {}

type Pending = {
  id: number;
  // Auth replies may be preceded by an empty RESPONSE_VALUE packet; wait for the AUTH_RESPONSE itself.
  authOnly?: boolean;
  resolve: (body: string) => void;
  reject: (err: Error) => void;
}

export class RconClient {
  private socket: net.Socket | null = null;
  private buffer = Buffer.alloc(0);
  private nextId = 1;
  private pending: Pending | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly host: string;
  readonly port: number;
  readonly password: string;
  private readonly timeoutMs: number;

  constructor(host: string, port: number, password: string, timeoutMs = 60_000) {
    this.host = host;
    this.port = port;
    this.password = password;
    this.timeoutMs = timeoutMs;
  }

  async connect(): Promise<void> {
    this.close();
    const socket = await new Promise<net.Socket>((resolve, reject) => {
      const s = net.createConnection({ host: this.host, port: this.port });
      s.once("connect", () => resolve(s));
      s.once("error", reject);
    });
    socket.setNoDelay(true);
    socket.on("data", (chunk: Buffer) => this.onData(chunk));
    socket.on("error", (err) => this.fail(err));
    socket.on("close", () => this.fail(new RconError("RCON connection closed")));
    this.socket = socket;
    this.buffer = Buffer.alloc(0);

    const authId = this.send(SERVERDATA_AUTH, this.password);
    await new Promise<void>((resolve, reject) => {
      this.pending = {
        id: authId,
        authOnly: true,
        resolve: () => resolve(),
        reject,
      };
    }).catch((err) => {
      this.close();
      throw err;
    });
  }

  close(): void {
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.destroy();
      this.socket = null;
    }
  }

  // Commands are serialized: Factorio answers each with exactly one packet, in order.
  execute(command: string): Promise<string> {
    const run = async () => {
      if (!this.socket) await this.connect();
      try {
        return await this.executeOnce(command);
      } catch (err) {
        if (err instanceof RconError || (err as NodeJS.ErrnoException).code) {
          await this.connect();
          return this.executeOnce(command);
        }
        throw err;
      }
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private executeOnce(command: string): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const id = this.send(SERVERDATA_EXECCOMMAND, command);
      const timer = setTimeout(() => {
        this.pending = null;
        this.close();
        reject(new RconError("RCON command timed out"));
      }, this.timeoutMs);
      this.pending = {
        id,
        resolve: (body) => {
          clearTimeout(timer);
          resolve(body);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      };
    });
  }

  private send(type: number, body: string): number {
    if (!this.socket) throw new RconError("RCON not connected");
    const id = this.nextId;
    this.nextId = (this.nextId % 0x7fffffff) + 1;
    const payload = Buffer.from(body, "utf8");
    const packet = Buffer.alloc(14 + payload.length);
    packet.writeInt32LE(10 + payload.length, 0);
    packet.writeInt32LE(id, 4);
    packet.writeInt32LE(type, 8);
    payload.copy(packet, 12);
    this.socket.write(packet);
    return id;
  }

  private onData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 4) {
      const length = this.buffer.readInt32LE(0);
      if (this.buffer.length < 4 + length) return;
      const id = this.buffer.readInt32LE(4);
      const type = this.buffer.readInt32LE(8);
      const body = this.buffer.subarray(12, 4 + length - 2).toString("utf8");
      this.buffer = this.buffer.subarray(4 + length);
      this.onPacket(id, type, body);
    }
  }

  private onPacket(id: number, type: number, body: string): void {
    const pending = this.pending;
    if (!pending) return;
    if (type === SERVERDATA_AUTH_RESPONSE && id === -1) {
      this.pending = null;
      pending.reject(new RconError("RCON authentication failed (wrong password?)"));
      return;
    }
    if (id !== pending.id) return;
    if (pending.authOnly && type !== SERVERDATA_AUTH_RESPONSE) return;
    this.pending = null;
    pending.resolve(body);
  }

  private fail(err: Error): void {
    this.socket = null;
    const pending = this.pending;
    this.pending = null;
    pending?.reject(err instanceof RconError ? err : new RconError(err.message));
  }
}
