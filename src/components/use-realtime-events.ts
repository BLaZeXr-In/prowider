"use client";

import { useEffect, useRef, useState } from "react";
import type { RealtimeEventPayload } from "@/components/types";

export type RealtimeConnectionMode = "connecting" | "sse" | "polling";

interface UseRealtimeEventsOptions {
  enabled?: boolean;
  pollIntervalMs?: number;
  onEvent: (event: RealtimeEventPayload) => void;
  onPollTick?: () => void;
}

export function useRealtimeEvents({
  enabled = true,
  pollIntervalMs = 5000,
  onEvent,
  onPollTick,
}: UseRealtimeEventsOptions) {
  const [connectionMode, setConnectionMode] =
    useState<RealtimeConnectionMode>("connecting");
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);
  const [lastEventType, setLastEventType] = useState<string | null>(null);
  const [eventCount, setEventCount] = useState(0);

  const onEventRef = useRef(onEvent);
  const onPollTickRef = useRef(onPollTick);
  const lastEventIdRef = useRef<string | null>(null);
  const seenIdsRef = useRef<Set<string>>(new Set());

  onEventRef.current = onEvent;
  onPollTickRef.current = onPollTick;

  useEffect(() => {
    if (!enabled) return;

    let disposed = false;
    let source: EventSource | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const startPollingFallback = () => {
      if (disposed || pollTimer) return;
      setConnectionMode("polling");
      pollTimer = setInterval(() => {
        if (disposed) return;
        onPollTickRef.current?.();
      }, pollIntervalMs);
    };

    const stopPollingFallback = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const handleIncomingEvent = (evt: RealtimeEventPayload) => {
      if (!evt || !evt.id) return;
      if (seenIdsRef.current.has(evt.id)) return;
      seenIdsRef.current.add(evt.id);
      if (seenIdsRef.current.size > 500) {
        const first = seenIdsRef.current.values().next().value;
        if (first) seenIdsRef.current.delete(first);
      }
      lastEventIdRef.current = evt.id;
      setLastEventAt(evt.createdAt || new Date().toISOString());
      setLastEventType(evt.type || "EVENT");
      setEventCount((prev) => prev + 1);
      onEventRef.current(evt);
    };

    const connectSSE = () => {
      if (disposed || typeof EventSource === "undefined") {
        startPollingFallback();
        return;
      }

      const url = lastEventIdRef.current
        ? `/api/events?afterId=${encodeURIComponent(lastEventIdRef.current)}`
        : "/api/events";

      try {
        source = new EventSource(url);
      } catch {
        startPollingFallback();
        return;
      }

      source.onopen = () => {
        if (disposed) return;
        stopPollingFallback();
        setConnectionMode("sse");
      };

      const processMessage = (rawData: string) => {
        if (!rawData) return;
        try {
          const parsed = JSON.parse(rawData) as RealtimeEventPayload;
          handleIncomingEvent(parsed);
        } catch {
          // Ignore non-JSON heartbeat/control payloads.
        }
      };

      source.onmessage = (e) => {
        processMessage(e.data);
      };

      const namedEvents = [
        "LEAD_CREATED",
        "LEAD_ALLOCATED",
        "LEAD_PENDING_ALLOCATION",
        "LEAD_RETRY_ALLOCATED",
        "LEAD_RETRY_PENDING",
        "NOTIFICATION_SENT",
        "NOTIFICATION_FAILED",
        "PROVIDER_UPDATED",
        "PAYMENT_ORDER_CREATED",
        "PAYMENT_SUCCEEDED",
        "PAYMENT_FAILED",
        "WEBHOOK_DUPLICATE_IGNORED",
        "WEBHOOK_INVALID_SIGNATURE",
      ];

      for (const name of namedEvents) {
        source.addEventListener(name, (e) => {
          const msg = e as MessageEvent<string>;
          processMessage(msg.data);
        });
      }

      source.onerror = () => {
        if (disposed) return;
        if (source) {
          source.close();
          source = null;
        }
        startPollingFallback();
        if (!reconnectTimer) {
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            if (!disposed) {
              connectSSE();
            }
          }, 12000);
        }
      };
    };

    connectSSE();

    return () => {
      disposed = true;
      if (source) source.close();
      stopPollingFallback();
      if (reconnectTimer) clearTimeout(reconnectTimer);
    };
  }, [enabled, pollIntervalMs]);

  return {
    connectionMode,
    lastEventAt,
    lastEventType,
    eventCount,
  };
}
