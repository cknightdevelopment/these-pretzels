const OPEN = "<followups>";
const CLOSE = "</followups>";

/**
 * Separates the trailing <followups>…</followups> block from streamed answer text.
 * push() returns the text that is safe to show; it holds back anything that might be
 * the start of the tag until the next delta settles it.
 */
export class FollowupExtractor {
  private pending = "";
  private captured: string | null = null;

  push(delta: string): string {
    if (this.captured !== null) {
      this.captured += delta;
      return "";
    }
    this.pending += delta;
    const at = this.pending.indexOf(OPEN);
    if (at >= 0) {
      const out = this.pending.slice(0, at).trimEnd();
      this.captured = this.pending.slice(at + OPEN.length);
      this.pending = "";
      return out;
    }
    const keep = partialTagLength(this.pending);
    const out = this.pending.slice(0, this.pending.length - keep);
    this.pending = this.pending.slice(this.pending.length - keep);
    return out;
  }

  /** Call once the stream ends: any held-back text, and the parsed questions. */
  finish(): { text: string; followups: string[] } {
    const text = this.pending;
    this.pending = "";
    if (this.captured === null) return { text, followups: [] };
    const followups = this.captured
      .split(CLOSE)[0]!
      .split("\n")
      .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
      .filter((l) => l.length > 0 && l.length <= 120)
      .slice(0, 3);
    return { text, followups };
  }
}

/** Length of the longest suffix of `s` that could be the beginning of the open tag. */
function partialTagLength(s: string): number {
  for (let n = Math.min(OPEN.length - 1, s.length); n > 0; n--) {
    if (OPEN.startsWith(s.slice(-n))) return n;
  }
  return 0;
}
