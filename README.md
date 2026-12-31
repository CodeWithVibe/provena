# Provena

**English** · [中文](README.zh-CN.md)

Building a high-quality knowledge management system is the first task of any enterprise AI transformation. For agents to work deep inside an enterprise, they need an ontology and knowledge graph that capture the business semantics and the data layer behind them.

**Provena is a full-featured knowledge assistant and knowledge governance platform for compliance in financial institutions.**

**For business units,** Provena puts clause-level provenance at the centre. Using metadata filtering, hybrid retrieval and GraphRAG, it answers compliance questions with the lifecycle status, version, effective date, region and owner of every source. Every citation can be checked against the original, together with version differences, standard terms and the knowledge graph.

**For compliance management,** Provena governs every knowledge asset across its full lifecycle: creation, cataloguing and approval, ingestion and vector indexing, acceptance and release, entry into force, periodic review and withdrawal. Every role in knowledge governance has clear accountability: progress is tracked, fields can be corrected, every action is recorded, and the audit log keeps every change in full. The result:

- **Business finds the right answer:** grounded, traceable answers that respect version, region and access.
- **Compliance keeps knowledge governed:** every asset has an owner, a licence and a status, with measurable knowledge quality and adoption.
- **Audit can trace every source:** technology audit and internal audit can reconstruct every answer and every change.

**Provena: every answer knows where it comes from.**

> *Personal project simulation. No real financial institution, staff, customer or transaction data. Internal policies are simulated; external sources are public publications used under their published terms. Answers are not legal or compliance advice.*

| ▶ Watch the demos | 📖 Read the documentation | 💻 Run it on your computer |
|---|---|---|
| [Four videos, about 10 minutes](#demo-videos) | [Overview, user guide and architecture](docs/README.md) | [Local setup with one command](#run-it-locally) |

---

## Demo videos

Press play to watch in the page. The interface is in English with English and Chinese subtitles.

**01 · Business units get answers they can trace** · 2:09<br>Provenance, versions, regions, access and feedback

https://github.com/user-attachments/assets/826dd10c-5a7c-408c-b896-77c96a0d2be5

**02 · Compliance keeps knowledge governed** · 3:13<br>Lifecycle, cataloguing, acceptance, release and field changes

https://github.com/user-attachments/assets/15eb1437-bdef-42ef-9a39-28323d07e70c

**03 · Knowledge operations close every gap** · 2:00<br>Adoption metrics, knowledge quality, knowledge gaps and feedback

https://github.com/user-attachments/assets/07a2d1ba-45b5-40db-8360-d0167cb4ba00

**04 · Built to be audited, end to end** · 2:15<br>Parsing, indexing, release, retrieval evaluation and the audit log

https://github.com/user-attachments/assets/698ca8b2-8ec7-471a-a46b-7f38ab361b0d

## Highlights

- **Agentic retrieval workflow.** Each question is classified by intent, rewritten and expanded with standard terms and synonyms, routed to the right retrieval path, checked against the evidence, and then answered with citations, refused for lack of basis, or handed to a human consultation.
- **Governance-aware intelligent retrieval.** Classification, licence, lifecycle status, validity period and region are enforced as pre-retrieval metadata filters, so restricted or expired content never reaches the model. Restricted material is counted, never shown.
- **Hybrid retrieval with reranking.** Dense vector search and lexical matching run together, followed by a reranking model that orders passages by relevance.
- **GraphRAG on an explicit ontology.** A versioned ontology and knowledge graph of terms, entities and relations expand queries, connect related rules and explain answers in 2D and 3D views: the structured context agents need to reason about a business.
- **Version-aware, region-aware answers.** Answers follow the version in force on any chosen date, compare different versions and different regions side by side, and flag changes that are published but not yet effective.
- **Clause-level provenance.** Every point carries a numbered citation to the clause, version, effective date and owner. One click opens the original page with the passage highlighted, alongside the version comparison, glossary terms and graph.
- **Lifecycle status for every asset.** Draft, approved, pending effective, effective, superseded, expired, withdrawn and archived; date-driven statuses update automatically every day, with a calendar of effective, expiry and review dates.
- **Lifecycle workflow with clear accountability.** Request, cataloguing, approval, ingestion, acceptance, release and effect run as a tracked workflow; each role knows what it owns, every step is recorded, and work discussion stays with the request.
- **Data dictionary as the single source of truth.** One dictionary defines every metadata field, code and interface label, supports English and Chinese, and assigns each field to the party that fills it.
- **Retrieval evaluation.** Built on the RAGAS evaluation framework: context recall, context precision and answer correctness, plus correct refusals and permission leaks, which must always be zero. A categorised evaluation set, with expected sources and key points for every question, covers multi-hop, version, region, permission, refusal and prompt-injection cases and runs before every release. Live monitoring tracks no-evidence rate, sources per question and answer time.
- **Knowledge quality metrics.** Monthly answer sampling, sampled accuracy, useful-feedback rate, results by question category, and knowledge gaps mined from unanswered questions and consultations, each turned into a tracked request.
- **Adoption metrics.** Active users, question volume, first-contact resolution, consultation deflection, release-to-visible time, a usage funnel and before-and-after comparison: the measures that show whether the AI transformation is actually working.
- **Audit trail for technology audit and internal audit.** An append-only log records every action by every account, with before-and-after values for every change and the full evidence behind each answer.
- **Configurable models and storage.** Embedding, reranking, answer and helper models, plus document parser and chunking method, are set by purpose and can be switched or deployed on premises; knowledge, vectors and the graph live in replaceable stores.

## Architecture

```mermaid
flowchart TB
  subgraph OFF["Offline · Knowledge ingestion pipeline (on source change)"]
    direction LR
    A1["Source intake<br>new · revised"] --> A2["Metadata cataloguing<br>classification · licence<br>review and approval"] --> A3["Parsing and chunking<br>clause-level segments<br>metadata inheritance"] --> A4["Indexing<br>embeddings · full text<br>graph construction"] --> A5["Acceptance and release<br>retrievable upon release"]
  end
  subgraph KB["Knowledge base"]
    direction LR
    PG[("PostgreSQL + pgvector<br>assets · clauses<br>metadata · embeddings")] ~~~ NEO[("Neo4j<br>ontology<br>knowledge graph")]
  end
  subgraph ON["Online · Retrieval-augmented generation (per query)"]
    direction TB
    subgraph R1["Query understanding and retrieval"]
      direction LR
      Q(["User query"]) --> B1["Intent classification<br>off-topic handling"] --> B2["Query planning<br>term expansion<br>query decomposition"] --> B3["Governance pre-filtering<br>classification · licence<br>effective dates"] --> B4["Hybrid retrieval<br>keyword · vector · graph"]
    end
    subgraph R2["Evidence validation and grounded generation"]
      direction LR
      B5["RRF fusion and reranking<br>relevance scoring"] --> B6{"Evidence<br>sufficiency"}
      B6 -- sufficient --> B7["Grounded generation<br>LLM · evidence only"] --> ANS(["Answer with<br>clause-level citations"])
      B6 -- insufficient --> REF(["Decline to answer<br>suggest consultation"])
    end
    R1 --> R2
  end
  subgraph IMP["Continuous improvement"]
    direction LR
    C1["Evaluation and monitoring<br>retrieval evaluation<br>answer sampling"] --> C2["Knowledge gap review<br>unanswered · feedback<br>consultations"] --> C3["Change request<br>re-enters ingestion"]
  end
  OFF -- publish --> KB
  KB -- retrieve --> ON
  ON -- usage and feedback --> IMP
  classDef off fill:#e9f6f1,stroke:#5aa88c,color:#123f33
  classDef on fill:#eef0fc,stroke:#7f86d6,color:#262a63
  classDef gray fill:#ffffff,stroke:#a9b0ba,color:#2b323c
  class A1,A2,A3,A4,A5 off
  class Q,B1,B2,B3,B4,B5,B6,B7,ANS on
  class PG,NEO,REF,C1,C2,C3 gray
  style OFF fill:#f8fcfa,stroke:#b9d9cc,color:#1b2d4f
  style KB fill:#f7f7f8,stroke:#c9ccd1,color:#1b2d4f
  style ON fill:#fafaff,stroke:#c6c9ec,color:#1b2d4f
  style IMP fill:#f7f7f8,stroke:#c9ccd1,color:#1b2d4f
  style R1 fill:#ffffff,stroke:#dcdef4,color:#4a4f8a
  style R2 fill:#ffffff,stroke:#dcdef4,color:#4a4f8a
```

The system has an offline and an online part, joined by the knowledge base. **Offline ingestion** runs when a source is added or revised: metadata is catalogued and approved first, then the text is chunked by clause and indexed, and it becomes retrievable only after acceptance and release. **Online answering** runs for every query: query planning, governance pre-filtering, hybrid retrieval, reranking and an evidence check come before the answer is generated from the evidence. **Continuous improvement** measures retrieval evaluation, live monitoring, knowledge quality and adoption, and turns feedback and knowledge gaps into change requests that re-enter ingestion. A daily job keeps lifecycle status current, the audit log records every change, and each answer keeps its retrieval trace.

| Layer | Technology |
|---|---|
| Interfaces | React, TypeScript, Vite |
| Application service | FastAPI (Python): access control, workflow, metadata, evaluation, audit |
| Knowledge store and vector index | PostgreSQL with pgvector |
| Ontology and knowledge graph | Neo4j |
| Models | Embedding, reranking, answer and helper models, configured by purpose; any service with an OpenAI-compatible API, or models deployed on premises |

More: [Architecture and evaluation](docs/architecture.md).

## Run it locally

**Environment.** Docker, Python 3.12, Node.js 20 or later.

**Model and API key.** An answer model from any provider that offers an OpenAI-compatible API, with its API key. Model usage may be charged by the provider; please check its pricing.

1. Copy `.env.example` to `.env` and fill in `LLM_BASE_URL` and `LLM_API_KEY`. Without them, the common questions and the demo history still work from stored answers.
2. Run:

```bash
./app/start.sh
```

3. Open `http://127.0.0.1:15173` and sign in with one of the five demo accounts. Demo accounts need no password.

To use your own models and knowledge documents, see [Build your own assistant](docs/build-your-own.md).

## Documentation

| Document | Contents |
|---|---|
| [Overview](docs/overview.md) | Why knowledge governance decides enterprise AI, the governance model and what is new |
| [User guide](docs/user-guide.md) | Every screen and its main functions |
| [Build your own assistant](docs/build-your-own.md) | Your own models and knowledge documents |
| [Architecture and evaluation](docs/architecture.md) | Data, retrieval, graph, models and the evaluation method |
| [From prototype to production](docs/production.md) | Next steps toward enterprise deployment |

## Next steps

Provena is a personal development project. Its knowledge materials, demo accounts and statistics are simulated, and it has not undergone a formal model risk and security assessment. [From prototype to production](docs/production.md) discusses the next steps: integration with enterprise systems, testing in a secure environment, high-concurrency load testing and model assessment.

The author defined the requirements, business and governance design and data standards, and accepted every deliverable; the code was implemented with an AI coding assistant and is guarded by automated tests covering the APIs, access control and workflows.

## Licence

Code: MIT. Knowledge assets and simulated sources: CC BY 4.0. External sources remain under their own terms and are not redistributed.

## Contact

© 2026 CodeWithVibe. For questions, commercial use, licensing or collaboration: [github.com/CodeWithVibe](https://github.com/CodeWithVibe).
