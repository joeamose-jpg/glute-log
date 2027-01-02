"""Fail-closed publisher for the single configured private GitHub repository."""
from __future__ import annotations

import base64
import json
from typing import Any

from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .validation import MAX_DOCUMENT_BYTES

GITHUB_OWNER = "joeamose-jpg"
GITHUB_REPOSITORY = "glute-log-checkins"
GITHUB_API = "https://api.github.com"
GITHUB_REPO_URL = f"{GITHUB_API}/repos/{GITHUB_OWNER}/{GITHUB_REPOSITORY}"
GITHUB_CONTENT_URL = f"{GITHUB_REPO_URL}/contents/summary.json"


class GitHubPublishError(Exception):
    """A deliberately non-sensitive publishing or validation failure."""

    def __init__(self, reason: str = "publish_failed") -> None:
        super().__init__(reason)
        self.reason = reason


def _headers(token: str) -> dict[str, str]:
    return {
        "Accept": "application/vnd.github+json",
        "Authorization": f"Bearer {token}",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "Glute-Log-Home-Assistant",
    }


async def async_validate_private_repository(hass: Any, token: str) -> None:
    """Check that the fixed repository is reachable and private; never follow redirects."""
    session = async_get_clientsession(hass)
    try:
        async with session.get(
            GITHUB_REPO_URL, headers=_headers(token), allow_redirects=False
        ) as response:
            if 300 <= response.status < 400:
                raise GitHubPublishError("redirect_rejected")
            if response.status in (401, 403):
                raise GitHubPublishError("invalid_auth")
            if response.status == 404:
                raise GitHubPublishError("repository_not_found")
            if response.status != 200:
                raise GitHubPublishError("cannot_connect")
            details = await response.json()
            if not isinstance(details, dict) or details.get("private") is not True:
                raise GitHubPublishError("repository_not_private")
    except GitHubPublishError:
        raise
    except Exception as err:
        raise GitHubPublishError("cannot_connect") from err


class GitHubSummaryPublisher:
    """Update only summary.json after re-verifying repository privacy on every publish."""

    def __init__(self, hass: Any, token: str) -> None:
        self.hass = hass
        self._token = token

    async def async_publish(self, summary: dict[str, Any], published_at: str) -> None:
        # This is the exact, validated allow-list accepted by the receiver, plus minimal metadata.
        document = {
            "schema_version": 3 if "full_health" in summary["data"] else 2 if "food_log" in summary["data"] else 1,
            "published_at": published_at,
            "summary": {
                "source_id": summary["source_id"],
                "updated_at": summary["updated_at"],
                "data": dict(summary["data"]),
            },
        }
        serialized = json.dumps(document, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        if len(serialized) > MAX_DOCUMENT_BYTES:
            raise GitHubPublishError("document_too_large")
        content = base64.b64encode(serialized).decode("ascii")
        session = async_get_clientsession(self.hass)
        headers = _headers(self._token)

        # Never use a URL supplied by a response and never follow any redirect with the token.
        try:
            async with session.get(
                GITHUB_REPO_URL, headers=headers, allow_redirects=False
            ) as response:
                if 300 <= response.status < 400:
                    raise GitHubPublishError("redirect_rejected")
                if response.status in (401, 403):
                    raise GitHubPublishError("invalid_auth")
                if response.status == 404:
                    raise GitHubPublishError("repository_not_found")
                if response.status != 200:
                    raise GitHubPublishError("cannot_connect")
                details = await response.json()
                if not isinstance(details, dict) or details.get("private") is not True:
                    raise GitHubPublishError("repository_not_private")

            async with session.get(
                GITHUB_CONTENT_URL, headers=headers, allow_redirects=False
            ) as response:
                if 300 <= response.status < 400:
                    raise GitHubPublishError("redirect_rejected")
                if response.status == 404:
                    sha = None
                elif response.status in (401, 403):
                    raise GitHubPublishError("invalid_auth")
                elif response.status == 200:
                    existing = await response.json()
                    sha = existing.get("sha") if isinstance(existing, dict) else None
                    if not isinstance(sha, str) or not sha:
                        raise GitHubPublishError("publish_failed")
                else:
                    raise GitHubPublishError("cannot_connect")

            payload: dict[str, Any] = {
                "message": "Update Glute Log check-in summary",
                "content": content,
            }
            if sha is not None:
                payload["sha"] = sha
            async with session.put(
                GITHUB_CONTENT_URL,
                headers=headers,
                json=payload,
                allow_redirects=False,
            ) as response:
                if 300 <= response.status < 400:
                    raise GitHubPublishError("redirect_rejected")
                if response.status in (401, 403):
                    raise GitHubPublishError("invalid_auth")
                if response.status not in (200, 201):
                    raise GitHubPublishError("publish_failed")
        except GitHubPublishError:
            raise
        except Exception as err:
            # Do not include response bodies, URLs, headers, or exception text in logs/status.
            raise GitHubPublishError("cannot_connect") from err
