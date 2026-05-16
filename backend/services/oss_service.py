import oss2
from config import settings

class OSSClient:
    def __init__(self):
        self._auth = oss2.Auth(
            settings.oss_access_key_id,
            settings.oss_access_key_secret
        )
        self._bucket = oss2.Bucket(
            self._auth,
            settings.oss_endpoint,
            settings.oss_bucket
        )

    def presign_put(self, key: str, expires: int = 3600) -> str:
        return self._bucket.sign_url("PUT", key, expires, slash_safe=True)

    def presign_get(self, key: str, expires: int = 3600) -> str:
        return self._bucket.sign_url("GET", key, expires, slash_safe=True)

    def object_exists(self, key: str) -> bool:
        try:
            self._bucket.head_object(key)
            return True
        except oss2.exceptions.NoSuchKey:
            return False

oss_client = OSSClient()
