-- Provena relational schema (metadata standard v1.3).
-- Placeholders "enum:NAME" and "array:NAME" in double braces expand to data dictionary enum values.
-- Enum values therefore cannot drift from the data dictionary.

CREATE EXTENSION IF NOT EXISTS vector;

-- Reference data ------------------------------------------------------------
CREATE TABLE account (
    account_id          text PRIMARY KEY,
    role                text NOT NULL CHECK (role IN {{enum:role}}),
    department          text NOT NULL CHECK (department IN {{enum:department}}),
    interface           text NOT NULL CHECK (interface IN {{enum:interface}}),
    party               text CHECK (party IN {{enum:party}}),
    max_classification  text NOT NULL CHECK (max_classification IN {{enum:classification}})
);

CREATE TABLE metadata_standard_version (
    standard_version    text PRIMARY KEY,
    status              text NOT NULL CHECK (status IN {{enum:standard_status}}),
    effective_date      date
);

-- Field registry: every metadata field, core or extension (drives forms and filters)
CREATE TABLE field_registry (
    entity              text NOT NULL,
    field_code          text NOT NULL,
    scope               text NOT NULL CHECK (scope IN {{enum:field_scope}}),
    data_type           text NOT NULL,
    enum_code           text,
    filled_by           text NOT NULL CHECK (filled_by IN {{enum:party}}),
    required            boolean NOT NULL DEFAULT false,
    filterable          boolean NOT NULL DEFAULT false,
    value_stream        text CHECK (value_stream IN {{enum:department}}),
    status              text NOT NULL CHECK (status IN {{enum:field_status}}),
    standard_version    text NOT NULL REFERENCES metadata_standard_version,
    label_en            text,                       -- labels of fields added by a field change (others: data dictionary)
    label_zh            text,
    request_id          text,                       -- the field change that added it
    PRIMARY KEY (entity, field_code)
);

CREATE TABLE workflow_transition (
    request_type        text NOT NULL CHECK (request_type IN {{enum:request_type}}),
    from_stage          text NOT NULL CHECK (from_stage IN {{enum:workflow_stage}}),
    action              text NOT NULL CHECK (action IN {{enum:workflow_action}}),
    actor_party         text NOT NULL CHECK (actor_party IN {{enum:party}}),
    to_stage            text NOT NULL CHECK (to_stage IN {{enum:workflow_stage}}),
    PRIMARY KEY (request_type, from_stage, action, actor_party)
);

-- Knowledge assets -----------------------------------------------------------
CREATE TABLE asset (
    asset_id            text PRIMARY KEY,
    asset_type          text NOT NULL CHECK (asset_type IN {{enum:asset_type}}),
    owner_dept          text NOT NULL CHECK (owner_dept IN {{enum:department}}),
    steward_dept        text NOT NULL CHECK (steward_dept IN {{enum:department}}),
    sme                 text
);

CREATE TABLE asset_version (
    version_id               text PRIMARY KEY,
    asset_id                 text NOT NULL REFERENCES asset,
    title_en                 text NOT NULL,
    title_zh                 text,
    normative_status         text NOT NULL CHECK (normative_status IN {{enum:normative_status}}),
    business_domain          text[] NOT NULL CHECK (business_domain <@ {{array:business_domain}}),
    region                   text[] NOT NULL CHECK (region <@ {{array:region}}),
    language                 text NOT NULL CHECK (language IN {{enum:language}}),
    subject_tags             text[] NOT NULL DEFAULT '{}',
    version_number           text NOT NULL,
    change_type              text CHECK (change_type IN {{enum:change_type}}),
    revision_table           jsonb,
    supersedes               text REFERENCES asset_version,
    superseded_by            text REFERENCES asset_version,
    lifecycle_status         text NOT NULL CHECK (lifecycle_status IN {{enum:lifecycle_status}}),
    effective_date           date,
    expiry_date              date,
    withdrawal_date          date,
    withdrawal_reason        text CHECK (withdrawal_reason IN {{enum:withdrawal_reason}}),
    review_cycle             integer,
    next_review_date         date,
    last_review_date         date,
    retention_period         integer,
    archive_date             date,
    source_type              text NOT NULL CHECK (source_type IN {{enum:source_type}}),
    issuing_body             text,
    source_reference         text,
    retrieval_date           date,
    licence_type             text NOT NULL CHECK (licence_type IN {{enum:licence_type}}),
    ai_use_permitted         text NOT NULL CHECK (ai_use_permitted IN {{enum:yes_no_conditional}}),
    redistribution_permitted text NOT NULL CHECK (redistribution_permitted IN {{enum:yes_no}}),
    licence_review_status    text NOT NULL CHECK (licence_review_status IN {{enum:licence_review_status}}),
    classification           text NOT NULL CHECK (classification IN {{enum:classification}}),
    contains_personal_data   text NOT NULL DEFAULT 'NO' CHECK (contains_personal_data = 'NO'),
    file_format              text,
    page_count               integer,
    checksum_sha256          text,
    machine_readability      text CHECK (machine_readability IN {{enum:machine_readability}}),
    extraction_quality       text CHECK (extraction_quality IN {{enum:extraction_quality}}),
    ingestion_status         text NOT NULL DEFAULT 'PENDING' CHECK (ingestion_status IN {{enum:ingestion_status}}),
    index_status             text NOT NULL DEFAULT 'NOT_INDEXED' CHECK (index_status IN {{enum:index_status}}),
    embedding_model          text,
    chunk_count              integer,
    ext                      jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX asset_version_asset_idx ON asset_version (asset_id);

CREATE TABLE clause (
    version_id          text NOT NULL REFERENCES asset_version,
    clause_no           text NOT NULL,
    heading_path        text,
    page                integer NOT NULL,
    bbox                jsonb,
    change_marker       text NOT NULL DEFAULT 'UNCHANGED' CHECK (change_marker IN {{enum:change_marker}}),
    linked_terms        text[] NOT NULL DEFAULT '{}',
    PRIMARY KEY (version_id, clause_no)
);

CREATE TABLE chunk (
    chunk_id            text PRIMARY KEY,
    text                text NOT NULL,
    asset_id            text NOT NULL REFERENCES asset,
    version_id          text NOT NULL REFERENCES asset_version,
    clause_no           text,
    page                integer NOT NULL,
    bbox                jsonb,
    region              text[] NOT NULL CHECK (region <@ {{array:region}}),
    classification      text NOT NULL CHECK (classification IN {{enum:classification}}),
    lifecycle_status    text NOT NULL CHECK (lifecycle_status IN {{enum:lifecycle_status}}),
    effective_from      date,
    effective_to        date,
    ext                 jsonb NOT NULL DEFAULT '{}',
    embedding           vector(1024),
    tsv                 tsvector GENERATED ALWAYS AS (to_tsvector('english', text)) STORED
);
CREATE INDEX chunk_filter_idx ON chunk (lifecycle_status, classification);
CREATE INDEX chunk_tsv_idx ON chunk USING gin (tsv);

CREATE TABLE term (
    term_id             text PRIMARY KEY,
    name_en             text NOT NULL,
    name_zh             text,
    definition_en       text NOT NULL,
    definition_zh       text,
    synonyms            text[] NOT NULL DEFAULT '{}',
    standard_term       text,
    region              text[] NOT NULL CHECK (region <@ {{array:region}}),
    source_clause       text,
    status              text NOT NULL CHECK (status IN {{enum:term_status}}),
    glossary_version    text NOT NULL,
    last_reviewed       date,
    sme                 text
);

-- Work items -----------------------------------------------------------------
CREATE SEQUENCE request_seq;
CREATE TABLE request (
    request_id           text PRIMARY KEY,
    request_type         text NOT NULL CHECK (request_type IN {{enum:request_type}}),
    workflow_stage       text NOT NULL CHECK (workflow_stage IN {{enum:workflow_stage}}),
    owner_dept           text NOT NULL CHECK (owner_dept IN {{enum:department}}),
    current_handler_dept text CHECK (current_handler_dept IN {{enum:department}}),
    return_count         integer NOT NULL DEFAULT 0,
    asset_id             text REFERENCES asset,
    version_id           text REFERENCES asset_version,
    title                text NOT NULL,
    details              jsonb NOT NULL DEFAULT '{}',      -- proposed metadata by field code (metadata standard)
    created_by           text NOT NULL REFERENCES account,
    created_at           timestamptz NOT NULL DEFAULT now(),
    updated_at           timestamptz NOT NULL DEFAULT now()
);

-- The uploaded file of a request (one per request; replaced on re-upload)
CREATE TABLE request_file (
    file_id             bigserial PRIMARY KEY,
    request_id          text NOT NULL REFERENCES request ON DELETE CASCADE,
    file_name           text NOT NULL,
    size_bytes          integer NOT NULL,
    content             bytea NOT NULL,
    uploaded_at         timestamptz NOT NULL DEFAULT now()
);

-- Discussion about one request; kept as audit evidence. kind SYSTEM = automatic note (e.g. a return reason)
CREATE TABLE discussion_message (
    message_id          bigserial PRIMARY KEY,
    request_id          text NOT NULL REFERENCES request ON DELETE CASCADE,
    account_id          text REFERENCES account,
    kind                text NOT NULL DEFAULT 'USER' CHECK (kind IN {{enum:message_kind}}),
    text                text NOT NULL,
    text_en             text,                             -- English version of seeded demo messages
    created_at          timestamptz NOT NULL DEFAULT now()
);

-- Usage events from the assistant (e.g. a source opened), for the adoption funnel
CREATE TABLE usage_event (
    event_id            bigserial PRIMARY KEY,
    account_id          text NOT NULL REFERENCES account,
    kind                text NOT NULL CHECK (kind IN {{enum:usage_event_kind}}),
    turn_id             bigint,
    created_at          timestamptz NOT NULL DEFAULT now()
);

-- Knowledge Management's disposition of a knowledge gap or a feedback ticket
CREATE TABLE ops_item (
    kind                text NOT NULL CHECK (kind IN {{enum:ops_kind}}),
    item_key            text NOT NULL,
    status              text NOT NULL CHECK (status IN {{enum:ops_status}}),
    action              text CHECK (action IN {{enum:ops_action}}),
    note                text,
    question            text,
    account_id          text REFERENCES account,
    request_id          text,                       -- the draft request created for the value stream
    updated_at          timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (kind, item_key)
);

-- Models and tools per pipeline slot; one active entry per slot. Keys stay in the server environment, never here.
CREATE TABLE model_registry (
    model_id            bigserial PRIMARY KEY,
    slot                text NOT NULL CHECK (slot IN {{enum:model_slot}}),
    name                text NOT NULL,
    location            text NOT NULL CHECK (location IN {{enum:model_location}}),
    endpoint            text,
    note                text,
    active              boolean NOT NULL DEFAULT false,
    added_by            text REFERENCES account,
    created_at          timestamptz NOT NULL DEFAULT now(),
    UNIQUE (slot, name)
);

-- A correction asks the party that fills a field to fix it; the request stays at its current step
CREATE TABLE correction (
    correction_id       bigserial PRIMARY KEY,
    request_id          text NOT NULL REFERENCES request,
    field_code          text NOT NULL,
    to_party            text NOT NULL CHECK (to_party IN {{enum:party}}),
    to_dept             text NOT NULL CHECK (to_dept IN {{enum:department}}),
    reason              text NOT NULL,
    status              text NOT NULL CHECK (status IN {{enum:correction_status}}),
    raised_by           text NOT NULL REFERENCES account,
    raised_at           timestamptz NOT NULL DEFAULT now(),
    resolved_by         text REFERENCES account,
    resolved_at         timestamptz,
    reply               text,
    old_value           jsonb,
    new_value           jsonb
);

-- Small runtime settings (e.g. the demo clock)
CREATE TABLE app_setting (
    key                 text PRIMARY KEY,
    value               text
);

-- Evaluation set versions: Knowledge Management maintains the questions; the tech team runs them as regression
CREATE TABLE eval_set (
    eval_version        text PRIMARY KEY,
    status              text NOT NULL CHECK (status IN {{enum:eval_set_status}}),
    questions           jsonb NOT NULL,
    note                text,
    uploaded_by         text REFERENCES account,
    uploaded_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE release (
    release_id          text PRIMARY KEY,
    request_id          text NOT NULL REFERENCES request,
    status              text NOT NULL CHECK (status IN {{enum:release_status}}),
    created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE consultation (
    consultation_id     text PRIMARY KEY,
    type                text NOT NULL CHECK (type IN {{enum:consultation_type}}),
    status              text NOT NULL CHECK (status IN {{enum:consultation_status}}),
    created_by          text NOT NULL REFERENCES account,
    handler_dept        text CHECK (handler_dept IN {{enum:department}}),
    question            text NOT NULL,
    related             jsonb NOT NULL DEFAULT '{}',
    reply               text,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now()
);

-- Operation log: who did what, when, to which object, with before/after values and reason.
-- actor_account is stored; the display "name (department)" is rendered from the data dictionary.
CREATE TABLE audit_log (
    log_id              bigserial PRIMARY KEY,
    occurred_at         timestamptz NOT NULL DEFAULT now(),
    actor_kind          text NOT NULL CHECK (actor_kind IN {{enum:actor_kind}}),
    actor_account       text REFERENCES account,
    actor_component     text,
    action              text NOT NULL CHECK (action IN {{enum:audit_action}}),
    object_type         text,
    object_id           text,
    before_value        jsonb,
    after_value         jsonb,
    reason              text
);

-- Assistant conversations: history, favourites and feedback (also the source of the adoption dashboard)
CREATE TABLE conversation (
    conversation_id     text PRIMARY KEY,
    account_id          text NOT NULL REFERENCES account,
    title               text NOT NULL,
    pinned              boolean NOT NULL DEFAULT false,
    hidden_at           timestamptz,               -- removed from the user's list; kept for audit
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE qa_turn (
    turn_id             bigserial PRIMARY KEY,
    conversation_id     text NOT NULL REFERENCES conversation ON DELETE CASCADE,
    question            text NOT NULL,
    as_of               date NOT NULL,
    regions             text[] NOT NULL DEFAULT '{}',
    version_mode        text NOT NULL CHECK (version_mode IN {{enum:version_mode}}),
    answer              jsonb NOT NULL,
    refused             boolean NOT NULL,
    intent              text NOT NULL DEFAULT 'POLICY_QUESTION' CHECK (intent IN {{enum:question_intent}}),
    starred             boolean NOT NULL DEFAULT false,
    feedback            text CHECK (feedback IN {{enum:answer_feedback}}),
    feedback_note       text,
    km_review           text CHECK (km_review IN {{enum:review_verdict}}),   -- monthly answer sampling by Knowledge Management
    km_reviewed_by      text REFERENCES account,
    created_at          timestamptz NOT NULL DEFAULT now()
);
