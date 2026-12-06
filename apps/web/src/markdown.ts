// Minimal mdast shapes, so we don't need @types/mdast as a direct dependency.
interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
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
