# Build your own assistant

**English** · [中文](build-your-own.zh-CN.md) · [Documentation](README.md) · [Project home](../README.md)

Provena is not limited to financial compliance. Any industry whose work is grounded in policies, procedures, manuals and standards can use its own models and its own knowledge documents to build a governed, traceable knowledge assistant.

## 1. What you can change

| Part | Default | Can be replaced with |
|---|---|---|
| Answer model | The default model in the configuration | Any model service with an OpenAI-compatible API |
| Helper model | The default model in the configuration | The same, used for query expansion and evaluation scoring |
| Embedding and reranking models | Local open models | Other local models |
| Knowledge documents | Demo material | Documents from your own industry |

## 2. Connect your own models

Copy `.env.example` to `.env` in the project root and fill in:

| Setting | Meaning |
|---|---|
| `LLM_BASE_URL` | Address of the model service |
| `LLM_API_KEY` | Your API key; it stays in `.env` on your computer and is never uploaded |
| `ANSWER_MODEL` | Name of the model that writes answers |
| `HELPER_MODEL` | Name of the model for query expansion and evaluation scoring |
| `EMBED_MODEL`, `RERANK_MODEL` | Names of the local embedding and reranking models |

Run `./app/start.sh` again for the settings to take effect. Embedding and reranking run on your computer; only the few passages retrieved for each question are sent to the model service.

## 3. Add your own knowledge documents

You can add the policies, procedures, manuals or standards of your own industry. The system parses them, chunks them by clause, builds the vector index and the graph, and gives every document metadata such as version, owner, classification, licence and effective date. Retrieval filters on that metadata, and answers carry citations that can be checked against the original. Updates, entry into force, review and withdrawal are managed through the same lifecycle.

## 4. Adapt terms, ontology and fields

Terms, ontology, metadata fields and interface text are kept as files in the `knowledge/` folder and can be replaced with content from your own domain:

| File | Contents |
|---|---|
| `knowledge/standards/data_dictionary.yaml` | Data dictionary: every code, field and interface label, in English and Chinese |
| `knowledge/standards/metadata_standard_v1.3.yaml` | Metadata standard: field definitions, owners and allowed values |
| `knowledge/assets/glossary.yaml` | Glossary: standard terms, definitions and synonyms |
| `knowledge/assets/ontology.yaml` | Ontology: entity types and relation types |
| `knowledge/evaluation/eval_set_v2.yaml` | Evaluation set: questions, expected sources and key points |

New metadata fields can also be added inside the application through a field change request.

## 5. Notes

- **Document format:** text-based PDF. Scanned documents need text recognition first; documents with numbered clauses or sections work best.
- **Licence:** add only documents you are entitled to use.
- **Cost:** model usage is charged by your model service; please check its pricing.
- **Embedding model:** changing the embedding model requires rebuilding the whole index.
- **Disclaimer:** answers are for reference only and are not professional advice.

---

© 2026 CodeWithVibe · [github.com/CodeWithVibe](https://github.com/CodeWithVibe)
