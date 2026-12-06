export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export type ChatEvent =
  | { type: "status"; label: string; tool: string }
  | { type: "text"; delta: string }
  | { type: "followups"; questions: string[] }
  | { type: "done"; stopReason: string | null; costUsd: number }
  | { type: "error"; message: string };

const API_BASE = import.meta.env.VITE_API_BASE ?? "";

/** POST the conversation and yield server-sent events as they arrive. */
export async function* streamChat(
  messages: ChatTurn[],
  opts: { signal?: AbortSignal; turnstileToken?: string },
): AsyncGenerator<ChatEvent> {
  const res = await fetch(`${API_BASE}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ messages, turnstileToken: opts.turnstileToken }),
    signal: opts.signal,
  });
  if (!res.ok || !res.body) {
    let message = `Request failed (${res.status}).`;
    if (res.status === 429) message = "Slow down there! Too many questions. Try again in a minute.";
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // not JSON
    }
    yield { type: "error", message };
    return;
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let sep: number;
    while ((sep = buffer.indexOf("\n\n")) >= 0) {
      const frame = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      const data = frame
        .split("\n")
        .filter((l) => l.startsWith("data: "))
        .map((l) => l.slice(6))
        .join("\n");
      if (data) yield JSON.parse(data) as ChatEvent;
    }
  }
}
