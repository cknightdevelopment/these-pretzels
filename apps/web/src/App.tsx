import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from "react";
import ReactMarkdown from "react-markdown";
import { Link } from "react-router";
import remarkGfm from "remark-gfm";
import { Turnstile, type TurnstileInstance } from "@marsidev/react-turnstile";
import { streamChat, type ChatTurn } from "./api.ts";
import { remarkEpisodeBadges, remarkQuoteLines } from "./markdown.ts";

const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;
const STORAGE_KEY = "these-pretzels:v1";
const MAX_CHARS = 1500;

const SUGGESTIONS = [
  "Who said “serenity now”?",
  "Which episode has the puffy shirt?",
  "How many episodes is Newman in?",
  "How did George get out of the Yankees job?",
  "Who is Kenny Bania?",
  "Who wrote “The Contest”?",
  "What is Festivus?",
  "Who is Bob Sacamano?",
  "What does “sponge-worthy” mean?",
  "What was Kramer's coffee table book about?",
  "Who is Babu Bhatt?",
  "Which character has the most lines?",
  "What happens in “The Bizarro Jerry”?",
  "What's the deal with Jerry and Newman?",
  "Who is the Soup Nazi?",
  "What is the Summer of George?",
  "Who was Kramer based on?",
  "How does the series end?",
  "How many times does Jerry say “Hello, Newman”?",
  "Who is J. Peterman?",
  "What happens in “The Chinese Restaurant”?",
  "Who is David Puddy?",
  "Why does George need a marble rye?",
  "Who is Jackie Chiles?",
  "Who voiced George Steinbrenner?",
];
const SUGGESTION_COUNT = 4;

/** Shown while waiting for the first sign of life, before any tool runs. */
const WAITING_LINES = [
  "Yada yada yada-ing…",
  "Giddying up…",
  "Airing grievances…",
  "Thinking about nothing…",
  "These pretzels are making me thirsty…",
  "Checking with the Soup Nazi…",
  "Asking Uncle Leo… Hello!",
  "Consulting Bob Sacamano…",
  "Grabbing a booth at Monk's…",
  "Doing the opposite…",
  "Looking to the cookie…",
  "Waiting for a table…",
  "Paging Mr. Cartwright…",
  "Stopping short…",
  "Ordering a big salad…",
  "Searching the parking garage…",
  "Snatching a marble rye…",
  "Weighing sponge-worthiness…",
  "Paging through the coffee table book…",
  "Consulting Kramerica Industries…",
  "Protecting the Frogger high score…",
  "Pretending to be Moviefone…",
  "Re-gifting the label maker…",
  "Yelling serenity now…",
  "Typing in Bosco…",
  "Performing feats of strength…",
  "Staying master of my domain…",
  "Wearing the puffy shirt…",
  "Double-dipping a chip…",
  "Moving to the extreme left…",
  "Loading the Pez dispenser…",
  "Dropping a Junior Mint…",
  "Debating Moops vs. Moors…",
  "Sorting Newman's mail…",
  "Fetching Steinbrenner's calzone…",
  "Dodging the close talker…",
  "Selling muffin tops…",
  "Returning an overdue library book…",
  "Eating at Kenny Rogers Roasters…",
  "Backing into a parking spot…",
  "Pitching a show about nothing…",
  "Practicing little kicks…",
  "Debating bro vs. manssiere…",
  "Consulting the Maestro…",
  "Building a Fusilli Jerry…",
  "Thinking of a jerk store comeback…",
  "Writing a J. Peterman catalog entry…",
  "Sitting in Puerto Rican Day traffic…",
  "Eating a Snickers with a knife and fork…",
  "Hosting the Merv Griffin Show…",
];

interface Message extends ChatTurn {
  error?: boolean;
  followups?: string[];
  /** The user pressed Stop partway through. */
  stopped?: boolean;
}

function pick<T>(items: readonly T[], n: number): T[] {
  return [...items].sort(() => Math.random() - 0.5).slice(0, n);
}

/** Shows a random waiting line while `active`, switching to a different one every few seconds. */
function useWaitingLine(active: boolean): string {
  const [i, setI] = useState(() => Math.floor(Math.random() * WAITING_LINES.length));
  useEffect(() => {
    if (!active) return;
    const next = () =>
      setI((n) => (n + 1 + Math.floor(Math.random() * (WAITING_LINES.length - 1))) % WAITING_LINES.length);
    next();
    const timer = setInterval(next, 2600);
    return () => clearInterval(timer);
  }, [active]);
  return WAITING_LINES[i]!;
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
  const [suggestions, setSuggestions] = useState(() => pick(SUGGESTIONS, SUGGESTION_COUNT));
  const stoppedByUser = useRef(false);
  // `busy` state lags a render behind, so a quick double click would send twice.
  const inFlight = useRef(false);
  const turnstile = useRef<TurnstileInstance>(null);
  const abort = useRef<AbortController>(null);
  const last = messages[messages.length - 1];
  const waiting = busy && !status && !last?.content;
  const waitingLine = useWaitingLine(waiting);

  // Leaving the page (e.g. for About) mid-answer: stop the request rather than let it run unseen.
  useEffect(() => () => abort.current?.abort(), []);

  useEffect(() => {
    if (!busy) localStorage.setItem(STORAGE_KEY, JSON.stringify(messages));
    // Scroll the page itself to the end: scrolling a marker into view leaves the
    // newest message underneath the sticky composer.
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" });
  }, [messages, busy, status]);

  async function ask(question: string) {
    const text = question.trim();
    if (!text || inFlight.current) return;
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
    inFlight.current = true;
    setBusy(true);
    setStatus(null);
    stoppedByUser.current = false;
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
      if (err instanceof DOMException && err.name === "AbortError") {
        if (stoppedByUser.current) update((last) => ({ ...last, stopped: true }));
      } else {
        update((last) => ({
          ...last,
          content: "Serenity now! Couldn't reach the server. Check your connection and try again.",
          error: true,
        }));
      }
    } finally {
      // Drop an assistant turn that never got any text (e.g. user pressed Stop early).
      setMessages((m) => (m[m.length - 1]?.content ? m : m.slice(0, -2)));
      inFlight.current = false;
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

  function stop() {
    stoppedByUser.current = true;
    abort.current?.abort();
  }

  function newChat() {
    abort.current?.abort();
    setMessages([]);
    setSuggestions(pick(SUGGESTIONS, SUGGESTION_COUNT));
    localStorage.removeItem(STORAGE_KEY);
  }

  return (
    <div className={`app${busy ? " busy" : ""}`}>
      <title>These Pretzels: a Seinfeld chatbot</title>
      <header>
        <div>
          <h1>
            <span className="logo" aria-hidden="true">
              🥨
            </span>
            These Pretzels
          </h1>
          <p className="tagline">…are making me thirsty. Ask anything about Seinfeld.</p>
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
              {suggestions.map((s, i) => (
                <button key={s} onClick={() => void ask(s)} disabled={busy} style={{ "--i": i } as CSSProperties}>
                  {s}
                </button>
              ))}
            </div>
            <button className="ghost shuffle" onClick={() => setSuggestions(pick(SUGGESTIONS, SUGGESTION_COUNT))}>
              Not that there's anything wrong with these… shuffle
            </button>
          </div>
        ) : (
          <ol className="messages">
            {messages.map((m, i) => (
              <li
                key={i}
                className={`message ${m.role}${m.error ? " error" : ""}${busy && i === messages.length - 1 ? " streaming" : ""}`}
              >
                {m.role === "assistant" ? (
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm, remarkQuoteLines, remarkEpisodeBadges]}
                    components={{ a: (props) => <a {...props} target="_blank" rel="noreferrer" /> }}
                  >
                    {m.content}
                  </ReactMarkdown>
                ) : (
                  <p>{m.content}</p>
                )}
                {m.stopped && <p className="stopped">…and yada yada yada. (Stopped)</p>}
                {!busy && i === messages.length - 1 && m.followups?.length ? (
                  <div className="followups">
                    {m.followups.map((q, n) => (
                      <button key={q} onClick={() => void ask(q)} style={{ "--i": n } as CSSProperties}>
                        {q}
                      </button>
                    ))}
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
        )}
        {(status || waiting) && (
          <p className="status" role="status" key={status ?? waitingLine}>
            {status ?? waitingLine}
          </p>
        )}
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
          <button type="button" onClick={stop}>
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
          // Managed widget: hidden unless Cloudflare needs the visitor to tick a box.
          options={{ size: "flexible", appearance: "interaction-only" }}
          onSuccess={setToken}
          onExpire={() => setToken(undefined)}
        />
      )}

      <footer>
        Answers can be wrong · Fan project · <Link to="/about">About</Link>
      </footer>
    </div>
  );
}
