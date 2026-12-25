"""Puts the demo's secrets into Key Vault without printing them.

    python infra/secrets.py VAULT_NAME [--replace]

Gemini, Langfuse and the Atlas login come from your .env files. The demo gets its own database (tadka_demo) and
new random values for everything else, including the demo logins. A secret that is already in the vault is kept
unless --replace is given. Prints only names.
"""

import os
import secrets
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

ROOT = Path(__file__).resolve().parent.parent
AZ = os.environ.get("AZ", r"C:\Program Files\Microsoft SDKs\Azure\CLI2\wbin\az.cmd" if os.name == "nt" else "az")


def env_file(path: Path) -> dict[str, str]:
    values = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                key, value = line.split("=", 1)
                values[key.strip()] = value.strip().strip("\"'")
    return values


def az(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run([AZ, *args, "--only-show-errors"], capture_output=True, text=True)


def password() -> str:
    # Letters, digits and one of each kind the shop's password rules ask for.
    return secrets.token_urlsafe(12).replace("-", "x").replace("_", "y") + "A7!"


def main() -> None:
    vault, replace = sys.argv[1], "--replace" in sys.argv
    backend, agent = env_file(ROOT / "backend/.env"), env_file(ROOT / "agent/.env")
    atlas = urlsplit(backend["MONGO_URI"])
    wanted = {
        "mongo-uri": urlunsplit(atlas._replace(path="/tadka_demo")),
        "gemini-api-keys": agent.get("GEMINI_API_KEYS") or agent["GEMINI_API_KEY"],
        "langfuse-public-key": agent.get("LANGFUSE_PUBLIC_KEY", ""),
        "langfuse-secret-key": agent.get("LANGFUSE_SECRET_KEY", ""),
        "jwt-secret": secrets.token_urlsafe(48),
        "agent-jwt-secret": secrets.token_urlsafe(48),
        "photo-check-secret": secrets.token_urlsafe(32),
        "demo-admin-password": password(),
        "demo-owner-password": password(),
        "demo-customer-password": password(),
    }
    existing = set(az("keyvault", "secret", "list", "--vault-name", vault, "--query", "[].name", "-o", "tsv").stdout.split())
    for name, value in wanted.items():
        if name in existing and not replace:
            print(f"kept     {name}")
            continue
        if not value:
            value = "none"  # Container Apps refuse an empty secret; the app treats "none" as unset where it matters
        with tempfile.NamedTemporaryFile("w", delete=False, encoding="utf-8") as file:
            file.write(value)
        try:
            result = az("keyvault", "secret", "set", "--vault-name", vault, "--name", name, "--file", file.name, "-o", "none")
        finally:
            os.remove(file.name)
        print(f"{'set' if result.returncode == 0 else 'FAILED':<8} {name}" + ("" if result.returncode == 0 else f": {result.stderr.strip()[:200]}"))


if __name__ == "__main__":
    main()
