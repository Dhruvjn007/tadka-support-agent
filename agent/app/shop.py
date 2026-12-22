"""The agent's only way to the shop: a short-lived token that belongs to one customer."""

import httpx


class ShopError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


class Shop:
    def __init__(self, client: httpx.AsyncClient, token: str, retries: int):
        self._client = client
        self._headers = {"Authorization": f"Bearer {token}"}
        self._retries = retries

    async def _send(self, method: str, path: str, attempts: int, **kwargs):
        for attempt in range(attempts):
            last = attempt == attempts - 1
            try:
                response = await self._client.request(method, f"agent{path}", headers=self._headers, **kwargs)
            except httpx.HTTPError as error:
                if last:
                    raise ShopError(503, "The shop is not responding") from error
                continue
            if response.status_code >= 500 and response.status_code != 503 and not last:
                continue
            try:
                body = response.json()
            except ValueError:
                body = {}
            if response.is_success:
                return body.get("data")
            raise ShopError(response.status_code, body.get("message") or "The shop could not do this")

    async def read(self, path: str, **params):
        params = {key: value for key, value in params.items() if value is not None}
        return await self._send("GET", path, 1 + self._retries, params=params)

    async def write(self, path: str, body: dict):
        # Never retried: the first try may have worked even though the answer was lost.
        return await self._send("POST", path, 1, json=body)
