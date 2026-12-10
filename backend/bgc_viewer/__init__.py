"""
BGC Viewer - A viewer for biosynthetic gene clusters.
"""

# Get version from package metadata
try:
    from importlib.metadata import version

    __version__ = version("bgc-viewer")
except ImportError:
    # Fallback for development/uninstalled package
    __version__ = "0.0.0-dev"

# Version of the REST API, as major.minor, which frontends check before they connect. It
# is apart from the package version, as a frontend may be older or newer than the backend.
# Raise the minor version for additions, and the major one (with minor back to 0) for
# changes that break existing frontends. A frontend that uses an addition raises its
# REQUIRED_API_VERSION (frontend/src/services/api.ts) to match.
API_VERSION = "1.0"

__author__ = "Your Name"
__email__ = "your.email@example.com"

# Don't import app here to avoid circular imports when running with -m
# from .app import app

__all__: list[str] = []
