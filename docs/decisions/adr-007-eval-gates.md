# ADR-007: Evaluation-Gated Releases

**Status:** Accepted  
**Date:** 2026-04-06

## Context

LLM-based systems are sensitive to changes in:
- Prompt text and structure
- Model version or provider
- Temperature and sampling parameters
- Context window budget and chunking strategy

Any of these changes can silently regress review quality — producing fewer findings, more false positives, or incorrectly calibrated severities — without any runtime errors.

## Decision

Require **evaluation gate pass before release promotion** for any change to agent prompts, models, or orchestration logic.

The evaluation gate:
1. Runs a fixed benchmark dataset of PR diffs with known-correct review outcomes
2. Measures precision, recall, severity calibration, and false positive rate
3. Blocks promotion if any metric regresses beyond defined thresholds
4. Records evaluation results as artifacts in the CI pipeline

## Consequences

### Positive
- Model/prompt changes cannot silently regress quality
- Evaluation results provide a historical quality baseline for each release
- Forces the team to maintain and expand the evaluation dataset

### Trade-offs
- Additional release pipeline time (evaluation run duration)
- Benchmark dataset maintenance burden
- Initial investment to define quality thresholds per domain (security, performance, code quality)

### Current state
The evaluation framework is designed and the ADR is accepted. Implementation of the benchmark harness and CI integration is a follow-up milestone.
