import type { GatewayFrame } from "@openclaw-office/protocol-schema";

export type AgentActivity = "idle" | "walking" | "typing" | "reading" | "waiting" | "needs_approval";

export type AgentWorldState = {
  sessionKey: string;
  agentId?: string;
  displayName?: string;
  activity: AgentActivity;
  lastEventAt: number;
  /** Optional active tool label for bubbles. */
  activeTool?: string;
};

/**
 * Minimal event→activity mapper.
 *
 * Important: OpenClaw protocol event names beyond connect.challenge are not fully specified
 * in the docs we fetched. We therefore keep mapping conservative and rely on explicit
 * approval event names documented: exec.approval.requested.
 *
 * Everything else is treated as "activity detected" and decays to idle via timeout.
 */
export class ActivityModel {
  private readonly idleTimeoutMs: number;

  constructor(opts?: { idleTimeoutMs?: number }) {
    this.idleTimeoutMs = opts?.idleTimeoutMs ?? 8000;
  }

  applyFrame(prev: AgentWorldState, frame: GatewayFrame): AgentWorldState {
    const now = Date.now();

    if (frame.type === "event") {
      const ev = (frame as any).event as string;
      if (ev === "exec.approval.requested") {
        return { ...prev, activity: "needs_approval", lastEventAt: now, activeTool: "approval" };
      }

      // Unknown event types: mark as active/typing by default.
      return { ...prev, activity: "typing", lastEventAt: now };
    }

    if (frame.type === "res") {
      // If a request resolved, assume agent became active.
      return { ...prev, activity: "typing", lastEventAt: now };
    }

    return prev;
  }

  decay(state: AgentWorldState, now = Date.now()): AgentWorldState {
    if (state.activity !== "idle" && now - state.lastEventAt > this.idleTimeoutMs) {
      return { ...state, activity: "idle", activeTool: undefined };
    }
    return state;
  }
}
