import type { GatewayFrame } from "@openclaw-office/protocol-schema";

export type GatewayStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "error"
  | "auth_failed"
  | "unreachable"
  | "rate_limited";

export type GatewayClientOptions = {
  url: string;
  token?: string;
  /** For OpenClaw connect.client.instanceId (recommended for presence dedupe). */
  instanceId?: string;
  clientId?: string;
  displayName?: string;
  platform?: string;
  mode?: string;
  scopes?: string[];
  minProtocol?: number;
  maxProtocol?: number;
};

type Listener = (payload: unknown) => void;

interface PendingRequest {
  resolve: (res: GatewayFrame) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30000;
const RECONNECT_FACTOR = 2;
const RECONNECT_MAX_ATTEMPTS = 5;
const HANDSHAKE_TIMEOUT_MS = 15000;
const DEFAULT_REQUEST_TIMEOUT_MS = 30000;

let counter = 0;
function nextId(): string {
  return `oc_${++counter}_${Date.now()}`;
}

function isRateLimitedError(msg: string) {
  return /rate.limit|too many|429/i.test(msg);
}

/**
 * Environment-agnostic OpenClaw Gateway client.
 * - Browser: uses global WebSocket
 * - Node: inject ws implementation via setWebSocketImpl
 */
export class OpenClawGatewayClient {
  private ws: WebSocket | null = null;
  private pending = new Map<string, PendingRequest>();
  private eventListeners = new Map<string, Set<Listener>>();
  private statusListeners = new Set<(s: GatewayStatus) => void>();
  private _status: GatewayStatus = "disconnected";

  private connectReject: ((err: Error) => void) | null = null;
  private connectSettled = false;

  private autoReconnect = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private intentionalClose = false;

  private opts: Required<Omit<GatewayClientOptions, "token">> & { token: string };

  constructor(options: GatewayClientOptions) {
    this.opts = {
      url: options.url,
      token: options.token ?? "",
      instanceId: options.instanceId ?? `openclaw-office-${Date.now()}`,
      clientId: options.clientId ?? "openclaw-office",
      displayName: options.displayName ?? "OpenClaw Office",
      platform: options.platform ?? "web",
      mode: options.mode ?? "backend",
      scopes: options.scopes ?? ["operator.read", "operator.write"],
      minProtocol: options.minProtocol ?? 3,
      maxProtocol: options.maxProtocol ?? 3,
    };
  }

  get status(): GatewayStatus {
    return this._status;
  }

  private setStatus(s: GatewayStatus) {
    this._status = s;
    this.statusListeners.forEach((fn) => fn(s));
  }

  onStatus(fn: (s: GatewayStatus) => void): () => void {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  on(event: string, fn: Listener): () => void {
    if (!this.eventListeners.has(event)) {
      this.eventListeners.set(event, new Set());
    }
    this.eventListeners.get(event)!.add(fn);
    return () => this.eventListeners.get(event)?.delete(fn);
  }

  onAny(fn: (frame: GatewayFrame) => void): () => void {
    return this.on("*", fn as unknown as Listener);
  }

  connect(): Promise<GatewayFrame> {
    this.autoReconnect = true;
    this.reconnectAttempt = 0;
    this.intentionalClose = false;
    return this.connectOnce();
  }

  private connectOnce(): Promise<GatewayFrame> {
    return new Promise((resolve, reject) => {
      if (this.ws) {
        this.ws.close();
        this.ws = null;
      }

      this.setStatus("connecting");
      this.connectSettled = false;
      this.connectReject = reject;

      const ws = new WebSocket(this.opts.url);
      this.ws = ws;

      ws.onopen = () => {
        // Wait for connect.challenge event from server
      };

      ws.onmessage = (ev: MessageEvent) => {
        let frame: GatewayFrame;
        try {
          frame = JSON.parse(typeof ev.data === "string" ? ev.data : "{}");
        } catch {
          return;
        }
        this.handleFrame(frame, (res) => {
          if (!this.connectSettled) {
            this.connectSettled = true;
            this.connectReject = null;
            this.reconnectAttempt = 0;
            resolve(res);
          }
        });
      };

      ws.onerror = () => {
        if (this._status !== "auth_failed" && this._status !== "unreachable" && this._status !== "rate_limited") {
          this.setStatus("error");
        }
        this.rejectConnect(new Error("WebSocket connection error"));
      };

      ws.onclose = () => {
        const wasConnected = this._status === "connected";
        if (this._status !== "auth_failed" && this._status !== "unreachable" && this._status !== "rate_limited") {
          this.setStatus("disconnected");
        }
        this.rejectConnect(new Error("Connection closed before handshake"));
        this.clearPending();

        if (!this.intentionalClose && this.autoReconnect) {
          this.scheduleReconnect(wasConnected);
        }
      };
    });
  }

  private scheduleReconnect(wasConnected: boolean) {
    if (this.reconnectTimer) return;

    if (wasConnected) this.reconnectAttempt = 0;

    if (this.reconnectAttempt >= RECONNECT_MAX_ATTEMPTS) {
      this.autoReconnect = false;
      this.setStatus("unreachable");
      return;
    }

    const delay = Math.min(RECONNECT_BASE_MS * Math.pow(RECONNECT_FACTOR, this.reconnectAttempt), RECONNECT_MAX_MS);
    this.reconnectAttempt++;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.autoReconnect || this.intentionalClose) return;
      this.connectOnce().catch(() => {
        // handled by onclose
      });
    }, delay);
  }

  private rejectConnect(err: Error) {
    if (!this.connectSettled) {
      this.connectSettled = true;
      this.connectReject?.(err);
      this.connectReject = null;
    }
  }

  private clearPending() {
    for (const [id, p] of this.pending) {
      p.reject(new Error("Connection closed"));
      clearTimeout(p.timer);
      this.pending.delete(id);
    }
  }

  private handleFrame(frame: GatewayFrame, onConnected?: (res: GatewayFrame) => void) {
    if (frame.type === "event") {
      if ((frame as any).event === "connect.challenge") {
        this.sendConnectHandshake();
        return;
      }
      const ev = (frame as any).event;
      if (ev) {
        this.eventListeners.get(ev)?.forEach((fn) => fn((frame as any).payload));
      }
      this.eventListeners.get("*")?.forEach((fn) => fn(frame));
      return;
    }

    if (frame.type === "res" && (frame as any).id) {
      const pending = this.pending.get((frame as any).id);
      if (pending) {
        clearTimeout(pending.timer);
        this.pending.delete((frame as any).id);

        if ((frame as any).ok) {
          if ((frame as any).payload?.type === "hello-ok") {
            this.setStatus("connected");
            onConnected?.(frame);
          }
          pending.resolve(frame);
        } else {
          pending.reject(new Error((frame as any).error?.message ?? "Request failed"));
        }
        return;
      }

      if ((frame as any).ok && (frame as any).payload?.type === "hello-ok") {
        this.setStatus("connected");
        onConnected?.(frame);
        return;
      }

      // Secondary final response for long-running requests: emit internal event
      this.eventListeners.get("__final_res__")?.forEach((fn) => fn(frame));
    }
  }

  private sendConnectHandshake() {
    const id = nextId();
    const frame: GatewayFrame = {
      type: "req",
      id,
      method: "connect",
      params: {
        minProtocol: this.opts.minProtocol,
        maxProtocol: this.opts.maxProtocol,
        client: {
          id: this.opts.clientId,
          displayName: this.opts.displayName,
          version: "0.1.0",
          platform: this.opts.platform,
          mode: this.opts.mode,
          instanceId: this.opts.instanceId,
        },
        auth: this.opts.token ? { token: this.opts.token } : undefined,
        role: "operator",
        scopes: this.opts.scopes,
        locale: "en-US",
      },
    } as any;

    const timer = setTimeout(() => {
      this.pending.delete(id);
      this.setStatus("error");
      this.rejectConnect(new Error("Handshake timeout (15s)"));
    }, HANDSHAKE_TIMEOUT_MS);

    this.pending.set(id, {
      resolve: () => {},
      reject: (err) => {
        this.autoReconnect = false;
        const msg = err.message ?? "";
        this.setStatus(isRateLimitedError(msg) ? "rate_limited" : "auth_failed");
        this.rejectConnect(err);
      },
      timer,
    });

    this.ws?.send(JSON.stringify(frame));
  }

  async request(method: string, params?: Record<string, unknown>, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS): Promise<GatewayFrame> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("Not connected");
    }
    const id = nextId();

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timeout: ${method}`));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      const frame: GatewayFrame = { type: "req", id, method, params } as any;
      this.ws!.send(JSON.stringify(frame));
    });
  }

  onFinalResponse(fn: (frame: GatewayFrame) => void): () => void {
    return this.on("__final_res__", fn as unknown as Listener);
  }

  disconnect() {
    this.intentionalClose = true;
    this.autoReconnect = false;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.connectSettled = true;
    this.connectReject = null;

    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.clearPending();
    this.setStatus("disconnected");
  }
}
