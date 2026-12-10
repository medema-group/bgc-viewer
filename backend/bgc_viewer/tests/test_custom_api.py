"""What lets a frontend on another origin use this API, and the switch against it."""

import pytest
from flask import Flask
from flask_cors import CORS

import bgc_viewer.app as app_module
from bgc_viewer import API_VERSION, __version__
from bgc_viewer.app import allowed_origins, app
from bgc_viewer.header_session import SESSION_HEADER


@pytest.fixture
def client():
    app.config["TESTING"] = True
    with app.test_client() as client:
        yield client


@pytest.fixture
def database(tmp_path, monkeypatch):
    """A database that can be selected, without reading one."""
    path = tmp_path / "attributes.db"
    path.touch()
    info = {"database_path": str(path), "data_root": str(tmp_path), "index_stats": {}}
    monkeypatch.setattr(app_module, "get_database_info", lambda _: info)
    return str(path), str(tmp_path)


def test_version_tells_the_backend_and_api_version_apart(client):
    data = client.get("/api/version").get_json()
    assert data == {"version": __version__, "api_version": API_VERSION, "name": "BGC Viewer"}


@pytest.mark.parametrize("allowed", [True, False])
def test_frontend_config(client, monkeypatch, allowed):
    monkeypatch.setattr(app_module, "CUSTOM_API_ALLOWED", allowed)
    response = client.get("/config.json")
    assert response.get_json() == {"apiUrl": "", "allowCustomApi": allowed}
    assert response.headers["Cache-Control"] == "no-store"


def test_header_session_is_kept_without_cookies(database):
    path, data_root = database
    # A client that drops cookies, like a browser does with those of another site
    client = app.test_client(use_cookies=False)

    selected = client.post(
        "/api/select-database", json={"path": path}, headers={SESSION_HEADER: "new"}
    )
    assert selected.status_code == 200
    session_id = selected.headers[SESSION_HEADER]
    assert "Set-Cookie" not in selected.headers

    def data_directory(headers):
        return client.get("/api/status", headers=headers).get_json()["current_data_directory"]

    assert data_directory({SESSION_HEADER: session_id}) == data_root
    assert data_directory({SESSION_HEADER: "new"}) is None
    assert data_directory({}) is None


def test_cookie_session_does_not_show_its_id(client, database):
    path, data_root = database
    selected = client.post("/api/select-database", json={"path": path})
    assert "Set-Cookie" in selected.headers
    assert SESSION_HEADER not in selected.headers
    assert client.get("/api/status").get_json()["current_data_directory"] == data_root
    # Nor does the header session of the same browser take over the cookie's
    status = client.get("/api/status", headers={SESSION_HEADER: "new"}).get_json()
    assert status["current_data_directory"] is None


def test_chosen_session_ids_are_not_taken(database):
    path, _ = database
    chosen = "chosen-by-the-client-itself"
    selected = app.test_client(use_cookies=False).post(
        "/api/select-database", json={"path": path}, headers={SESSION_HEADER: chosen}
    )
    assert selected.headers[SESSION_HEADER] != chosen


@pytest.mark.parametrize(
    "public_mode, configured, origin, allowed",
    [
        # Local mode: pages of this computer, and those configured
        (False, "", "http://localhost:5173", True),
        (False, "", "http://127.0.0.1:5005", True),
        (False, "", "http://[::1]:5005", True),
        (False, "", "https://example.com", False),
        (False, "", "http://localhost.example.com", False),
        (False, "", "http://localhost:5173.example.com", False),
        (False, "", "null", False),
        (False, "https://example.com/", "https://example.com", True),
        (False, "https://example.com", "http://localhost:5173", True),
        (False, "*", "https://example.com", True),
        # Public mode: any page, unless some are configured
        (True, "", "https://example.com", True),
        (True, "*", "https://example.com", True),
        (True, "https://a.org, https://b.org", "https://b.org", True),
        (True, "https://a.org, https://b.org", "https://example.com", False),
    ],
)
def test_allowed_origins(public_mode, configured, origin, allowed):
    other_app = Flask(__name__)
    CORS(other_app, origins=allowed_origins(public_mode, configured))
    other_app.add_url_rule("/", view_func=lambda: "ok")
    response = other_app.test_client().get("/", headers={"Origin": origin})
    assert ("Access-Control-Allow-Origin" in response.headers) == allowed


def test_preflight_allows_the_session_header(client):
    response = client.options(
        "/api/status",
        headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": SESSION_HEADER.lower(),
        },
    )
    assert response.headers["Access-Control-Allow-Headers"] == SESSION_HEADER.lower()
    actual = client.get("/api/status", headers={"Origin": "http://localhost:3000"})
    assert actual.headers["Access-Control-Expose-Headers"] == SESSION_HEADER
