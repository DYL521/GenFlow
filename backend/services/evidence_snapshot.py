"""Pin each input on first read and verify its bytes before returning an answer."""
import hashlib
import json

from services.storage import StorageBackend


class EvidenceChanged(Exception):
    """An evidence file appeared, disappeared or changed while answering."""


class EvidenceUnavailable(Exception):
    """Storage could not establish whether an input was available."""


class EvidenceSnapshot:
    def __init__(self, storage: StorageBackend):
        self.storage = storage
        self._failed = False
        self._files: dict[str, bytes | None] = {}

    def _read(self, key: str) -> bytes | None:
        try:
            return self.storage.read_bytes(key)
        except FileNotFoundError:
            return None
        except Exception as exc:
            self._failed = True
            raise EvidenceUnavailable from exc

    def read_text(self, key: str) -> str:
        if key not in self._files:
            self._files[key] = self._read(key)
        raw = self._files[key]
        if raw is None:
            raise FileNotFoundError(key)
        return raw.decode("utf-8", errors="replace")

    def verify(self) -> str:
        # Legacy readers treat optional input exceptions as absent evidence.
        if self._failed:
            raise EvidenceUnavailable
        digests = {}
        for key, raw in self._files.items():
            if self._read(key) != raw:
                raise EvidenceChanged
            digests[key] = hashlib.sha256(raw).hexdigest() if raw is not None else None
        return hashlib.sha256(json.dumps(digests, sort_keys=True).encode()).hexdigest()
