"""What is a link that may be watched, and which site it is: a public web address, never one of this machine or of
a private network. The engine refuses those too, when it connects; this refuses them before anything is queued."""

from __future__ import annotations

from ipaddress import ip_address
from urllib.parse import urlsplit

from keystone.core.addresses import host_of
from keystone.server.errors import Refused

MOST_LENGTH = 2_000
MOST_LINKS = 100
PREFIXES = ("www.", "m.")
"""Dropped from the front of a host: a site agreed to as `youtube.com` is the same site as `www.youtube.com`."""
NOT_PUBLIC = "is not a public web address: this machine and private networks are not watched"


def site_name(host: str) -> str:
    """The site of a host, as it is agreed to, shown and kept: lower case, without `www.` or `m.` in front."""
    name = host.strip().strip(".").lower()
    for prefix in PREFIXES:
        if name.startswith(prefix) and name.count(".") > 1:
            name = name[len(prefix) :]
    return name


def site_of(url: str) -> str:
    return site_name(host_of(url))


def checked_link(raw: str) -> tuple[str, str]:
    """The link as it is kept, and its site. Refused (400) when it is no public http(s) address."""
    url = raw.strip()
    parts = urlsplit(url) if url and len(url) <= MOST_LENGTH else None
    if parts is None or parts.scheme not in ("http", "https") or parts.username or parts.password:
        raise Refused(400, "watch.address", f"{raw.strip()[:200]!r} is not a web address (http or https)")
    host = host_of(url)
    if not host:
        raise Refused(400, "watch.address", f"{url[:200]!r} has no site in it")
    bare = host.strip("[]")
    try:
        literal = ip_address(bare)
    except ValueError:
        literal = None
    if literal is not None and not literal.is_global:
        raise Refused(400, "watch.address", f"{host} {NOT_PUBLIC}")
    if bare == "localhost" or bare.endswith((".localhost", ".local")):
        raise Refused(400, "watch.address", f"{host} {NOT_PUBLIC}")
    return url, site_name(host)


def checked_links(raw: list[str]) -> list[tuple[str, str]]:
    """Each link once, in the order given. Refused when there are none or too many."""
    if not raw or len(raw) > MOST_LINKS:
        raise Refused(400, "watch.links", f"give between 1 and {MOST_LINKS} links")
    found: list[tuple[str, str]] = []
    for link in raw:
        checked = checked_link(link)
        if checked[0] not in [u for u, _ in found]:
            found.append(checked)
    return found


def checked_site(raw: str) -> str:
    """A site as the person or the web names it: a host, without a scheme or a path."""
    name = site_name(raw)
    if "/" in raw or "://" in raw or not name or name != site_name(host_of(f"https://{name}")):
        raise Refused(
            400, "watch.site_name", f"{raw.strip()[:200]!r} is not a site: give its host, such as youtube.com"
        )
    if name == "localhost" or name.endswith((".localhost", ".local")):
        raise Refused(400, "watch.site_name", f"{name} {NOT_PUBLIC}")
    try:
        if not ip_address(name.strip("[]")).is_global:
            raise Refused(400, "watch.site_name", f"{name} {NOT_PUBLIC}")
    except ValueError:
        pass
    return name
