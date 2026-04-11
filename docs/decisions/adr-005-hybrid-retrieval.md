# ADR-005: Hybrid Retrieval Baseline

**Status:** Accepted  
**Date:** 2026-04-06

## Context

When extended with a knowledge retrieval layer (e.g., for codebase context, documentation, or team conventions), pure semantic (vector) retrieval or pure lexical (BM25/TF-IDF) retrieval alone is insufficient.

- Pure vector retrieval: strong at semantic similarity but misses exact keyword matches (e.g., function names, error codes)
- Pure lexical retrieval: misses semantically related content with different terminology

## Decision

Use a **lexical + vector hybrid retrieval baseline** as the foundation for any context assembly that augments agent prompts.

Implementation approach:
- Run both retrieval paths in parallel
- Merge results using reciprocal rank fusion (RRF)
- Tune the blend ratio based on domain-specific evaluation benchmarks

## Consequences

### Positive
- Better recall and precision than either method alone
- Robust across both exact-match and semantic queries

### Trade-offs
- Increased tuning complexity (blend ratio, re-ranking)
- Requires both a vector store (embedding index) and a text search index
- Evaluation dataset needed to validate improvement over baseline
