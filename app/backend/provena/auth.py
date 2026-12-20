"""Demo sign-in and backend permission checks.

Every protected endpoint resolves the account from the token and checks role, interface and
classification on the server; the frontend only hides what the backend already refuses.
"""
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from . import knowledge
from .config import settings

_bearer = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class Account:
    account_id: str
    role: str
    department: str
    interface: str
    party: str | None
    max_classification: str

    @property
    def visible_classifications(self) -> list[str]:
        order = knowledge.demo_accounts()["classification_order"]
        return order[: order.index(self.max_classification) + 1]


def get_account(account_id: str) -> Account | None:
    for a in knowledge.demo_accounts()["accounts"]:
        if a["account_id"] == account_id:
            return Account(a["account_id"], a["role"], a["department"], a["interface"],
                           a.get("party"), a["max_classification"])
    return None


def all_accounts() -> list[Account]:
    return [get_account(a["account_id"]) for a in knowledge.demo_accounts()["accounts"]]


def issue_token(account: Account) -> str:
    s = settings()
    if not s.provena_jwt_secret:
        raise RuntimeError("PROVENA_JWT_SECRET is not set; run `python -m provena.cli init-env`")
    exp = datetime.now(timezone.utc) + timedelta(hours=s.token_hours)
    return jwt.encode({"sub": account.account_id, "exp": exp}, s.provena_jwt_secret, algorithm="HS256")


def error(status: int, code: str, **extra) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, **extra})


def current_account(creds: HTTPAuthorizationCredentials | None = Depends(_bearer)) -> Account:
    if creds is None:
        raise error(401, "error.unauthorised")
    try:
        payload = jwt.decode(creds.credentials, settings().provena_jwt_secret, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise error(401, "error.unauthorised")
    account = get_account(payload.get("sub", ""))
    if account is None:
        raise error(401, "error.unauthorised")
    return account


def require_interface(interface: str):
    def dep(account: Account = Depends(current_account)) -> Account:
        if account.interface != interface:
            raise error(403, "error.forbidden")
        return account
    return dep


def require_party(*parties: str):
    def dep(account: Account = Depends(current_account)) -> Account:
        if account.party not in parties:
            raise error(403, "error.forbidden")
        return account
    return dep
