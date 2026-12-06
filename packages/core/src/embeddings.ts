import path from "node:path";
import { pipeline, env as hfEnv, type FeatureExtractionPipeline } from "@huggingface/transformers";
import { REPO_ROOT } from "./env.ts";

// Small local embedding model: free, runs on CPU, no extra API key.
// First use downloads ~130 MB into data/cache.
export const EMBEDDING_MODEL = "Xenova/bge-small-en-v1.5";
export const EMBEDDING_DIM = 384;
// bge models expect this prefix on queries (not on documents).
const QUERY_PREFIX = "Represent this sentence for searching relevant passages: ";

hfEnv.cacheDir = path.join(REPO_ROOT, "data/cache/models");

let extractor: Promise<FeatureExtractionPipeline> | undefined;

function getExtractor(): Promise<FeatureExtractionPipeline> {
  extractor ??= pipeline("feature-extraction", EMBEDDING_MODEL, { dtype: "fp32" });
  return extractor;
}

async function embed(texts: string[]): Promise<number[][]> {
  const model = await getExtractor();
  const output = await model(texts, { pooling: "cls", normalize: true });
  return output.tolist() as number[][];
}

export function embedDocuments(texts: string[]): Promise<number[][]> {
  return embed(texts);
}

export async function embedQuery(text: string): Promise<number[]> {
  const [vector] = await embed([QUERY_PREFIX + text]);
  if (!vector) throw new Error("Embedding failed");
  return vector;
}

/** Load the model ahead of the first request. */
export async function warmUpEmbeddings(): Promise<void> {
  await embedQuery("warm up");
}
