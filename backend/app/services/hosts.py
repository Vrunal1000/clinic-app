import re

LABEL = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
RESERVED = {"app", "www", "api", "admin", "mail", "static", "status", "support", "help", "gov"}


def normalize_host(raw: str) -> str:
    host, sep, port = raw.strip().lower().partition(":")
    if sep and (not re.fullmatch(r"[0-9]{1,5}", port) or not 0 < int(port) <= 65535):
        raise ValueError("Invalid port")
    host = host.removesuffix(".")
    if len(host) > 253 or not all(LABEL.fullmatch(part) for part in host.split(".")):
        raise ValueError("Invalid hostname")
    if host.split(".")[-1].isdigit():
        raise ValueError("Expected a DNS name")
    return host


def custom_domain(raw: str, root: str) -> str:
    host = normalize_host(raw)
    if ":" in raw or "." not in host or host == root or host.endswith("." + root):
        raise ValueError("Expected a domain outside the platform namespace")
    return host
