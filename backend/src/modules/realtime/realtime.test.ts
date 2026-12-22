import { EventEmitter } from "node:events";
import type { NextFunction, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import {
  broadcastRealtimeEvent,
  classifyMutationTopics,
  getConnectedClientCount,
  realtimeMutationBroadcastMiddleware,
  registerSseClient,
} from "./realtime.service.js";

function createMockResponse(statusCode = 200) {
  const emitter = new EventEmitter();
  const chunks: string[] = [];
  const res = {
    statusCode,
    write: vi.fn((chunk: string) => {
      chunks.push(chunk);
      return true;
    }),
    on: emitter.on.bind(emitter),
    emitFinish: () => emitter.emit("finish"),
  };
  return { res: res as unknown as Response, writeSpy: res.write, chunks, emitFinish: res.emitFinish };
}

describe("Realtime SSE broker & mutation broadcast middleware", () => {
  it("classifies mutation API paths into the right realtime topics", () => {
    expect(classifyMutationTopics("/api/v1/receipts")).toContain("inventory");
    expect(classifyMutationTopics("/api/v1/receipts")).toContain("dashboard");
    expect(classifyMutationTopics("/api/v1/recipes/abc/price")).toContain("margins");
    expect(classifyMutationTopics("/api/v1/sales")).toContain("sales");
    expect(classifyMutationTopics("/api/v1/finance/payments")).toContain("finance");
    expect(classifyMutationTopics("/api/v1/approvals/123/decide")).toContain("exceptions");
    expect(classifyMutationTopics("/api/v1/admin/sidebar-config")).toContain("sidebar");
    expect(classifyMutationTopics("/api/v1/admin/users")).toContain("admin");
  });

  it("delivers SSE update frames to connected clients and cleans up on unsubscribe", () => {
    const before = getConnectedClientCount();
    const clientA = createMockResponse();
    const clientB = createMockResponse();
    const unsubA = registerSseClient("user-a", clientA.res);
    const unsubB = registerSseClient("user-b", clientB.res);

    expect(getConnectedClientCount()).toBe(before + 2);

    broadcastRealtimeEvent({
      id: "evt-1",
      type: "DATA_CHANGED",
      topics: ["inventory", "dashboard"],
      path: "/api/v1/receipts",
      method: "POST",
      actorId: "user-a",
      timestamp: "2026-12-22T12:00:00.000Z",
    });

    expect(clientA.writeSpy).toHaveBeenCalledTimes(1);
    expect(clientB.writeSpy).toHaveBeenCalledTimes(1);
    expect(clientA.chunks[0]).toContain("event: update\n");
    expect(clientA.chunks[0]).toContain('"topics":["inventory","dashboard"]');

    unsubA();
    expect(getConnectedClientCount()).toBe(before + 1);

    broadcastRealtimeEvent({
      id: "evt-2",
      type: "DATA_CHANGED",
      topics: ["finance"],
      path: "/api/v1/finance/invoices",
      method: "POST",
      actorId: "user-b",
      timestamp: "2026-12-22T12:01:00.000Z",
    });

    expect(clientA.writeSpy).toHaveBeenCalledTimes(1);
    expect(clientB.writeSpy).toHaveBeenCalledTimes(2);

    unsubB();
    expect(getConnectedClientCount()).toBe(before);
  });

  it("broadcasts on 2xx API mutations and skips GET, 4xx, and auth token endpoints", () => {
    const listener = createMockResponse();
    const unsub = registerSseClient("observer", listener.res);
    const next = vi.fn() as unknown as NextFunction;

    // 2xx POST mutation -> should broadcast
    const okRes = createMockResponse(201);
    realtimeMutationBroadcastMiddleware(
      { method: "POST", originalUrl: "/api/v1/receipts?dryRun=false", auth: { userId: "u-1" } } as unknown as Request,
      okRes.res,
      next,
    );
    okRes.emitFinish();
    expect(listener.writeSpy).toHaveBeenCalledTimes(1);

    // GET request -> skip
    const getRes = createMockResponse(200);
    realtimeMutationBroadcastMiddleware(
      { method: "GET", originalUrl: "/api/v1/reports/my-analytics" } as unknown as Request,
      getRes.res,
      next,
    );
    getRes.emitFinish();
    expect(listener.writeSpy).toHaveBeenCalledTimes(1);

    // 400 error mutation -> skip
    const errRes = createMockResponse(400);
    realtimeMutationBroadcastMiddleware(
      { method: "POST", originalUrl: "/api/v1/receipts" } as unknown as Request,
      errRes.res,
      next,
    );
    errRes.emitFinish();
    expect(listener.writeSpy).toHaveBeenCalledTimes(1);

    // Auth extend -> skip
    const authRes = createMockResponse(200);
    realtimeMutationBroadcastMiddleware(
      { method: "POST", originalUrl: "/api/v1/auth/extend" } as unknown as Request,
      authRes.res,
      next,
    );
    authRes.emitFinish();
    expect(listener.writeSpy).toHaveBeenCalledTimes(1);

    unsub();
  });
});
