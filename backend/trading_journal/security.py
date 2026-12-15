"""Restrict the unauthenticated journal to its own loopback browser origin."""

from starlette.responses import PlainTextResponse


class LocalOnlyMiddleware:
    def __init__(self, app, port: int):
        self.app = app
        self.hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        if port == 80:
            self.hosts.update({"127.0.0.1", "localhost"})

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = {
            key.decode("latin-1").lower(): value.decode("latin-1")
            for key, value in scope["headers"]
        }
        host = headers.get("host", "").lower()
        origin = headers.get("origin")
        foreign = (
            host not in self.hosts
            or (origin is not None and origin != f"http://{host}")
            or headers.get("sec-fetch-site") == "cross-site"
        )
        if foreign:
            return await PlainTextResponse("Local access only.", status_code=403)(
                scope, receive, send
            )
        if (
            scope["path"].startswith("/api/")
            and scope["method"] not in {"GET", "HEAD"}
            and headers.get("content-type", "").split(";")[0].strip().lower()
            != "application/json"
        ):
            return await PlainTextResponse(
                "JSON requests are required.", status_code=415
            )(scope, receive, send)

        async def secure_send(message):
            if message["type"] == "http.response.start":
                message["headers"] = list(message.get("headers", [])) + [
                    (
                        b"content-security-policy",
                        b"default-src 'self'; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
                    ),
                    (b"x-content-type-options", b"nosniff"),
                    (b"referrer-policy", b"no-referrer"),
                    (b"cache-control", b"no-store"),
                ]
            await send(message)

        return await self.app(scope, receive, secure_send)
