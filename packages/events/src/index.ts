export interface PaymentUpdate {
  status: "pending" | "paid" | "expired" | "cancelled";
  transactionHash?: string;
  paidAt?: string;
}
export interface PaymentRequestSnapshot extends PaymentUpdate {
  id?: string;
}
export interface WatchOptions {
  onUpdate: (update: PaymentUpdate) => void;
  baseUrl?: string;
  reconnectMs?: number;
  signal?: AbortSignal;
}
export interface WaitOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  baseUrl?: string;
}

const DEFAULT_BASE_URL = "https://stellar-tags.onrender.com";

async function parseSseStream(
  response: Response,
  onUpdate: (update: PaymentUpdate) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (!response.body) throw new Error("SSE response has no body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let lastEventId = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split(/\r?\n\r?\n/);
    buffer = parts.pop() ?? "";
    for (const part of parts) {
      let event = "";
      let data = "";
      for (const line of part.split(/\r?\n/)) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        if (line.startsWith("data:")) data += line.slice(5).trim();
        if (line.startsWith("id:")) lastEventId = line.slice(3).trim();
      }
      if (event === "snapshot" || event === "payment-update") {
        const update = JSON.parse(data) as PaymentUpdate;
        onUpdate(update);
      }
    }
  }
}

export function watchPaymentRequest(id: string, options: WatchOptions): { stop: () => void } {
  const controller = new AbortController();
  const parentSignal = options.signal;
  const abort = () => controller.abort();
  parentSignal?.addEventListener("abort", abort, { once: true });
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const connect = async () => {
    if (stopped) return;
    try {
      const response = await fetch(`${baseUrl}/payment-requests/${encodeURIComponent(id)}/events`, {
        headers: { Accept: "text/event-stream" },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`SSE request failed: ${response.status}`);
      await parseSseStream(response, options.onUpdate, controller.signal);
    } catch (error) {
      if (stopped || controller.signal.aborted) return;
    }
    if (!stopped) timer = setTimeout(() => void connect(), options.reconnectMs ?? 1000);
  };
  void connect();
  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      parentSignal?.removeEventListener("abort", abort);
      controller.abort();
    },
  };
}

export function waitForPaid(
  id: string,
  options: WaitOptions = {},
): Promise<{ transactionHash: string; paidAt: string }> {
  return new Promise((resolve, reject) => {
    const timeout = options.timeoutMs === undefined ? undefined : setTimeout(() => reject(new Error("timeout")), options.timeoutMs);
    const abort = () => reject(new DOMException("Aborted", "AbortError"));
    options.signal?.addEventListener("abort", abort, { once: true });
    const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
    const watcher = watchPaymentRequest(id, {
      baseUrl,
      signal: options.signal,
      onUpdate: (update) => {
        if (update.status === "paid") {
          if (!update.transactionHash || !update.paidAt) return;
          watcher.stop();
          if (timeout) clearTimeout(timeout);
          options.signal?.removeEventListener("abort", abort);
          resolve({ transactionHash: update.transactionHash, paidAt: update.paidAt });
        } else if (update.status === "expired") {
          watcher.stop();
          if (timeout) clearTimeout(timeout);
          reject(new Error("expired"));
        } else if (update.status === "cancelled") {
          watcher.stop();
          if (timeout) clearTimeout(timeout);
          reject(new Error("cancelled"));
        }
      },
    });
  });
}
