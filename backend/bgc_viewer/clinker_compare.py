"""Gene cluster comparisons with clinker (https://github.com/gamcil/clinker).

clinker is used as a library: its Cluster, Locus and Gene classes hold the genes the
viewer sends, its Globaligner aligns every gene of each pair of clusters and groups
them, and its plot module writes the comparison as a self-contained page, with the
clustermap.js figure and clinker's own controls.

clinker's own driver aligns the pairs in a multiprocessing pool made per run, which
forks the server on Linux. Here the pairs go to clinker's per-pair alignment function
in a pool of worker processes that are started, not forked, and kept between runs.
"""

import logging
import multiprocessing
import os
import tempfile
import threading
from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from itertools import combinations
from pathlib import Path

from clinker.align import Globaligner
from clinker.classes import Cluster, Gene, Locus
from clinker.plot import save_html

LOG = logging.getLogger(__name__)

# Comparisons grow with the square of the clusters, and their genes
MAX_CLUSTERS = 25
MAX_GENES = 2500
MAX_TRANSLATION_LENGTH = 20000
DEFAULT_IDENTITY = 0.3


class ClinkerRequestError(ValueError):
    """A request clinker can not run as it is."""


def _workers() -> int:
    """How many processes align at once: BGCV_CLINKER_WORKERS, or one per CPU."""
    value = os.getenv("BGCV_CLINKER_WORKERS", "")
    try:
        return max(1, int(value))
    except ValueError:
        return os.cpu_count() or 1


_executor: ProcessPoolExecutor | None = None
_executor_lock = threading.Lock()


def _get_executor() -> ProcessPoolExecutor:
    global _executor
    with _executor_lock:
        if _executor is None:
            _executor = ProcessPoolExecutor(
                max_workers=_workers(), mp_context=multiprocessing.get_context("spawn")
            )
        return _executor


def _reset_executor(broken: ProcessPoolExecutor) -> None:
    """Drop a pool whose workers died, so the next run starts a new one."""
    global _executor
    with _executor_lock:
        if _executor is broken:
            _executor = None
    broken.shutdown(wait=False, cancel_futures=True)


def _string(value, what: str, required: bool = True) -> str:
    if value is None and not required:
        return ""
    if not isinstance(value, str) or (required and not value):
        raise ClinkerRequestError(f"{what} must be a non-empty string")
    return value


def _integer(value, what: str) -> int:
    if not isinstance(value, int) or isinstance(value, bool) or value < 0:
        raise ClinkerRequestError(f"{what} must be a non-negative integer")
    return value


def _gene(raw, where: str) -> Gene:
    if not isinstance(raw, dict):
        raise ClinkerRequestError(f"{where} must be an object")
    start = _integer(raw.get("start"), f"{where}.start")
    end = _integer(raw.get("end"), f"{where}.end")
    if end <= start:
        raise ClinkerRequestError(f"{where} must end after it starts")
    strand = raw.get("strand")
    if strand not in (1, -1, 0, None):
        raise ClinkerRequestError(f"{where}.strand must be 1, -1, 0 or null")
    translation = _string(raw.get("translation"), f"{where}.translation", required=False)
    if len(translation) > MAX_TRANSLATION_LENGTH:
        raise ClinkerRequestError(
            f"{where}.translation is longer than {MAX_TRANSLATION_LENGTH:,} residues"
        )
    names = raw.get("names") or {}
    if not isinstance(names, dict) or not all(
        isinstance(key, str) and isinstance(value, str) for key, value in names.items()
    ):
        raise ClinkerRequestError(f"{where}.names must map strings to strings")
    return Gene(
        label=_string(raw.get("label"), f"{where}.label"),
        names=names,
        start=start,
        end=end,
        strand=strand,
        translation=translation.strip().rstrip("*"),
    )


def parse_clusters(body) -> tuple[list[Cluster], float]:
    """The clusters of a request as clinker Clusters, and the least identity to link genes at.

    Request body:
        clusters: [{"name": str, "loci": [{"name": str, "start": int, "end": int,
            "genes": [{"label": str, "names": {str: str}, "start": int, "end": int,
            "strand": 1 | -1, "translation": str}]}]}]
            Positions are 0-based and end exclusive, in the locus' record; clinker
            draws each locus from its start.
        identity: optional, the least identity (0 to 1) of two genes to link them
    """
    if not isinstance(body, dict):
        raise ClinkerRequestError("Expected a JSON object")
    raw_clusters = body.get("clusters")
    if not isinstance(raw_clusters, list) or not raw_clusters:
        raise ClinkerRequestError("'clusters' must be a non-empty list")
    if len(raw_clusters) > MAX_CLUSTERS:
        raise ClinkerRequestError(f"At most {MAX_CLUSTERS} clusters can be compared at once")

    identity = body.get("identity", DEFAULT_IDENTITY)
    if (
        not isinstance(identity, (int, float))
        or isinstance(identity, bool)
        or not 0 <= identity <= 1
    ):
        raise ClinkerRequestError("'identity' must be a number from 0 to 1")

    clusters = []
    gene_count = 0
    for i, raw_cluster in enumerate(raw_clusters):
        where = f"clusters[{i}]"
        if not isinstance(raw_cluster, dict):
            raise ClinkerRequestError(f"{where} must be an object")
        raw_loci = raw_cluster.get("loci")
        if not isinstance(raw_loci, list) or not raw_loci:
            raise ClinkerRequestError(f"{where}.loci must be a non-empty list")
        loci = []
        for j, raw_locus in enumerate(raw_loci):
            locus_where = f"{where}.loci[{j}]"
            if not isinstance(raw_locus, dict):
                raise ClinkerRequestError(f"{locus_where} must be an object")
            raw_genes = raw_locus.get("genes")
            if not isinstance(raw_genes, list):
                raise ClinkerRequestError(f"{locus_where}.genes must be a list")
            gene_count += len(raw_genes)
            if gene_count > MAX_GENES:
                raise ClinkerRequestError(f"At most {MAX_GENES:,} genes can be compared at once")
            start = _integer(raw_locus.get("start"), f"{locus_where}.start")
            end = _integer(raw_locus.get("end"), f"{locus_where}.end")
            if end <= start:
                raise ClinkerRequestError(f"{locus_where} must end after it starts")
            loci.append(Locus(
                _string(raw_locus.get("name"), f"{locus_where}.name"),
                [_gene(raw, f"{locus_where}.genes[{k}]") for k, raw in enumerate(raw_genes)],
                start=start,
                end=end,
            ))
        clusters.append(Cluster(_string(raw_cluster.get("name"), f"{where}.name"), loci))
    return clusters, float(identity)


def align(clusters: list[Cluster], identity: float = DEFAULT_IDENTITY) -> Globaligner:
    """Aligns every pair of clusters and groups their genes, as clinker's command does."""
    aligner = Globaligner()
    aligner.add_clusters(*clusters)
    pairs = list(combinations(clusters, 2))
    if not pairs:
        return aligner

    # Each its own copy of the configuration, as clinker takes the substitution matrix out
    jobs = [(dict(aligner.aligner_config), one, two, identity) for one, two in pairs]
    if _workers() == 1:
        alignments = [Globaligner._align_clusters(*job) for job in jobs]
    else:
        executor = _get_executor()
        try:
            alignments = list(executor.map(Globaligner._align_clusters, *zip(*jobs)))
        except BrokenProcessPool:
            _reset_executor(executor)
            raise

    for alignment in alignments:
        aligner.add_alignment(alignment)
    aligner.build_gene_groups()
    return aligner


def _safe_for_script(value):
    """The value with '<' in its strings escaped as JSON does, so no string ends clinker's <script>.

    clinker writes the data into a <script> element as JSON, which leaves '<' as it is,
    so a gene name holding '</script>' would end the script and start markup.
    """
    if isinstance(value, str):
        return value.replace("<", "‹") if "<" in value else value
    if isinstance(value, list):
        return [_safe_for_script(item) for item in value]
    if isinstance(value, dict):
        return {key: _safe_for_script(item) for key, item in value.items()}
    return value


def comparison_page(aligner: Globaligner) -> str:
    """clinker's self-contained page of the comparison, with its figure and controls."""
    data = _safe_for_script(aligner.to_data())
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "clinker.html"
        save_html(data, str(path))
        return path.read_text(encoding="utf-8")
