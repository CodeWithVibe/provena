# From prototype to production

**English** · [中文](production.zh-CN.md) · [Documentation](README.md) · [Project home](../README.md)

> Personal project simulation. This document explains what else is needed to use Provena in a real enterprise.

## 1. Scope of this project

Provena is a personal development project. It fully implements the core design of knowledge governance, traceable answers, evaluation and audit, but the following are simulated:

| Part | Current state |
|---|---|
| Knowledge materials | Simulated internal policies and public external sources |
| Users and accounts | Five demo accounts, signed in without passwords |
| Statistics | The adoption and quality dashboards include a simulated baseline |
| Environment | Runs on a single machine |

These principles stay the same in production: governance conditions are enforced inside retrieval; the clause is the unit of evidence; each field has one filling party; release decisions and release execution are separate; every action and every answer is traceable.

## 2. Integration with enterprise systems

| System | What is needed |
|---|---|
| Identity | Single sign-on with multi-factor authentication; roles, departments and access synchronised from the HR system, replacing demo accounts |
| Document and policy management | Act as a governance layer over existing systems, synchronising files and approvals instead of replacing them |
| Workplace tools | Send tasks, reminders and consultation replies to the tools people already use |
| Data and reporting | Feed adoption and quality metrics into the enterprise data platform and management reports |
| Document formats | Add parsing for scanned documents, tables and word-processing files, with human checks at ingestion |

## 3. Secure testing environment

| Area | What is needed |
|---|---|
| Separate environments | Development, test and production kept apart; tests use masked or simulated data |
| Personal data | Detect and mask personal data in questions; set retention periods for conversation records |
| Model calls | Send only the few retrieved passages; the model service must pass the enterprise's third-party risk review and data processing agreement, or be privately hosted |
| Audit storage | Keep the audit log in tamper-evident, append-only storage, retained and exported under records rules |
| Security testing | Test before go-live, including prompt injection and access bypass |

## 4. Performance and load testing

| Area | What is needed |
|---|---|
| Scale | As the knowledge base grows, add an approximate nearest-neighbour index for vector search and partition by region and classification |
| High concurrency | Simulate many users asking at once; measure answer time, throughput and model rate limits |
| Incremental ingestion | Support bulk import, incremental updates and re-indexing without interrupting the live service |
| High availability | Multiple instances, database failover, regular backups and recovery drills |

## 5. Model risk and security assessment

| Area | What is needed |
|---|---|
| Before go-live | Independent validation and approval under the enterprise's model risk policy |
| Ongoing monitoring | Re-run the evaluation set regularly; watch for quality decline and for differences when a model changes |
| Replaceable models | No lock-in to any provider; compare a new model against the evaluation set in the test environment before switching, and keep the results |
| Wider evaluation | Extend the evaluation set with real business questions, add metrics such as faithfulness, and sample more answers by hand |

## 6. Operations

| Area | What is needed |
|---|---|
| Monitoring and alerts | Service status, answer time, no-evidence rate and model usage, with alerts |
| Emergency release | A fast release path with two-person review and a review afterwards |
| Cost | Track model usage and cost by department, with budgets |
| Rollout | Start with a pilot department, measure a baseline before go-live, and decide on wider rollout from first-contact resolution, consultation deflection and sampled accuracy |

---

© 2026 CodeWithVibe · [github.com/CodeWithVibe](https://github.com/CodeWithVibe)
