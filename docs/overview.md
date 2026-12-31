# Overview

**English** · [中文](overview.zh-CN.md) · [Documentation](README.md) · [Project home](../README.md)

> Personal project simulation. No real financial institution, staff, customer or transaction data.

## 1. Knowledge decides enterprise AI

Building a high-quality knowledge management system is the first task of any enterprise AI transformation. A large language model knows nothing about the enterprise on its own: which policy version is in force, which rule applies only in one region, which manual is open only to certain roles, which external source may be used only within its licence. Ungoverned knowledge fed to AI spreads errors faster and hides them better.

In compliance, knowledge fails in a few predictable ways:

- **Wrong version:** a superseded version is still cited, or a new rule is applied before it takes effect.
- **Wrong region:** enterprise or industry standards and regional regulation differ, and the answer does not say so.
- **No owner:** nobody knows who owns a document, when it is reviewed or who may change it.
- **Wrong audience:** restricted material reaches readers who are not entitled to it.
- **Beyond licence:** external material is used outside its licence terms.

None of these is about how well an answer is written; all of them are about knowledge governance. For agents to work deep inside an enterprise, they also need an ontology and knowledge graph that capture the business semantics, how rules relate to each other, and how they map to the data layer. That is where Provena starts: govern the knowledge first, and AI can answer accurately, run reliably and be audited clearly.

## 2. What Provena is

Provena is a full-featured knowledge assistant and knowledge governance platform for compliance in financial institutions. It has two interfaces:

| Interface | Used by | Purpose |
|---|---|---|
| Knowledge Assistant | Business units: relationship managers, due diligence analysts | Ask compliance questions and get traceable answers that respect version and access |
| Knowledge Management Platform | Compliance management: value stream, knowledge management, tech team | Govern knowledge assets across their lifecycle, measure quality and adoption, and audit |

Every knowledge asset carries metadata for version, lifecycle status, owner, classification, region and licence, and that metadata is enforced in every retrieval rather than applied afterwards.

**Provena: every answer knows where it comes from.**

## 3. For business units: answers you can trace

**Agentic retrieval workflow.** Every question is first routed by intent: greetings and out-of-scope questions get a direct reply, while policy questions go to query planning. The planner expands the prompt with standard terms and synonyms from the glossary and splits it by region or date into sub-queries. Under governance filters, keyword, vector and graph search then run in parallel; results are fused with RRF and reranked, and the evidence is checked. If it is sufficient, the assistant answers with clause citations; if not, it refuses and suggests a consultation.

**Governance-aware intelligent retrieval.** Access, licence, lifecycle status, validity date and region are pre-retrieval metadata filters. Material the user may not see never reaches the model; the answer only notes that some restricted sources were not shown. The same question can rest on different evidence for a relationship manager and a due diligence analyst, enforced by the back end.

**Versions and regions.** Answers follow the current version by default, or the version in force on any chosen date. Different versions and different regions can be compared side by side, and changes that are published but not yet effective are flagged.

**Clause-level provenance.** Every point carries a numbered citation to the clause, version, effective date and owner. Every citation can be checked against the original, together with version differences, standard terms and the knowledge graph.

**Feedback and consultation.** Users can mark an answer useful or wrong, or save it. An unsatisfactory answer can be sent as a policy query to the owning value stream, and problems with terms or the graph can be reported directly. All of this feeds the knowledge operations loop.

## 4. For compliance management: full lifecycle governance

Provena governs every knowledge asset across its full lifecycle: creation, cataloguing and approval, ingestion and vector indexing, acceptance and release, entry into force, periodic review and withdrawal.

**Three roles, clear accountability.**

| Role | Owns |
|---|---|
| Value stream | Content: requests for new knowledge, new versions, extensions, withdrawals, changes and field changes; approval of cataloguing; replies to policy queries |
| Knowledge management | Governance: cataloguing of metadata and licences, readiness assessment, acceptance and release decisions, quality and adoption |
| Tech team | Execution: parsing and chunking checks, vector index and graph, test environment, release and rollback, model configuration |

**Lifecycle status.** Draft, approved, pending effective, effective, superseded, expired, withdrawn and archived. Date-driven statuses update automatically every day; the lifecycle calendar marks effective, expiry and review dates, with reminders ahead of expiry and review.

**Tracked progress.** Every request has a progress bar showing the current step, the role handling it and the days spent there. Work discussion stays with the request, alongside system events.

**Correctable fields.** The data dictionary assigns every metadata field to the party that fills it. Others can only request a field correction, which the owner makes, and both values are recorded. The value stream can also request a new special field, which takes effect across the platform once approved.

**Acceptance criteria.** Knowledge management accepts an ingestion only after checking fields against the previous version, parsed clauses against the original, change markers against the revision table, and test questions against expected answers.

## 5. Knowledge operations: evaluation, quality and adoption

Knowledge operations measure at three levels: retrieval evaluation secures the technical quality of answers, while knowledge quality and adoption decide whether an AI transformation succeeds.

**Retrieval evaluation.** Built on the RAGAS evaluation framework, offline and live:

| Metric | Meaning |
|---|---|
| Context recall | The expected source is among the retrieved passages |
| Context precision | The answer cites the expected clause |
| Answer correctness | The answer covers the expected key points |
| Correct refusals | Refuses when there is no basis, no access or an injected instruction |
| Permission leaks | Restricted content appears in an answer; must always be zero |

Offline evaluation uses a categorised evaluation set covering definitions, versions and dates, region comparison, multi-hop, external sources, permissions, metadata filters, lifecycle, refusal, prompt injection and intent, with expected sources and key points for every question. Knowledge management maintains and versions the set; it runs before every release, and failed questions are shown by category. Live monitoring tracks the no-evidence rate, sources per question and answer time on real questions. Offline evaluation serves regression testing; accuracy in production is measured by monthly answer sampling.

**Adoption dashboard.** Headline metrics:

| Metric | Meaning |
|---|---|
| Active users | Business-unit accounts that asked at least one question this month |
| First-contact resolution | Grounded answers not re-asked or escalated |
| Consultation deflection | Questions settled without a human consultation |
| Sampled accuracy | Share judged correct in monthly answer sampling |
| Release to visible | Days from release until business units see the new version |

The dashboard also shows the usage trend, a before-and-after comparison, who asks and what; and the usage funnel from question to grounded answer, source viewed, marked useful and sent to consultation. The share of users viewing sources shows whether checking evidence has become a habit. The dashboard can be exported as a PDF report.

**Knowledge quality report.** Evaluation pass rate, citation accuracy, key-point coverage, permission leaks (which must stay at 0), useful-feedback rate, results by question category, and monthly answer sampling. The report can also be exported as a PDF for regular submission.

**Knowledge gaps.** Unanswered questions and consultations are grouped by similarity into knowledge gaps, each with the number of times it was asked. Recurring gaps become requests for new knowledge or new versions and are tracked through the lifecycle.

**Feedback by type.** Wrong-answer feedback becomes a feedback ticket, policy queries go to the value stream, and term and graph feedback goes to knowledge management; each is handled and recorded.

## 6. Audit and traceability

The audit log is append-only. It records the complete trail of every account: sign-in, requests, approvals, cataloguing, ingestion, acceptance, release, rollback, field changes and model configuration. Every change keeps its before-and-after values; every answer keeps its retrieval steps and cited evidence. The log can be searched by account, action, object and date, and exported.

This gives technology audit and internal audit precise provenance. For any answer, they can see which version and clause it relied on and who released it. For any change, they can see who changed what, when and why.

## 7. What is new

1. **Governance inside retrieval.** Access, licence, status, validity and region are mandatory conditions of every search, not interface filters.
2. **The clause as the unit of evidence.** Sources are chunked by clause and chunks inherit asset metadata, so every answer can be checked and audited point by point.
3. **Ontology-driven GraphRAG.** A versioned ontology and knowledge graph serve query expansion, graph retrieval and answer explanation, giving agents structured context about the business.
4. **Knowledge in time.** Any question can be answered as of any date, with version differences and advance notice of pending changes.
5. **Field-level accountability.** The data dictionary names the owner of each field, and corrections go through requests rather than direct edits.
6. **A closed improvement loop.** Offline ingestion, online answering and continuous improvement connect: feedback and gaps drive new knowledge into ingestion, and evaluation drives model and chunking adjustments.
7. **AI measured by business outcomes.** Beyond retrieval metrics: first-contact resolution, consultation deflection, sampled accuracy and knowledge gaps.
8. **Replaceable models.** Embedding, reranking, answer and helper models are set by purpose and can be switched or deployed on premises, with no lock-in to any provider.

## 8. Next steps

Provena is a personal development project. Its knowledge materials, demo accounts and statistics are simulated, and it has not undergone a formal model risk and security assessment. Integration with enterprise systems, testing in a secure environment, high-concurrency load testing and model assessment are discussed in [From prototype to production](production.md).

---

© 2026 CodeWithVibe · [github.com/CodeWithVibe](https://github.com/CodeWithVibe)
