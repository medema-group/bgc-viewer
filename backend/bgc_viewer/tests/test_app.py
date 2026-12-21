import pytest
import json
from bgc_viewer.app import app


@pytest.fixture
def client():
    """Create a test client for the Flask application."""
    app.config["TESTING"] = True
    with app.test_client() as client:
        yield client


def test_index_route(client):
    """Test the main index route."""
    response = client.get("/")
    assert response.status_code == 200
    assert b"BGC Viewer" in response.data


def test_404_handler(client):
    """Test 404 error handling."""
    response = client.get("/nonexistent")
    assert response.status_code == 404
    data = json.loads(response.data)
    assert "error" in data


def test_cors_headers(client):
    """Test that CORS headers are present."""
    # Include an Origin header to trigger CORS response
    response = client.get("/api/version", headers={"Origin": "http://localhost:3000"})
    assert response.status_code == 200
    # Flask-CORS should add these headers when Origin is present
    assert 'Access-Control-Allow-Origin' in response.headers


def test_antismash_db_proxy(client, monkeypatch):
    """Test that the antiSMASH DB proxy streams the upstream JSON file."""
    import io
    import urllib.request
    requested = []

    def fake_urlopen(url, timeout=None):
        requested.append(url)
        upstream = io.BytesIO(b'{"records": []}')
        upstream.headers = {}
        return upstream

    monkeypatch.setattr(urllib.request, 'urlopen', fake_urlopen)
    response = client.get('/api/antismash-db/GCF_000725555.1')
    assert response.status_code == 200
    assert json.loads(response.data) == {"records": []}
    assert requested == [
        'https://antismash-db.secondarymetabolites.org/output/GCF_000725555.1/GCF_000725555.1.json'
    ]


def test_antismash_db_proxy_not_found(client, monkeypatch):
    """Test that a missing accession returns 404."""
    import urllib.error
    import urllib.request

    def fake_urlopen(url, timeout=None):
        raise urllib.error.HTTPError(url, 404, 'Not Found', {}, None)

    monkeypatch.setattr(urllib.request, 'urlopen', fake_urlopen)
    response = client.get('/api/antismash-db/GCF_999999999.9')
    assert response.status_code == 404
    assert 'error' in json.loads(response.data)


def test_antismash_db_proxy_invalid_accession(client):
    """Test that accessions with unexpected characters are rejected."""
    response = client.get('/api/antismash-db/..')
    assert response.status_code == 400


def test_mibig_proxy(client, monkeypatch):
    """Test that the MIBiG proxy streams the JSON file of a versioned entry."""
    import io
    import urllib.request
    requested = []

    def fake_urlopen(url, timeout=None):
        requested.append(url)
        upstream = io.BytesIO(b'{"records": []}')
        upstream.headers = {}
        return upstream

    monkeypatch.setattr(urllib.request, 'urlopen', fake_urlopen)
    response = client.get('/api/mibig/BGC0002204.3')
    assert response.status_code == 200
    assert json.loads(response.data) == {"records": []}
    assert requested == [
        'https://mibig.secondarymetabolites.org/repository/BGC0002204.3/generated/BGC0002204.json'
    ]


def test_mibig_proxy_not_found(client, monkeypatch):
    """Test that a missing MIBiG entry returns 404."""
    import urllib.error
    import urllib.request

    def fake_urlopen(url, timeout=None):
        raise urllib.error.HTTPError(url, 404, 'Not Found', {}, None)

    monkeypatch.setattr(urllib.request, 'urlopen', fake_urlopen)
    response = client.get('/api/mibig/BGC9999999.1')
    assert response.status_code == 404
    assert 'error' in json.loads(response.data)


@pytest.mark.parametrize('entry_id', ['BGC0002204', 'GCF_000725555.1', 'BGC0002204.3%0A'])
def test_mibig_proxy_invalid_id(client, entry_id):
    """Test that IDs that aren't versioned MIBiG entries are rejected."""
    response = client.get(f'/api/mibig/{entry_id}')
    assert response.status_code == 400


def test_scan_folder_hides_tantivy_metadata(client, tmp_path):
    """Generated Tantivy metadata should not appear as index source files."""
    (tmp_path / "record.json").write_text("{}")
    (tmp_path / "meta.json").write_text("{}")
    index_dir = tmp_path / "tantivy.index"
    index_dir.mkdir()
    (index_dir / ".managed.json").write_text("{}")
    (index_dir / "meta.json").write_text("{}")

    response = client.post("/api/scan-folder", json={"path": str(tmp_path)})

    assert response.status_code == 200
    relative_paths = {
        item["relative_path"] for item in response.get_json()["json_files"]
    }
    assert relative_paths == {"meta.json", "record.json"}


def test_tfbs_hits_for_one_region_or_the_whole_record(client, monkeypatch):
    """Without a region, the hits of every region come back in region order."""
    import bgc_viewer.app as app_module

    hits_by_region = {"10": [{"name": "C"}], "2": [{"name": "A"}, {"name": "B"}]}
    record = {"id": "rec", "modules": {"antismash.modules.tfbs_finder": {"hits_by_region": hits_by_region}}}
    monkeypatch.setattr(app_module, "get_current_entry_data", lambda: ({"records": [record]}, "/data"))

    whole = json.loads(client.get("/api/records/rec/tfbs-hits").data)
    assert whole["region"] is None
    assert [hit["name"] for hit in whole["hits"]] == ["A", "B", "C"]
    assert whole["count"] == 3

    one = json.loads(client.get("/api/records/rec/tfbs-hits?region=10").data)
    assert (one["region"], one["count"], one["hits"]) == ("10", 1, [{"name": "C"}])

    none = json.loads(client.get("/api/records/rec/tfbs-hits?region=5").data)
    assert (none["count"], none["hits"]) == (0, [])


@pytest.fixture
def ranged_records(monkeypatch):
    """Two records served without a database, counting how often each is loaded."""
    import bgc_viewer.app as app_module

    records = {
        "a.json:recA": {
            "id": "recA",
            "features": [
                {"type": "CDS", "location": "[0:100](+)", "qualifiers": {"locus_tag": ["a1"], "translation": ["MA"]}},
                {"type": "CDS", "location": "[150:300](-)", "qualifiers": {"locus_tag": ["a2"], "translation": ["MB"]}},
                {"type": "PFAM_domain", "location": "[160:220](-)", "qualifiers": {"db_xref": ["PFAM:PF00001.1"]}},
                {"type": "region", "location": "[0:1000]", "qualifiers": {"region_number": ["1"]}},
                {"type": "CDS", "location": "[900:1000](+)", "qualifiers": {"locus_tag": ["a3"]}},
            ],
        },
        "b.json:recB": {
            "id": "recB",
            "features": [{"type": "CDS", "location": "[10:20](+)", "qualifiers": {"locus_tag": ["b1"]}}],
        },
    }
    loads = []

    def load(entry_id, db_path, data_root, build_id):
        loads.append(entry_id)
        if entry_id not in records:
            return {"records": []}
        return {"records": [records[entry_id]]}

    monkeypatch.setattr(app_module, "current_record_source", lambda: ("/db", "/data", "build"))
    monkeypatch.setattr(app_module, "record_file_path", lambda data_root, filename: f"{data_root}/{filename}")
    monkeypatch.setattr(app_module, "load_cached_entry", load)
    return loads


def post_ranges(client, body):
    response = client.post("/api/features/ranges", json=body)
    return response.status_code, json.loads(response.data)


def test_features_in_ranges_by_type_and_overlap(client, ranged_records):
    """Each range gets the features of the asked types that overlap it, in order."""
    status, data = post_ranges(client, {
        "ranges": [
            {"entry_id": "a.json:recA", "start": 120, "end": 950},
            {"entry_id": "b.json:recB", "start": 0, "end": 50},
            {"entry_id": "a.json:recA", "start": 100, "end": 150},
        ],
        "types": ["CDS"],
    })
    assert status == 200
    tags = [[f["qualifiers"]["locus_tag"][0] for f in r["features"]] for r in data["results"]]
    # [0:100] ends where the third range starts, and [150:300] starts where it ends
    assert tags == [["a2", "a3"], ["b1"], []]
    assert (data["results"][0]["entry_id"], data["results"][0]["start"]) == ("a.json:recA", 120)
    # recA is loaded once for both of its ranges
    assert sorted(ranged_records) == ["a.json:recA", "b.json:recB"]


def test_features_in_ranges_all_types_and_excluded_qualifiers(client, ranged_records):
    status, data = post_ranges(client, {
        "ranges": [{"entry_id": "a.json:recA", "start": 150, "end": 300}],
        "exclude_qualifiers": ["translation"],
    })
    assert status == 200
    features = data["results"][0]["features"]
    assert [f["type"] for f in features] == ["CDS", "PFAM_domain", "region"]
    assert features[0]["qualifiers"] == {"locus_tag": ["a2"]}


def test_features_in_ranges_reports_missing_records_per_range(client, ranged_records):
    status, data = post_ranges(client, {
        "ranges": [
            {"entry_id": "a.json:missing", "start": 0, "end": 10},
            {"entry_id": "b.json:recB", "start": 0, "end": 50},
        ],
    })
    assert status == 200
    missing, found = data["results"]
    assert "not found" in missing["error"] and missing["features"] == []
    assert "error" not in found and len(found["features"]) == 1


@pytest.mark.parametrize("body", [
    None,
    {},
    {"ranges": []},
    {"ranges": [{"entry_id": "no-colon", "start": 0, "end": 1}]},
    {"ranges": [{"entry_id": "a:b", "start": 5, "end": 1}]},
    {"ranges": [{"entry_id": "a:b", "start": "0", "end": 1}]},
    {"ranges": [{"entry_id": "a:b", "start": True, "end": 1}]},
    {"ranges": [{"entry_id": "a:b", "start": 0, "end": 1}], "types": "CDS"},
])
def test_features_in_ranges_rejects_malformed_requests(client, ranged_records, body):
    status, data = post_ranges(client, body)
    assert status == 400
    assert data["error"]
    assert ranged_records == []


def test_features_in_ranges_limits_the_number_of_ranges(client, ranged_records):
    import bgc_viewer.app as app_module

    ranges = [{"entry_id": "a:b", "start": 0, "end": 1}] * (app_module.MAX_FEATURE_RANGES + 1)
    status, _ = post_ranges(client, {"ranges": ranges})
    assert status == 400


def test_features_in_ranges_needs_a_database(client):
    """Without a selected database (local mode), the request fails as a whole."""
    status, data = post_ranges(client, {"ranges": [{"entry_id": "a:b", "start": 0, "end": 1}]})
    assert status == 400
    assert "No database selected" in data["error"]


@pytest.mark.parametrize("installed, switched_on, reason", [
    (False, True, "not installed"),
    (True, False, "disabled (bgcv_clinker=false)"),
])
def test_clinker_off(client, monkeypatch, installed, switched_on, reason):
    """Without the clinker extra, or with BGCV_CLINKER=false, the status says so and comparisons are refused."""
    import bgc_viewer.app as app_module

    monkeypatch.setattr(app_module, "CLINKER_INSTALLED", installed)
    monkeypatch.setattr(app_module, "CLINKER_SWITCHED_ON", switched_on)
    monkeypatch.setattr(app_module, "CLINKER_ENABLED", False)
    assert json.loads(client.get("/api/status").data)["clinker_enabled"] is False

    response = client.post("/api/clinker", json={"clusters": []})
    assert response.status_code == 404
    assert reason in json.loads(response.data)["error"]


def test_clinker_on_in_status(client, monkeypatch):
    import bgc_viewer.app as app_module

    monkeypatch.setattr(app_module, "CLINKER_ENABLED", True)
    assert json.loads(client.get("/api/status").data)["clinker_enabled"] is True
