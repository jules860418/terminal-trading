"""Petit cache mémoire à durée de vie, thread-safe."""
import threading
import time
from typing import Any, Callable


class TTLCache:
    def __init__(self) -> None:
        self._data: dict[str, tuple[float, Any]] = {}
        self._lock = threading.Lock()

    def get(self, key: str, ttl: float) -> Any | None:
        with self._lock:
            item = self._data.get(key)
        if item and time.time() - item[0] < ttl:
            return item[1]
        return None

    def get_stale(self, key: str) -> tuple[float, Any] | None:
        with self._lock:
            return self._data.get(key)

    def set(self, key: str, value: Any) -> None:
        with self._lock:
            self._data[key] = (time.time(), value)

    def get_or_compute(self, key: str, ttl: float, fn: Callable[[], Any]) -> Any:
        hit = self.get(key, ttl)
        if hit is not None:
            return hit
        value = fn()
        self.set(key, value)
        return value


cache = TTLCache()
