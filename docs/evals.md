# Evals

Two evals measure answer quality. A quick keyword eval catches regressions. A judged story eval measures factual accuracy claim by claim, and it drove the main design decisions.

## Keyword eval

[`eval.ts`](../apps/api/src/cli/eval.ts) runs the 23 questions in [`evals/questions.json`](../evals/questions.json). They cover quotes, episode lookups, stats, trivia, and off-topic questions the bot should decline.

Each case lists groups of acceptable answers. A case passes when the answer contains at least one item from every group. For example, "Who said 'serenity now'?" must mention Frank and the episode "The Serenity Now". The check is quick and catches broken tools or prompt regressions. It can't tell whether the rest of the answer is true.

## Judged story eval

[`story-eval.ts`](../apps/api/src/cli/story-eval.ts) answers the plot questions where models tend to go wrong: who did what, why, and how it ended. Examples include "Why does George need a marble rye?" and "Who actually won the contest?". The 14 questions in [`evals/story.json`](../evals/story.json) each name the episodes involved, and each question runs several times, since answers vary between runs.

For every answer, a separate Claude Opus judge gets:

- the question, the answer, and the suggested follow-ups;
- the **full transcript and wiki plot** of the episodes involved.

The judge returns structured output, validated against a Zod schema. It:

1. **Splits the answer into factual claims** and marks each one *supported*, *contradicted*, or *not in the sources*. For claims the sources can't settle (often about other episodes), it also gives its own judgment of whether the claim is true.
2. **Checks each follow-up question's premise.** A suggestion like "Why did Elaine get fired?" is wrong if she never was.
3. **Scores** whether the answer addressed the question, and how well it fits the target voice (1 to 5).

The script also records word count, tool calls, latency, and whether the model checked a scene inside the episode. It prints a summary per model.

### Results

| Model | Answers judged | Claims contradicted | Follow-ups with a false premise |
|---|---|---|---|
| **Opus 5.5, high effort (shipped)** | 42 | 7 of 364 (1.9%) | 3 of 126 (2.4%) |
| Sonnet 5.5 | 28 | 21 of 226 (9.3%) | 5 of 84 (6.0%) |

Sonnet contradicted the sources about five times as often, so the bot uses Opus. The two runs differ in size, so compare the percentages rather than the counts.

### What the eval changed

Reading the judge's notes, not just the totals, pointed to specific fixes:

| The judge found | The fix |
|---|---|
| Wrong endings, because long plot summaries were cut short | Store each episode's full plot summary instead of truncating it ([Data and search](data-and-search.md#ingest)) |
| Details swapped between characters, because summaries are vague | Let `search_scripts` search inside one episode, and tell the model to confirm key moments in the transcript ([The agent](agent.md#the-system-prompt)) |
| Invented callbacks to other episodes | Mention a connection only when a tool result shows it |
| Follow-up questions that assumed events that never happened | Suggest only follow-ups whose premise appeared in the tool results |
| More factual errors at medium effort | Run at high effort |

## Running them

```bash
pnpm eval                      # keyword eval
pnpm eval --filter stats       # one category
pnpm eval:story                # judged story eval, 2 runs per question
pnpm eval:story --runs 3 --filter rye
CLAUDE_MODEL=claude-sonnet-5-5 pnpm eval:story
```

Both call the Claude API. Story eval results are written to `evals/results/story-<model>.json`, which is not committed.
