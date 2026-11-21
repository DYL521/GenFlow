"""Create (or reset the password of) a GenFlow user account.

Useful when self-registration is disabled (ALLOW_REGISTRATION=false) or for
bootstrapping the first account on a fresh install. Run inside the backend
container so it uses the same database settings:

    docker compose exec backend python scripts/create_user.py --email you@lab.edu --name "Your Name"
    docker compose exec backend python scripts/create_user.py --email you@lab.edu --reset-password

The password is read interactively (or from stdin with --password-stdin) so it
never ends up in shell history.
"""
import argparse
import asyncio
import getpass
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

try:  # passlib 1.7.4 + bcrypt 4.x compatibility (same shim as main.py)
    import bcrypt
    if not hasattr(bcrypt, "__about__"):
        bcrypt.__about__ = type("obj", (object,), {"__version__": bcrypt.__version__})()
except Exception:
    pass

from beanie import init_beanie  # noqa: E402
from motor.motor_asyncio import AsyncIOMotorClient  # noqa: E402
from passlib.context import CryptContext  # noqa: E402

from config import settings  # noqa: E402
from models import ALL_MODELS  # noqa: E402
from models.user import User  # noqa: E402

pwd = CryptContext(schemes=["bcrypt"], deprecated="auto")


def read_password(from_stdin: bool) -> str:
    if from_stdin:
        password = sys.stdin.readline().rstrip("\n")
    else:
        password = getpass.getpass("Password: ")
        if password != getpass.getpass("Repeat password: "):
            sys.exit("passwords do not match")
    if len(password) < 6:
        sys.exit("password must be at least 6 characters")
    return password


async def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    who = ap.add_mutually_exclusive_group(required=True)
    who.add_argument("--email")
    who.add_argument("--phone")
    ap.add_argument("--name", help="display name (default: the email / phone)")
    ap.add_argument("--reset-password", action="store_true", help="set a new password for an existing user")
    ap.add_argument("--password-stdin", action="store_true", help="read the password from stdin")
    args = ap.parse_args()

    client = AsyncIOMotorClient(settings.mongo_uri)
    try:
        await init_beanie(database=client[settings.mongo_db], document_models=ALL_MODELS)
        query = User.email == args.email if args.email else User.phone == args.phone
        existing = await User.find_one(query)
        if existing and not args.reset_password:
            sys.exit("user already exists — pass --reset-password to change its password")
        if not existing and args.reset_password:
            sys.exit("user not found")

        password_hash = pwd.hash(read_password(args.password_stdin))
        if existing:
            existing.password_hash = password_hash
            await existing.save()
            print(f"password updated for {args.email or args.phone}")
        else:
            user = User(name=args.name or args.email or args.phone, email=args.email,
                        phone=args.phone, password_hash=password_hash)
            await user.insert()
            print(f"created user {args.email or args.phone} ({user.id})")
    finally:
        client.close()


if __name__ == "__main__":
    asyncio.run(main())
