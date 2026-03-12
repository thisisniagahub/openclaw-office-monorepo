// Minimal shared types aligned with OpenClaw Gateway protocol docs.
// Source: https://docs.openclaw.ai/gateway/protocol

export type GatewayFrameType = "req" | "res" | "event";

export type GatewayReqFrame = {
  type: "req";
  id: string;
  method: string;
  params?: Record<string, unknown>;
};

export type GatewayResFrame = {
  type: "res";
  id: string;
  ok: boolean;
  payload?: any;
  error?: {
    message?: string;
    details?: any;
  };
};

export type GatewayEventFrame = {
  type: "event";
  event: string;
  payload?: any;
  seq?: number;
  stateVersion?: number;
};

export type GatewayFrame = GatewayReqFrame | GatewayResFrame | GatewayEventFrame;

export type GatewayConnectHelloOk = {
  type: "hello-ok";
  protocol: number;
  policy?: {
    tickIntervalMs?: number;
  };
  auth?: {
    deviceToken?: string;
    role?: string;
    scopes?: string[];
  };
};
