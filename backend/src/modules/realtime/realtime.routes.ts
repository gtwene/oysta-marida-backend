import { Router, type Response } from "express";
import { authenticate, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import { registerSseClient } from "./realtime.service.js";

export const realtimeRouter: Router = Router();

realtimeRouter.get("/stream", authenticate, (req: AuthenticatedRequest, res: Response) => {
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");

  if (typeof res.flushHeaders === "function") {
    res.flushHeaders();
  }

  const unsubscribe = registerSseClient(req.auth!.userId, res);

  res.write(
    `event: connected\ndata: ${JSON.stringify({ connectedAt: new Date().toISOString() })}\n\n`,
  );

  const heartbeat = setInterval(() => {
    try {
      res.write(": ping\n\n");
    } catch {
      clearInterval(heartbeat);
      unsubscribe();
    }
  }, 25_000);

  if (typeof heartbeat.unref === "function") {
    heartbeat.unref();
  }

  req.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
});
