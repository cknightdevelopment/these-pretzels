import { Link } from "react-router";

export function About() {
  return (
    <div className="app about">
      <title>About: These Pretzels</title>
      <header>
        <div>
          <h1>
            <Link to="/" className="home">
              <span className="logo" aria-hidden="true">
                🥨
              </span>
              These Pretzels
            </Link>
          </h1>
          <p className="tagline">How it works, and where the answers come from.</p>
        </div>
        <Link className="button ghost" to="/">
          Back to the chat
        </Link>
      </header>

      <main>
        <section>
          <h2>How it answers</h2>
          <p>
            Ask a question and Claude, Anthropic's AI model, looks it up before answering. It searches every
            episode's transcript, a table of episode details, and the Seinfeld Wiki. For questions like "how many
            episodes is Newman in?" it counts from the data instead of guessing.
          </p>
        </section>

        <section>
          <h2>Sources</h2>
          <ul>
            <li>
              <strong>Transcripts</strong> of every episode: fan transcripts from seinology.com, via{" "}
              <a href="https://github.com/4m4n5/the-seinfeld-chronicles" target="_blank" rel="noreferrer">
                The Seinfeld Chronicles
              </a>{" "}
              dataset. They're fan-made, so expect the odd typo, and line counts only include spoken lines.
            </li>
            <li>
              <strong>Episode details</strong>: titles, air dates, writers and directors.
            </li>
            <li>
              <strong>Plot summaries, characters and trivia</strong> from the{" "}
              <a href="https://seinfeld.fandom.com" target="_blank" rel="noreferrer">
                Seinfeld Wiki
              </a>
              , used under{" "}
              <a href="https://www.fandom.com/licensing" target="_blank" rel="noreferrer">
                CC BY-SA
              </a>
              . Answers that draw on it are shared under the same license.
            </li>
          </ul>
        </section>

        <section>
          <h2>Accuracy</h2>
          <p>
            Answers can be wrong. The bot is told to stick to what its searches return, but it can still mix up
            who did what. If it matters, check the episode.
          </p>
        </section>

        <section>
          <h2>Privacy</h2>
          <p>
            Your chat history stays in your browser. Questions are sent to Anthropic's API to be answered; this
            site doesn't save them.
          </p>
        </section>

        <section>
          <h2>Under the hood</h2>
          <p>
            React front end; Fastify API streaming answers over server-sent events; Postgres with pgvector for
            hybrid search (keyword plus vector, fused with reciprocal rank fusion); a small local embedding model;
            and Claude calling those searches as tools.
          </p>
        </section>

        <section>
          <h2>The fine print</h2>
          <p>
            A fan project. Not affiliated with or endorsed by Seinfeld's creators, Castle Rock Entertainment, or
            Sony Pictures Television.
          </p>
        </section>
      </main>
    </div>
  );
}
