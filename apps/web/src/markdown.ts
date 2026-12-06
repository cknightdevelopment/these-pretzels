// Minimal mdast shapes, so we don't need @types/mdast as a direct dependency.
interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hName?: string; hProperties?: Record<string, unknown> };
}

/**
 * remark plugin: inside blockquotes, give every line its own paragraph.
 * The model writes dialogue as "**GEORGE:** …\n**JERRY:** …" and plain markdown
 * would join those soft-wrapped lines into one paragraph.
 */
export function remarkQuoteLines() {
  return (tree: MdNode) => walk(tree);
}

function walk(node: MdNode): void {
  if (!node.children) return;
  if (node.type === "blockquote") {
    node.children = node.children.flatMap((child) => (child.type === "paragraph" ? splitLines(child) : [child]));
  }
  node.children.forEach(walk);
}

function splitLines(paragraph: MdNode): MdNode[] {
  const lines: MdNode[][] = [[]];
  for (const child of paragraph.children ?? []) {
    if (child.type === "break") {
      lines.push([]);
    } else if (child.type === "text" && child.value?.includes("\n")) {
      child.value.split("\n").forEach((part, i) => {
        if (i > 0) lines.push([]);
        if (part.trim()) lines[lines.length - 1]!.push({ type: "text", value: i > 0 ? part.trimStart() : part });
      });
    } else {
      lines[lines.length - 1]!.push(child);
    }
  }
  return lines.filter((l) => l.length > 0).map((children) => ({ type: "paragraph", children }));
}

const EPISODE_ID = /\(?\bS(\d{2})E(\d{2})\b\)?/g;

/**
 * remark plugin: render episode IDs like "(S05E02)" as small badges.
 * Leaves links and code alone.
 */
export function remarkEpisodeBadges() {
  return (tree: MdNode) => badges(tree);
}

function badges(node: MdNode): void {
  if (!node.children || node.type === "link") return;
  node.children = node.children.flatMap((child) => (child.type === "text" ? splitEpisodeIds(child.value ?? "") : [child]));
  node.children.forEach(badges);
}

function splitEpisodeIds(text: string): MdNode[] {
  const out: MdNode[] = [];
  let last = 0;
  for (const m of text.matchAll(EPISODE_ID)) {
    // Only swallow parentheses that come as a pair.
    const paired = m[0].startsWith("(") === m[0].endsWith(")");
    const start = m.index + (paired ? 0 : m[0].startsWith("(") ? 1 : 0);
    const end = m.index + m[0].length - (paired || !m[0].endsWith(")") ? 0 : 1);
    if (start > last) out.push({ type: "text", value: text.slice(last, start) });
    const season = Number(m[1]);
    const episode = Number(m[2]);
    out.push({
      type: "text",
      value: `S${m[1]}E${m[2]}`,
      data: {
        hName: "span",
        hProperties: { className: ["ep"], title: episode === 0 ? "The pilot" : `Season ${season}, episode ${episode}` },
      },
    });
    last = end;
  }
  if (last === 0) return [{ type: "text", value: text }];
  if (last < text.length) out.push({ type: "text", value: text.slice(last) });
  return out;
}
