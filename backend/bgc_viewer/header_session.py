"""Sessions for frontends on another origin, kept by a request header instead of a cookie.

Browsers do not send the session cookie to an API on another site, so a frontend that
connects to one could not keep a selected database or a loaded entry. Such a frontend
sends the session ID in a header instead: ``new`` at first, and then the ID that the
responses give in the same header. Requests without the header use the cookie as usual.
"""

import re
from http.cookies import CookieError, SimpleCookie

SESSION_HEADER = "X-BGC-Viewer-Session"

_ENVIRON_KEY = "HTTP_" + SESSION_HEADER.upper().replace("-", "_")
_SESSION_ID = re.compile(r"[A-Za-z0-9_-]{16,256}")


class HeaderSessionMiddleware:
    """Translates the session header to the session cookie, and the cookie set back to it."""

    def __init__(self, wsgi_app, cookie_name: str):
        self.wsgi_app = wsgi_app
        self.cookie_name = cookie_name

    def __call__(self, environ, start_response):
        session_id = environ.get(_ENVIRON_KEY)
        if session_id is None:
            return self.wsgi_app(environ, start_response)

        # The header replaces the cookies, so a request never mixes two sessions
        environ.pop("HTTP_COOKIE", None)
        if _SESSION_ID.fullmatch(session_id):
            environ["HTTP_COOKIE"] = f"{self.cookie_name}={session_id}"

        def start_header_session(status, headers, exc_info=None):
            return start_response(status, self._response_headers(headers), exc_info)

        return self.wsgi_app(environ, start_header_session)

    def _response_headers(self, headers):
        translated = []
        for name, value in headers:
            if name.lower() == "set-cookie":
                try:
                    cookie = SimpleCookie(value).get(self.cookie_name)
                except CookieError:
                    cookie = None
                if cookie is not None:
                    if cookie.value:
                        translated.append((SESSION_HEADER, cookie.value))
                    continue
            translated.append((name, value))
        return translated
