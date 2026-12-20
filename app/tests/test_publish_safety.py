"""Pre-commit scan: no secrets, personal paths or private words in files that would be published.

Private words are listed (one per line) in ../provena-private/sensitive_words.txt, which never enters Git.
"""
import re
import subprocess

from provena.config import REPO_ROOT

PRIVATE_LIST = REPO_ROOT.parent / "provena-private" / "sensitive_words.txt"
PATTERNS = [
    re.compile(r"/home/[a-z]"),                 # personal absolute paths
    re.compile(r"[A-Za-z]:\\\\Users\\\\"),      # Windows user paths
    re.compile(r"sk-[A-Za-z0-9]{20,}"),         # API keys
]


def _published_files():
    out = subprocess.run(["git", "ls-files", "--cached", "--others", "--exclude-standard"],
                         cwd=REPO_ROOT, capture_output=True, text=True, check=True).stdout
    return [REPO_ROOT / p for p in out.splitlines() if (REPO_ROOT / p).is_file()]


def test_env_file_is_ignored():
    files = {p.name for p in _published_files()}
    assert ".env" not in files and "CLAUDE.md" not in files


def test_no_secrets_paths_or_private_words():
    words = []
    if PRIVATE_LIST.exists():
        words = [w.strip().lower() for w in PRIVATE_LIST.read_text(encoding="utf-8").splitlines() if w.strip()]
    for path in _published_files():
        if path.suffix in {".png", ".jpg", ".pdf", ".ico", ".woff2"} or path.name == "package-lock.json":
            continue
        text = path.read_text(encoding="utf-8", errors="ignore")
        for p in PATTERNS:
            assert not p.search(text), f"{path.relative_to(REPO_ROOT)}: {p.pattern}"
        low = text.lower()
        for w in words:
            assert w not in low, f"{path.relative_to(REPO_ROOT)} contains a private word"
