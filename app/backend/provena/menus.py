"""Left-sidebar menus per role. Labels are data dictionary keys (ui.menu.* / ui.group.*).

The backend returns only the menu of the signed-in role; business-unit menus contain no internal tools.
Item ids are also the route segments the backend allows for that role.
"""

ASSISTANT_MENU = [
    {"group": None, "items": ["new_question", "policy_updates", "my_consultations", "my_favourites"]},
]

_KNOWLEDGE_ASSETS_READ = ["asset_catalogue", "glossary", "knowledge_graph", "metadata_standard"]

PLATFORM_MENUS = {
    "VALUE_STREAM": [
        {"group": "knowledge_preparation", "items": ["to_submit", "to_approve", "lifecycle_management"]},
        {"group": "knowledge_assets", "items": _KNOWLEDGE_ASSETS_READ},
        {"group": "knowledge_operations", "items": ["policy_queries", "quality_report"]},
    ],
    "KNOWLEDGE_MANAGEMENT": [
        {"group": "knowledge_preparation",
         "items": ["to_catalogue", "to_accept", "lifecycle_management", "readiness_assessment"]},
        {"group": "knowledge_assets",
         "items": ["metadata_standard", "asset_catalogue", "glossary", "knowledge_graph"]},
        {"group": "knowledge_operations",
         "items": ["adoption_dashboard", "quality_report", "knowledge_gaps", "feedback_tickets", "term_graph_feedback", "audit_log"]},
    ],
    "TECH_TEAM": [
        {"group": "ingestion_work", "items": ["to_ingest", "parsing_check", "chunking_check", "index_build"]},
        {"group": "environments_releases", "items": ["test_environment", "release_records", "lifecycle_management"]},
        {"group": "platform_monitoring", "items": ["retrieval_quality", "system_status", "audit_log"]},
        {"group": "platform_configuration", "items": ["models_tools", "field_configuration"]},
        {"group": "knowledge_assets", "items": _KNOWLEDGE_ASSETS_READ},
    ],
}

# Workflow stages each party sees in its "For me" list
PARTY_STAGES = {
    "VS": ["SUBMISSION", "APPROVAL", "BACKFILL"],
    "KM": ["CATALOGUING", "ACCEPTANCE", "RELEASE", "ASSESSMENT", "ENABLEMENT"],
    "TT": ["INGESTION", "IMPLEMENTATION"],
}


def menu_for(role: str, interface: str) -> list[dict]:
    if interface == "ASSISTANT":
        return ASSISTANT_MENU
    return PLATFORM_MENUS[role]


def all_menu_keys() -> set[str]:
    keys = set()
    for menu in [ASSISTANT_MENU, *PLATFORM_MENUS.values()]:
        for g in menu:
            if g["group"]:
                keys.add(f"group.{g['group']}")
            keys.update(f"menu.{i}" for i in g["items"])
    return keys
