/**
 * Embedding provider interface. Documents and queries are embedded
 * with different input types (Cohere search_document vs search_query)
 * because the model optimizes each side of the retrieval pair
 * differently — using one type for both measurably hurts recall.
 */
export interface EmbeddingProvider {
  readonly name: string;
  readonly dimension: number;
  embedDocuments(texts: string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}

export class EmbeddingError extends Error {}

/** Cohere embed-english-light-v3.0 — 384 dimensions, pinned in the DB schema. */
export class CohereEmbeddingProvider implements EmbeddingProvider {
  readonly name = "cohere";
  readonly dimension = 384;

  constructor(
    private readonly apiKey: string,
    private readonly model: string = process.env.COHERE_MODEL ??
      "embed-english-light-v3.0",
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  private async embed(
    texts: string[],
    inputType: "search_document" | "search_query",
  ): Promise<number[][]> {
    const response = await this.fetchFn("https://api.cohere.com/v2/embed", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        texts,
        input_type: inputType,
        embedding_types: ["float"],
      }),
    });
    if (!response.ok) {
      throw new EmbeddingError(
        `Cohere embedding failed with HTTP ${response.status}`,
      );
    }
    const payload = (await response.json()) as {
      embeddings?: { float?: number[][] };
    };
    const vectors = payload.embeddings?.float;
    if (!vectors || vectors.length !== texts.length) {
      throw new EmbeddingError("Cohere embedding returned unexpected shape");
    }
    for (const vector of vectors) {
      if (vector.length !== this.dimension) {
        throw new EmbeddingError(
          `Cohere embedding dimension ${vector.length} != expected ${this.dimension}; ` +
            "changing the embedding model requires re-embedding stored memories",
        );
      }
    }
    return vectors;
  }

  embedDocuments(texts: string[]): Promise<number[][]> {
    return this.embed(texts, "search_document");
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.embed([text], "search_query");
    return vector;
  }
}

/**
 * Deterministic offline embedding: hashed bag-of-words projected into
 * 384 dimensions and L2-normalized. It captures lexical overlap only
 * (no synonym understanding), which is enough to demo and test the
 * retrieval loop without an API key. Labeled provider="stub".
 */
export class StubEmbeddingProvider implements EmbeddingProvider {
  readonly name = "stub";
  readonly dimension = 384;

  private embedOne(text: string): number[] {
    const vector = new Array<number>(this.dimension).fill(0);
    const tokens = text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((token) => token.length > 2);
    for (const token of tokens) {
      // FNV-1a hash -> bucket + sign, so unrelated words spread out.
      let hash = 0x811c9dc5;
      for (let i = 0; i < token.length; i += 1) {
        hash ^= token.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
      }
      const bucket = Math.abs(hash) % this.dimension;
      vector[bucket] += hash % 2 === 0 ? 1 : -1;
    }
    const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0)) || 1;
    return vector.map((v) => v / norm);
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    return texts.map((text) => this.embedOne(text));
  }

  async embedQuery(text: string): Promise<number[]> {
    return this.embedOne(text);
  }
}
