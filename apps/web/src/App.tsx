import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Turnstile, type TurnstileInstance } from "@marsidev/react-turnstile";
import { streamChat, type ChatTurn } from "./api.ts";
import { remarkQuoteLines } from "./markdown.ts";

const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;
const STORAGE_KEY = "seinfeld-chat:v1";
const MAX_CHARS = 1500;

const SUGGESTIONS = [
  "Who said “serenity now”?",
  "Which episode has the puffy shirt?",
  "How many episodes is Newman in?",
  "Why did George get fired from the Yankees?",
  "Who is Kenny Bania?",
  "Who wrote “The Contest”?",
];

interface Message extends ChatTurn {
  error?: boolean;
  followups?: string[];
}

function loadHistory(): Message[] {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as Message[];
  } catch {
    return [];
  }
}

export function App() {
  const [messages, setMessages] = useState<Message[]>(loadHistory);
  const [input, setInput] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState<string>();
  const turnstile = useRef<TurnstileInstance>(null);
  const abort = useRef<AbortController>(null);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!busy) localStorage.setItem(STORAGE_KEY, JSON.stringify(messages));
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, busy, status]);

  async function ask(question: string) {
    const text = question.trim();
    if (!text || busy) return;
    if (SITE_KEY && !token) {
      setStatus("Checking you're not a bot…");
      return;
    }
    const history: ChatTurn[] = [
      // Send only successful turns back to the server.
      ...messages.filter((m) => !m.error).map(({ role, content }) => ({ role, content })),
      { role: "user", content: text },
    ];
    setMessages((m) => [...m, { role: "user", content: text }, { role: "assistant", content: "" }]);
    setInput("");
    setBusy(true);
    setStatus("Thinking…");
    abort.current = new AbortController();

    const update = (fn: (last: Message) => Message) =>
      setMessages((m) => [...m.slice(0, -1), fn(m[m.length - 1]!)]);

    try {
      for await (const event of streamChat(history, { signal: abort.current.signal, turnstileToken: token })) {
        if (event.type === "status") setStatus(event.label + "…");
        else if (event.type === "text") {
          setStatus(null);
          update((last) => ({ ...last, content: last.content + event.delta }));
        } else if (event.type === "followups") {
          update((last) => ({ ...last, followups: event.questions }));
        } else if (event.type === "error") {
          update((last) => ({ ...last, content: event.message, error: true }));
        }
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        update((last) => ({ ...last, content: "Couldn't reach the server. Is the API running?", error: true }));
      }
    } finally {
      // Drop an assistant turn that never got any text (e.g. user pressed Stop early).
      setMessages((m) => (m[m.length - 1]?.content ? m : m.slice(0, -2)));
      setBusy(false);
      setStatus(null);
      if (SITE_KEY) {
        setToken(undefined);
        turnstile.current?.reset(); // tokens are single-use
      }
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void ask(input);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void ask(input);
    }
  }

  function newChat() {
    abort.current?.abort();
    setMessages([]);
    localStorage.removeItem(STORAGE_KEY);
  }

  return (
    <div className="app">
      <header>
        <div>
          <h1>Ask About Nothing</h1>
          <p className="tagline">Episodes, quotes, characters and trivia from Seinfeld.</p>
        </div>
        {messages.length > 0 && (
          <button className="ghost" onClick={newChat}>
            New chat
          </button>
        )}
      </header>

      <main>
        {messages.length === 0 ? (
          <div className="empty">
            <p>What's the deal with… anything? Try one of these:</p>
            <div className="suggestions">
              {SUGGESTIONS.map((s) => (
                <button key={s} onClick={() => void ask(s)} disabled={busy}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <ol className="messages">
            {messages.map((m, i) => (
              <li key={i} className={`message ${m.role}${m.error ? " error" : ""}`}>
                {m.role === "assistant" ? (
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm, remarkQuoteLines]}
                    components={{ a: (props) => <a {...props} target="_blank" rel="noreferrer" /> }}
                  >
                    {m.content}
                  </ReactMarkdown>
                ) : (
                  <p>{m.content}</p>
                )}
                {!busy && i === messages.length - 1 && m.followups?.length ? (
                  <div className="followups">
                    {m.followups.map((q) => (
                      <button key={q} onClick={() => void ask(q)}>
                        {q}
                      </button>
                    ))}
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
        )}
        {status && <p className="status">{status}</p>}
        <div ref={bottom} />
      </main>

      <form className="composer" onSubmit={onSubmit}>
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value.slice(0, MAX_CHARS))}
          onKeyDown={onKeyDown}
          placeholder="Ask a Seinfeld question…"
          rows={1}
          aria-label="Your question"
        />
        {busy ? (
          <button type="button" onClick={() => abort.current?.abort()}>
            Stop
          </button>
        ) : (
          <button type="submit" disabled={!input.trim()}>
            Ask
          </button>
        )}
      </form>
      {SITE_KEY && (
        <Turnstile
          ref={turnstile}
          siteKey={SITE_KEY}
          options={{ size: "invisible" }}
          onSuccess={setToken}
          onExpire={() => setToken(undefined)}
        />
      )}

      <footer>
        Answers come from fan transcripts (seinology.com) and the{" "}
        <a href="https://seinfeld.fandom.com" target="_blank" rel="noreferrer">
          Seinfeld Wiki
        </a>{" "}
        (CC BY-SA), and can be wrong. A fan project, not affiliated with Seinfeld, Castle Rock, or Sony.
      </footer>
    </div>
  );
}
