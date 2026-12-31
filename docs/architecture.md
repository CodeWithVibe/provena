# Architecture and evaluation

**English** · [中文](architecture.zh-CN.md) · [Documentation](README.md) · [Project home](../README.md)

> Personal project simulation. This document describes the system's components and design choices; the overall diagram is on the [project home](../README.md#architecture).

## 1. System overview

| Layer | Components | Responsibility |
|---|---|---|
| Interfaces | React, TypeScript, Vite | Knowledge Assistant and Knowledge Management Platform; all text comes from the data dictionary |
| Application service | FastAPI (Python) | Identity and access, lifecycle workflow, metadata and field ownership, evaluation, adoption and quality metrics, audit log |
| Retrieval | Agentic retrieval pipeline | Intent classification, query planning, governance pre-filtering, hybrid retrieval, fusion and reranking, evidence sufficiency check |
| Knowledge store | PostgreSQL with pgvector | Knowledge assets, versions, clauses, chunks, metadata, vector and full-text indexes, workflow and logs |
| Graph | Neo4j | Ontology and knowledge graph |
| Models | Configured by purpose | Embedding, reranking, answer and helper models |

Design principle: access is enforced in the back end, and the front end shows only the menus and data the back end allows. The business-unit interface contains no internal tools.

## 2. Knowledge assets and metadata

**Three levels.** A knowledge asset is a document identity that persists across versions. A version carries its own lifecycle status and effective and expiry dates. Clauses and chunks are the units of evidence, with page numbers and coordinates for highlighting the original.

**Metadata inheritance.** Chunks inherit region, classification, lifecycle status and validity period from their version, so filters apply directly to every chunk without a lookup.

**Metadata standard and field ownership.** The metadata standard defines each field, its allowed values and the party that fills it. A field registry records the active fields; new fields are registered through a field change request, and their values are stored in an extension field that is displayed and compared like any other.

**Data dictionary.** Every code, enumeration, field and interface label comes from one data dictionary, which also generates the database constraints. Code, interface and documentation use the same words, in English and Chinese.

**Lifecycle status.** Draft, approved, pending effective, effective, superseded, expired, withdrawn and archived. A daily job updates status from dates and propagates it to chunks.

## 3. Agentic retrieval pipeline

**Offline and online.** Cataloguing, parsing, chunking, embedding and indexing are completed offline, before any question is asked. The stages below run online for every query, because retrieval and reranking take the query itself as input.

| Stage | Role |
|---|---|
| Intent classification | Separates policy questions from identity, small talk, help and out-of-scope questions; non-business questions get a direct reply, and repeated off-topic turns are closed politely |
| Query planning | Expands the query with standard terms and synonyms from the glossary; the helper model rewrites cross-language questions; region or version comparisons are split into sub-queries |
| Governance pre-filtering | Classification, licence, lifecycle status, validity date and region are pre-retrieval conditions; material outside the user's access is only counted |
| Hybrid retrieval | Keyword search (full-text index), vector search (pgvector) and graph search (clauses linked to the query's terms and their one-hop neighbours) run in parallel |
| Fusion and reranking | Reciprocal rank fusion (RRF) merges the three result lists; a reranking model then orders passages by relevance and keeps the most relevant |
| Evidence sufficiency | Passages below a relevance threshold are not used as evidence; without sufficient evidence the assistant refuses and suggests a consultation |
| Grounded generation | The answer model answers only from the given passages; citation numbers are renumbered in order of appearance; the question text is treated as data, not instructions |

Every answer keeps its retrieval trace: the expanded query, hits per path, the reranked passages and the cited evidence, visible in the interface and the audit trail.

## 4. Ontology and knowledge graph

**Ontology and graph are separate layers.** The ontology defines types; the graph holds instances. The ontology has two layers:

| Layer | Types |
|---|---|
| Knowledge layer | Asset, version, clause, external source, term, department, region, issuing body |
| Domain layer | Customer, legal person, trust, trust role, ownership concept, due diligence measure, risk factor, screening concept, governance concept |

Where the correspondence is clear, the ontology is aligned with FIBO, the Financial Industry Business Ontology.

**Where relations come from.** Has version, supersedes, has clause, refers to, applies in, owned by, based on, mentions and defined in are derived automatically from the catalogue. Domain relations such as variant of, part of, is a, triggers, requires, determines, leads to and applies to are curated, each with a basis clause.

**How it is updated.** Vector and full-text indexes are updated as sources are ingested; the graph is rebuilt from the catalogue when the demo data is initialised or reset.

**Three uses.** Query expansion (standard terms and synonyms), graph retrieval (clauses linked to a term's one-hop neighbours), and answer explanation (2D and 3D graph views).

## 5. Models

| Purpose | Notes |
|---|---|
| Embedding model | Embeds chunks and queries; runs locally; changing it requires a full re-index |
| Reranking model | Reorders the fused results; runs locally |
| Answer model | Writes grounded answers; any model service with an OpenAI-compatible API |
| Helper model | Cross-language query rewriting and evaluation scoring; configured separately from the answer model |

Model names are set in configuration, not in code or the interface. The tech team's Models and tools page registers the model used for each purpose, and every change is audited. Document parser and chunking method are registered the same way.

## 6. Evaluation framework

Evaluation works at four levels: retrieval evaluation and live monitoring measure technical quality, while knowledge quality and adoption measure business outcomes.

**Retrieval evaluation.** Built on the RAGAS evaluation framework:

| Metric | How it is judged |
|---|---|
| Context recall | The expected source is among the retrieved passages |
| Context precision | The answer cites the expected clause |
| Answer correctness | The helper model judges whether the answer covers the expected key points |
| Correct refusals | Refuses when there is no basis, no access or an injected instruction |
| Permission leaks | Retrieved evidence above the account's classification; must always be zero |

**Evaluation set.** A categorised set covering definitions, versions and dates, region comparison, multi-hop, external sources, permissions, metadata filters, lifecycle, refusal, prompt injection and intent. Each question specifies the asking account, the answer date, the expected sources and key points. Knowledge management maintains and versions the set; it runs before every release, and failed questions are shown by category.

**Live monitoring.** No-evidence rate, sources per question, answer time (median and 90th percentile), and questions where restricted content was filtered out.

**Knowledge quality.**

| Metric | Source |
|---|---|
| Sampled accuracy | Business answers sampled each month and judged by knowledge management |
| Useful-feedback rate | Useful / (useful + wrong) |
| Results by category | Evaluation results by question category |
| Knowledge gaps | Unanswered questions and consultations grouped by similarity, with the number of times asked |

**Adoption.**

| Metric | Source |
|---|---|
| Active users | Business-unit accounts that asked at least one question this month |
| First-contact resolution | Grounded answers not re-asked or escalated |
| Consultation deflection | Questions settled without a human consultation |
| Release to visible | Days from release until business units see the new version |
| Usage funnel | Asked, answered with sources, source viewed, marked useful, sent to consultation |

Quality and adoption metrics are computed from usage events and feedback records, shown on the adoption dashboard and the knowledge quality report, and can be exported as reports.

**Note.** The evaluation set was written within the project and serves regression testing; accuracy in production is measured by monthly answer sampling.

## 7. Audit log

| Field | Contents |
|---|---|
| Time | When the action occurred |
| Actor | The demo account, or the system and its component |
| Action | Sign-in, request, approval, cataloguing, ingestion, acceptance, release, rollback, field change, model configuration, reset and others |
| Object | Object type and identifier |
| Before, after | Complete values before and after the change |
| Reason | The reason given for returns, rollbacks and similar actions |

The log is append-only: the application offers no way to edit or delete entries. It can be searched by account, action, object and date, and exported. The retrieval trace and cited evidence of every answer are stored separately, supporting technology audit and internal audit.

## 8. Repository layout

```
app/        back end, front end and tests
knowledge/  data dictionary, metadata standard, workflow, glossary, ontology, evaluation set
sources/    simulated internal policies and the register of external sources
docs/       project documentation
```

---

© 2026 CodeWithVibe · [github.com/CodeWithVibe](https://github.com/CodeWithVibe)
