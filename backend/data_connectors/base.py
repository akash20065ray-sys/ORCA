import time
import threading
import httpx
from abc import ABC, abstractmethod
from typing import Dict, Any, Optional
from backend.utils.logger import logger

_SHARED_HTTP_LOCK = threading.Lock()
_SHARED_HTTP_CLIENT: Optional[httpx.Client] = None


def get_shared_http_client() -> httpx.Client:
    """Returns a process-wide persistent keep-alive httpx.Client to avoid fresh TLS handshakes per call."""
    global _SHARED_HTTP_CLIENT
    if _SHARED_HTTP_CLIENT is None or _SHARED_HTTP_CLIENT.is_closed:
        with _SHARED_HTTP_LOCK:
            if _SHARED_HTTP_CLIENT is None or _SHARED_HTTP_CLIENT.is_closed:
                _SHARED_HTTP_CLIENT = httpx.Client(
                    limits=httpx.Limits(max_connections=40, max_keepalive_connections=20, keepalive_expiry=60.0),
                    follow_redirects=True,
                )
    return _SHARED_HTTP_CLIENT


class BaseDataConnector(ABC):
    """
    Abstract Base Data Connector with built-in thread-safe caching, timeouts, and metadata provenance.
    """
    def __init__(self, name: str, source_id: str, ttl_seconds: int = 1800):
        self.name = name
        self.source_id = source_id
        self.ttl_seconds = ttl_seconds
        self._cache: Dict[str, Dict[str, Any]] = {}
        self._cache_lock = threading.RLock()

    def _get_cache_key(self, **kwargs) -> str:
        return f"{self.source_id}:" + ":".join(f"{k}={v}" for k, v in sorted(kwargs.items()))

    def get_from_cache(self, cache_key: str) -> Optional[Any]:
        with self._cache_lock:
            if cache_key in self._cache:
                entry = self._cache[cache_key]
                if time.time() - entry["timestamp"] < self.ttl_seconds:
                    return entry["data"]
                else:
                    del self._cache[cache_key]
        return None

    def set_cache(self, cache_key: str, data: Any):
        with self._cache_lock:
            self._cache[cache_key] = {
                "timestamp": time.time(),
                "data": data
            }

    @abstractmethod
    def fetch_data(self, *args: Any, **kwargs: Any) -> Any:
        """Fetch raw domain data from remote API or data store."""
        pass
