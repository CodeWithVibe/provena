# User guide

**English** · [中文](user-guide.zh-CN.md) · [Documentation](README.md) · [Project home](../README.md)

> Personal project simulation. This guide lists the main functions of every screen for quick reference; for a full walkthrough, see the [demo videos](../README.md#demo-videos).

## 1. Getting started

| Step | What to do |
|---|---|
| Start | Run the project as described on the [project home](../README.md#run-it-locally), then open `http://127.0.0.1:15173` |
| Sign in | Choose one of the five demo accounts on the sign-in page; no password is needed |
| Language | Switch between English and Chinese from the top bar; the whole application follows |
| Sign out | Click the account name in the top bar and choose Sign out |

| Demo account | Department | Interface | Visible classification |
|---|---|---|---|
| Relationship Manager | Corporate Banking | Knowledge Assistant | General and below |
| CDD Analyst | Operations | Knowledge Assistant | Restricted and below |
| Value Stream | Risk & Compliance | Knowledge Management Platform | All |
| Knowledge Management | Risk & Compliance | Knowledge Management Platform | All |
| Tech Team | Knowledge & Data Engineering | Knowledge Management Platform | All |

## 2. Knowledge Assistant

For the Relationship Manager and CDD Analyst accounts.

### Sidebar

| Function | Purpose |
|---|---|
| New question | Start a new conversation |
| Policy updates | Recent new versions and changes, with clause-level edits |
| My consultations | Policy queries you submitted and their replies |
| My favourites | Answers you saved |
| History | Past conversations for today, this week and all time |

### Question box

| Function | Purpose |
|---|---|
| Common questions | Insert a typical question with one click |
| Region | Choose one region, or two or more to compare them |
| Version | Current version, the version in force on a chosen date, or the current version compared with the next one to take effect |

### Answer

| Function | Purpose |
|---|---|
| Retrieval steps | Expand to see understanding, filters, hybrid search and reranking |
| Numbered citations | Click a number to open its source on the right |
| Version notice | Changes related to the question that are not yet effective |
| Restricted sources notice | How many related documents are outside your access |
| Follow-up questions | Two suggested next questions |
| Favourite, Copy | Save or copy the answer |
| Useful, Wrong | Give feedback; add a reason when marking an answer wrong |
| Ask Compliance | Send the question to the owning value stream |

### Side panel

| Tab | Purpose |
|---|---|
| Sources | Cited clause, version, effective date and owner; the original page with the passage highlighted, which can be enlarged |
| Terms | Standard terms, definitions, synonyms and regional variants; submit term feedback |
| Graph | The knowledge graph around the answer, in 2D or full-screen 3D; submit graph feedback |
| Consult | Write and submit a policy query |

## 3. Value stream

Owns knowledge content: raises requests, approves cataloguing and answers policy queries.

| Group | Function | Purpose |
|---|---|---|
| Knowledge Preparation | To submit | Draft and submit requests for new knowledge, new versions, extensions, withdrawals, changes and field changes |
| | To approve | Approve cataloguing by knowledge management, or return it with a reason |
| | Lifecycle management | Progress, lifecycle status and calendar of all requests |
| Knowledge Assets | Asset catalogue, Glossary, Knowledge graph, Metadata standard | View released knowledge assets and standards |
| Knowledge Operations | Policy queries | Reply to policy queries from business units |
| | Knowledge quality report | Quality metrics and sampling results |

## 4. Knowledge management

Owns knowledge governance: cataloguing, acceptance, release and operations.

| Group | Function | Purpose |
|---|---|---|
| Knowledge Preparation | To catalogue | Complete metadata, classification and licence, then send for approval |
| | To accept | Check fields, clauses against the original, the revision table and test questions; release or return |
| | Lifecycle management | Progress, lifecycle status and calendar of all requests |
| | Readiness assessment | Assess whether the knowledge base is ready to go live; export a report |
| Knowledge Assets | Metadata standard | Field definitions, the party that fills each field, and allowed values |
| | Asset catalogue | All knowledge assets with versions, status and owner |
| | Glossary, Knowledge graph | Standard terms, synonyms and graph relations |
| Knowledge Operations | Adoption and usage | Active users, first-contact resolution, consultation deflection and trends; export a report |
| | Knowledge quality report | Evaluation results, citation accuracy, key-point coverage, permission leaks and answer sampling; export a report |
| | Knowledge gaps | Unanswered questions and consultations grouped into gaps, which can become requests |
| | Feedback tickets | Handle wrong-answer feedback from business units |
| | Term and graph feedback | Handle feedback on terms and the graph |
| | Audit log | Search and export every recorded action |

## 5. Tech team

Owns technical execution: ingestion, indexing, release and platform configuration.

| Group | Function | Purpose |
|---|---|---|
| Ingestion Work | To ingest | Upload files and complete parsing, chunking, indexing and graph building |
| | Parsing check | Compare parsed clauses with the original, page by page |
| | Chunking check | Check clause-level chunks and the metadata they inherit |
| | Index build | Vector coverage and rebuilding of missing vectors |
| Environments and Releases | Test environment | See which chunks a test question retrieves before release |
| | Release records | Execute releases; roll back before the effective date, with a reason |
| | Lifecycle management | Progress, lifecycle status and calendar of all requests |
| Platform Monitoring | Retrieval quality | Offline evaluation and live metrics; failed questions by category |
| | System status | Database and graph store status; model calls and monthly usage |
| | Audit log | Search and export every recorded action |
| Platform Configuration | Models and tools | Register embedding, reranking, answer and helper models, document parser and chunking method by purpose; changes are audited |
| | Field configuration | Fields registered under the metadata standard; new fields are registered through a field change |
| Knowledge Assets | Asset catalogue, Glossary, Knowledge graph, Metadata standard | View released knowledge assets and standards |

## 6. Common functions

| Function | Where | Purpose |
|---|---|---|
| Bell | Top bar | Three kinds of notice: For me, Date reminders and Progress updates |
| Request details | Platform lists | Progress bar with the current step and days spent; Field compare, Source compare and Work discussion open on the right |
| Field correction | Request details | Request a correction to a field filled by another party; the owner makes the change |
| Lifecycle calendar | Lifecycle management | Effective, expiry and review dates |
| Language | Top bar | Switch between English and Chinese |
| Style | Top bar | Switch between Light and Dark |
| Help | Bottom left | Getting started, Features, Build your own, About and Contact the author; content follows the current role |

---

© 2026 CodeWithVibe · [github.com/CodeWithVibe](https://github.com/CodeWithVibe)
