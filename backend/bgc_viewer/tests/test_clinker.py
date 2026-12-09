import json
import re

import pytest

# clinker is optional, with the clinker extra; the comparisons are tested where it is installed
pytest.importorskip("clinker")

from bgc_viewer import app as app_module  # noqa: E402
from bgc_viewer import clinker_compare  # noqa: E402
from bgc_viewer.app import app  # noqa: E402

# Two clusters with a shared gene (a1/b2, the same protein) and one each of their own
PROTEIN = "MSTNPKPQRKTKRNTNRRPQDVKFPGGGQIVGGVYLLPRRGPRLGVRATRKTSERSQPRGRRQPIPKARRPEGRTWAQPGYPWPLYGNEGCGWAGWLLSPRGSRPSWGPTDPRRRSRNLGKVIDTLTCGFADLMGYIPLVGAPLGGAARALAHGVRVLEDGVNYATGNLPGCSFSIFLLALLSCLTVPASA"
OTHER = "MKKLLPTAAAGLLLLAAQPAMAMDIGINSDPNSSSVDKLAAALEHHHHHHWWWYYYCCCMMMKKKRRR"
THIRD = "MPQRSTVWYACDEFGHIKLMNPQRSTVWYACDEFGHIKLMNGGGGSSSSTTTTPPPPEEEEDDDD"


def gene(label, start, end, strand, translation, **names):
    return {
        "label": label,
        "names": {"locus_tag": label, **names},
        "start": start,
        "end": end,
        "strand": strand,
        "translation": translation,
    }


def cluster(name, record, start, end, genes):
    return {"name": name, "loci": [{"name": record, "start": start, "end": end, "genes": genes}]}


@pytest.fixture
def client(monkeypatch):
    # Aligned in the request, without a pool of worker processes
    monkeypatch.setenv("BGCV_CLINKER_WORKERS", "1")
    # On, whatever BGCV_CLINKER says where the tests run
    monkeypatch.setattr(app_module, "CLINKER_ENABLED", True)
    app.config["TESTING"] = True
    with app.test_client() as client:
        yield client


def body():
    return {
        "clusters": [
            cluster("recA r1", "recA", 100, 2000, [
                gene("a1", 100, 700, 1, PROTEIN, product="capsid"),
                gene("a2", 800, 1000, -1, OTHER),
            ]),
            cluster("recB r3", "recB", 5000, 7000, [
                gene("b1", 5000, 5200, 1, THIRD),
                gene("b2", 5300, 5900, -1, PROTEIN + "*"),
            ]),
        ]
    }


def page_data(html):
    """The data clinker wrote into its page."""
    match = re.search(r"const data=(\{.*?\});", html, re.S)
    assert match, "the page has no data"
    return json.loads(match.group(1))


def test_clinker_page_links_shared_genes(client):
    response = client.post("/api/clinker", json=body())
    assert response.status_code == 200
    assert response.mimetype == "text/html"
    html = response.get_data(as_text=True)
    # clinker's own page, with the figure library inlined
    assert "ClusterMap" in html and "<title>clinker</title>" in html

    data = page_data(html)
    assert sorted(c["name"] for c in data["clusters"]) == ["recA r1", "recB r3"]
    locus = next(c for c in data["clusters"] if c["name"] == "recB r3")["loci"][0]
    assert (locus["name"], locus["start"], locus["end"]) == ("recB", 5000, 7000)
    assert [g["strand"] for g in locus["genes"]] == [1, -1]

    labels = {g["uid"]: g["label"] for c in data["clusters"] for g in c["loci"][0]["genes"]}
    links = [(labels[link["query"]["uid"]], labels[link["target"]["uid"]], link["identity"]) for link in data["links"]]
    assert links == [("a1", "b2", 1.0)]
    assert [sorted(labels[uid] for uid in group["genes"]) for group in data["groups"]] == [["a1", "b2"]]


def test_clinker_identity_cutoff(client):
    request = body()
    # Half of a1's residues changed: no link at 0.9
    request["clusters"][1]["loci"][0]["genes"][1]["translation"] = PROTEIN[:100] + "W" * (len(PROTEIN) - 100)
    request["identity"] = 0.9
    data = page_data(client.post("/api/clinker", json=request).get_data(as_text=True))
    assert data["links"] == []


def test_clinker_names_cannot_end_the_script(client):
    request = body()
    request["clusters"][0]["name"] = "</script><img src=x onerror=alert(1)>"
    html = client.post("/api/clinker", json=request).get_data(as_text=True)
    assert "<img src=x" not in html
    assert any(c["name"].startswith("‹/script>") for c in page_data(html)["clusters"])


def test_clinker_single_cluster(client):
    request = body()
    request["clusters"] = request["clusters"][:1]
    response = client.post("/api/clinker", json=request)
    assert response.status_code == 200
    assert page_data(response.get_data(as_text=True))["links"] == []


@pytest.mark.parametrize("change, message", [
    (lambda b: b.pop("clusters"), "'clusters'"),
    (lambda b: b.update(identity=2), "'identity'"),
    (lambda b: b["clusters"][0].update(loci=[]), "clusters[0].loci"),
    (lambda b: b["clusters"][0]["loci"][0]["genes"][0].update(start=-5), "genes[0].start"),
    (lambda b: b["clusters"][0]["loci"][0]["genes"][0].update(strand="+"), "strand"),
    (lambda b: b["clusters"][0]["loci"][0]["genes"][0].update(names={"a": 1}), "names"),
    (lambda b: b["clusters"][0]["loci"][0].update(end=0), "must end after"),
])
def test_clinker_rejects_malformed_requests(client, change, message):
    request = body()
    change(request)
    response = client.post("/api/clinker", json=request)
    assert response.status_code == 400
    assert message in json.loads(response.data)["error"]


def test_clinker_limits_the_clusters(client):
    request = body()
    request["clusters"] = request["clusters"][:1] * (clinker_compare.MAX_CLUSTERS + 1)
    response = client.post("/api/clinker", json=request)
    assert response.status_code == 400
    assert "At most" in json.loads(response.data)["error"]


def test_clinker_aligns_in_worker_processes(monkeypatch):
    """The pairs are aligned in started (not forked) worker processes, kept between runs."""
    monkeypatch.setenv("BGCV_CLINKER_WORKERS", "2")
    clusters, identity = clinker_compare.parse_clusters(body())
    aligner = clinker_compare.align(clusters, identity)
    try:
        assert [(link.query.label, link.target.label) for a in aligner.alignments.values() for link in a.links] == [("a1", "b2")]
        assert clinker_compare._executor is not None
    finally:
        clinker_compare._executor.shutdown()
        clinker_compare._executor = None
