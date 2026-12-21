from flask import Flask, Response, jsonify, request, send_from_directory, session, stream_with_context
from flask_cors import CORS
from flask_session import Session
import importlib.util
import json
import os
import re
import sys
import threading
import urllib.error
import urllib.request
from pathlib import Path
from typing import Optional
from functools import lru_cache, wraps
from waitress import serve
from dotenv import load_dotenv

# Import version from package
from . import API_VERSION, __version__
from .header_session import SESSION_HEADER, HeaderSessionMiddleware
from .preprocessing import preprocess_antismash_files
from .data_loader import load_specific_record
from .file_utils import match_location
from .database import get_database_entries, get_database_info
from .search.api import (
    ValuesResponse,
    add_record_details,
    build_schema_response,
    error_response,
    parse_search_request,
    parse_values_request,
    run_search,
)
from .search.build_state import guard_build_state
from .search.index import (
    SearchError,
    field_values,
    open_index,
)

# Load environment variables from .env file
load_dotenv()

# Configuration: Determine if running in public or local mode
# PUBLIC mode: Restricted access, no filesystem browsing, fixed data directory or index file.
# LOCAL mode (default): Full access to filesystem, preprocessing, etc.
PUBLIC_MODE = os.getenv("BGCV_PUBLIC_MODE", "false").lower() == "true"

# clinker comparisons of selected regions: optional. They need the clinker extra
# (pip install "bgc-viewer[clinker]"), and are on when it is installed, unless
# BGCV_CLINKER is 'false'. Whether clinker is installed is checked without importing
# it, as it brings numpy, scipy and Biopython.
CLINKER_INSTALLED = importlib.util.find_spec("clinker") is not None
CLINKER_SWITCHED_ON = os.getenv("BGCV_CLINKER", "true").lower() != "false"
CLINKER_ENABLED = CLINKER_INSTALLED and CLINKER_SWITCHED_ON


def clinker_state() -> str:
    """Why clinker comparisons are on or off, for the startup message and errors."""
    if not CLINKER_SWITCHED_ON:
        return "DISABLED (BGCV_CLINKER=false)"
    if not CLINKER_INSTALLED:
        return 'NOT INSTALLED (pip install "bgc-viewer[clinker]")'
    return "ENABLED"


# Whether users may connect the frontend served here to another API. The frontend reads
# this from /config.json.
CUSTOM_API_ALLOWED = os.getenv("BGCV_CUSTOM_API", "true").lower() != "false"

# Get the directory where this module is installed
app_dir = Path(__file__).parent
# Look for frontend build directory (in development: ../../frontend/build, in package: static)
frontend_build_dir = app_dir.parent.parent / "frontend" / "build"
if not frontend_build_dir.exists():
    # Fallback to package static directory when installed
    frontend_build_dir = app_dir / "static"

app = Flask(__name__, static_folder=str(frontend_build_dir), static_url_path="/static")

# Configure session management
if PUBLIC_MODE:
    secret_key = os.getenv("BGCV_SECRET_KEY")
    if not secret_key:
        raise RuntimeError(
            "BGCV_SECRET_KEY environment variable must be set in PUBLIC_MODE."
        )
    app.config["SECRET_KEY"] = secret_key
else:
    app.config["SECRET_KEY"] = os.getenv("BGCV_SECRET_KEY", os.urandom(24))

# Track whether we attempted Redis and fell back to filesystem
REDIS_FALLBACK = False

if PUBLIC_MODE:
    # Use Redis for production multi-user deployment
    try:
        import redis

        redis_url = os.getenv("REDIS_URL", "redis://localhost:6379")
        app.config["SESSION_TYPE"] = "redis"
        app.config["SESSION_REDIS"] = redis.from_url(redis_url)
    except ImportError:
        # Fallback to filesystem if redis is not available
        REDIS_FALLBACK = True
        from cachelib.file import FileSystemCache

        session_dir = os.getenv("SESSION_DIR", "/tmp/bgc_viewer_sessions")
        app.config["SESSION_TYPE"] = "cachelib"
        app.config["SESSION_CACHELIB"] = FileSystemCache(cache_dir=session_dir)
else:
    # Use filesystem for local development
    from cachelib.file import FileSystemCache

    session_dir = os.getenv("SESSION_DIR", "/tmp/bgc_viewer_sessions")
    app.config["SESSION_TYPE"] = "cachelib"
    app.config["SESSION_CACHELIB"] = FileSystemCache(cache_dir=session_dir)

app.config["SESSION_PERMANENT"] = False
app.config["SESSION_COOKIE_NAME"] = "bgc_viewer_session"
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
# Only use Secure cookies in production with HTTPS
if PUBLIC_MODE and os.getenv("HTTPS_ENABLED", "false").lower() == "true":
    app.config["SESSION_COOKIE_SECURE"] = True

Session(app)
app.wsgi_app = HeaderSessionMiddleware(  # type: ignore[method-assign]
    app.wsgi_app, app.config["SESSION_COOKIE_NAME"]
)

# Pages served from this computer, on any port
LOCAL_ORIGINS = r"https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$"


def allowed_origins(public_mode: bool, configured: str) -> list[str]:
    """The origins whose pages may use the API, from BGCV_ALLOWED_ORIGINS.

    In public mode these are all origins, unless some are configured. In local mode the
    API reads the file system, so pages of other sites are only allowed when configured.
    """
    origins = [origin.strip().rstrip("/") for origin in configured.split(",") if origin.strip()]
    if public_mode:
        return origins or ["*"]
    return [LOCAL_ORIGINS, *origins]


CORS(
    app,
    origins=allowed_origins(PUBLIC_MODE, os.getenv("BGCV_ALLOWED_ORIGINS", "")),
    supports_credentials=True,
    expose_headers=[SESSION_HEADER],
    # Lets browsers remember the answer to a preflight, which the session header asks for
    max_age=600,
)

# Define hardcoded paths for PUBLIC mode
# In PUBLIC mode: Fixed paths (mounted in Docker container)
# In LOCAL mode: Paths come from session/environment
PUBLIC_INDEX_DIR = "/index"
PUBLIC_DATA_ROOT = "/data_root"


def get_public_database_path():
    """Get the full path to the database file in PUBLIC mode."""
    filename = os.getenv("BGCV_INDEX_FILENAME", "attributes.db")
    return str(Path(PUBLIC_INDEX_DIR) / filename)


# Preprocessing status tracking (only used in LOCAL_MODE)
if not PUBLIC_MODE:
    PREPROCESSING_STATUS = {
        "is_running": False,
        "current_file": None,
        "files_processed": 0,
        "total_files": 0,
        "status": "idle",  # 'idle', 'running', 'completed', 'error'
        "error_message": None,
        "folder_path": None,
    }


def record_cache_build_id(db_path: str, db_info: dict | None = None) -> str:
    """Build generation token for the record-data cache of ``db_path``.

    ``populate_metadata_table()`` rewrites the timestamp on every preprocessing
    run, so an in-place rebuild yields a new token and entries cached from the
    build that was deleted become unreachable. Because the token is read from the
    live database on every request, the previous generation disappears the
    moment the rebuild deletes the old file: no request can serve record data
    from a database that no longer exists.

    Args:
        db_path: Full path to the database file
        db_info: Already-read database info, to avoid a second metadata read

    Returns:
        The build id, or an empty string when the database cannot be read.
        Callers validate database metadata before consulting the cache, so an
        unreadable database never reaches a cached entry anyway.
    """
    if db_info is None:
        try:
            db_info = get_database_info(db_path)
        except Exception:
            return ""
    if not db_info or "error" in db_info:
        return ""
    return str(db_info.get("build_id") or "")


# LRU cache for loaded AntiSMASH data to support multiple users efficiently
@lru_cache(maxsize=100)
def load_cached_entry(entry_id: str, db_path: str, data_dir: str, build_id: str):
    """
    Load and cache AntiSMASH entry data.

    Args:
        entry_id: Entry ID in format "filename:record_id"
        db_path: Full path to the database file (used as cache key)
        data_dir: Data directory path (where the JSON files are located)
        build_id: Build generation of the database (see record_cache_build_id)

    Returns:
        Loaded AntiSMASH data for the specified entry

    Note:
        The cache key includes db_path so switching databases cannot reuse an
        entry, and build_id so an in-place rebuild of the same path cannot be
        served stale record data. The record JSON and the byte offsets stored in
        the database both change when a folder is re-preprocessed, so the
        generation is part of correctness, not just freshness.
    """
    filename, record_id = entry_id.split(":", 1)
    file_path = Path(data_dir) / filename
    return load_specific_record(str(file_path), record_id, data_dir, db_path)


class RecordSourceError(Exception):
    """Why records cannot be loaded, with the HTTP status to answer with."""

    def __init__(self, message: str, status: int):
        super().__init__(message)
        self.status = status


def current_record_source() -> tuple[str, str, str]:
    """The database, data root and build id that records are loaded from.

    In public mode these are fixed; in local mode they come from the database
    selected in the session and its metadata.

    Raises:
        RecordSourceError: when no usable database is selected
    """
    if PUBLIC_MODE:
        db_path = get_public_database_path()
        return db_path, PUBLIC_DATA_ROOT, record_cache_build_id(db_path)

    db_path = session.get("current_database_path")
    if not db_path:
        raise RecordSourceError("No database selected. Please select a database first.", 400)
    if not Path(db_path).exists():
        raise RecordSourceError(f"Database file does not exist: {db_path}", 404)
    try:
        db_info = get_database_info(db_path)
    except Exception as e:
        raise RecordSourceError(f"Invalid data_root in database metadata: {str(e)}", 500)
    if "error" in db_info:
        raise RecordSourceError(f"Failed to read database metadata: {db_info.get('error')}", 500)
    data_root = db_info.get("data_root")
    if not data_root:
        raise RecordSourceError("Database metadata missing data_root", 500)
    return db_path, data_root, record_cache_build_id(db_path, db_info)


def record_file_path(data_root: str, filename: str) -> Path:
    """The data file of an entry, which in public mode must lie in the data root.

    Raises:
        RecordSourceError: when the file is outside the data root or missing
    """
    file_path = Path(data_root) / filename
    if PUBLIC_MODE:
        try:
            file_path.resolve().relative_to(Path(data_root).resolve())
        except ValueError:
            raise RecordSourceError("Access denied: File must be within the data root folder", 403)
    if not file_path.exists():
        raise RecordSourceError(f"File {filename} not found in database folder", 404)
    return file_path


def get_current_entry_data():
    """
    Get the currently loaded AntiSMASH data for the current session.

    Returns:
        Tuple of (data, data_root) or (None, None) if no data loaded
    """
    entry_id = session.get("loaded_entry_id")
    if not entry_id:
        return None, None

    try:
        db_path, data_root, build_id = current_record_source()
    except RecordSourceError:
        return None, None

    # Load from cache (keyed by db_path and build generation so a rebuild of
    # the same path cannot serve stale record data)
    try:
        data = load_cached_entry(entry_id, db_path, data_root, build_id)
        return data, data_root
    except Exception:
        return None, None


@app.route("/")
def index():
    """Serve the main Vue.js SPA."""
    try:
        return send_from_directory(app.static_folder, "index.html")
    except FileNotFoundError:
        return (
            jsonify(
                {
                    "error": "Frontend not built or not included in package. Run 'npm run build' in the frontend directory."
                }
            ),
            404,
        )


@app.route("/config.json")
def frontend_config():
    """The settings of the frontend, in place of the config.json of its build."""
    response = jsonify({"apiUrl": "", "allowCustomApi": CUSTOM_API_ALLOWED})
    response.headers["Cache-Control"] = "no-store"
    return response


@app.route("/<path:path>")
def spa_fallback(path):
    """Fallback for SPA routing - serve index.html for all non-API routes."""
    if path.startswith("api/"):
        # Let API routes be handled by their specific handlers
        return jsonify({"error": "API endpoint not found"}), 404

    # For all other routes, try to serve static files first
    try:
        return send_from_directory(app.static_folder, path)
    except FileNotFoundError:
        # Fallback to index.html for SPA routing
        try:
            return send_from_directory(app.static_folder, "index.html")
        except FileNotFoundError:
            return (
                jsonify(
                    {
                        "error": "Frontend not found - ensure 'npm run build' was executed and static files are included in package"
                    }
                ),
                404,
            )


@app.route("/api/status")
def get_status():
    """API endpoint to get current file and data loading status."""
    # Determine the current data directory
    current_data_root = None

    if PUBLIC_MODE:
        # In public mode, use hardcoded data root
        current_data_root = PUBLIC_DATA_ROOT
    else:
        # In local mode, check session database path
        db_path = session.get("current_database_path")
        if db_path:
            db_info = get_database_info(db_path)
            if "error" not in db_info:
                current_data_root = db_info.get("data_root")

    # Check if this session has loaded data
    has_loaded_data = session.get("loaded_entry_id") is not None

    return jsonify(
        {
            "has_loaded_data": has_loaded_data,
            "current_data_directory": current_data_root,
            "public_mode": PUBLIC_MODE,
            "clinker_enabled": CLINKER_ENABLED,
        }
    )


# Filesystem browsing endpoint - only available in local mode
if not PUBLIC_MODE:

    @app.route("/api/browse")
    def browse_filesystem():
        """API endpoint to browse the server's filesystem."""
        path = request.args.get("path", ".")

        try:
            # Resolve the path
            resolved_path = Path(path).resolve()

            if not resolved_path.exists():
                return jsonify({"error": "Path does not exist"}), 404

            if not resolved_path.is_dir():
                return jsonify({"error": "Path is not a directory"}), 400

            items = []

            # Add parent directory option (except for filesystem root)
            if resolved_path.parent != resolved_path:  # Not at filesystem root
                items.append(
                    {
                        "name": "..",
                        "type": "directory",
                        "path": str(resolved_path.parent),
                    }
                )

            # List directory contents
            for item in sorted(resolved_path.iterdir()):
                try:
                    if item.is_dir():
                        items.append(
                            {"name": item.name, "type": "directory", "path": str(item)}
                        )
                    elif (
                        item.suffix.lower() == ".json"
                        or item.name.endswith(".json.gz")
                        or item.name.endswith(".json.bz2")
                    ):
                        items.append(
                            {
                                "name": item.name,
                                "type": "file",
                                "path": str(item),
                                "size": item.stat().st_size,
                            }
                        )
                    elif item.suffix.lower() == ".db":
                        items.append(
                            {
                                "name": item.name,
                                "type": "database",
                                "path": str(item),
                                "size": item.stat().st_size,
                            }
                        )
                except (OSError, PermissionError):
                    # Skip items we can't access
                    continue

            return jsonify({"current_path": str(resolved_path), "items": items})

        except PermissionError:
            return jsonify({"error": "Permission denied"}), 403
        except Exception as e:
            return jsonify({"error": f"Failed to browse directory: {str(e)}"}), 500


if not PUBLIC_MODE:

    @app.route("/api/scan-folder", methods=["POST"])
    def scan_folder_for_json():
        """API endpoint to scan a folder recursively for JSON files."""
        data = request.get_json()
        folder_path = data.get("path")

        if not folder_path:
            return jsonify({"error": "No folder path provided"}), 400

        try:
            # Resolve the path
            resolved_path = Path(folder_path).resolve()

            if not resolved_path.exists():
                return jsonify({"error": "Folder does not exist"}), 404

            if not resolved_path.is_dir():
                return jsonify({"error": "Path is not a directory"}), 400

            # Scan recursively for JSON files (including compressed)
            json_files = []
            try:
                # Use rglob to recursively find all JSON files (uncompressed and compressed)
                for pattern in ["*.json", "*.json.gz", "*.json.bz2"]:
                    for json_file in resolved_path.rglob(pattern):
                        try:
                            is_tantivy_metadata = (
                                json_file.parent.name == "tantivy.index"
                                and json_file.name in {".managed.json", "meta.json"}
                            )
                            if json_file.is_file() and not is_tantivy_metadata:
                                # Calculate relative path from the base folder for display
                                relative_path = json_file.relative_to(resolved_path)
                                json_files.append(
                                    {
                                        "name": json_file.name,
                                        "path": str(json_file),
                                        "relative_path": str(relative_path),
                                        "size": json_file.stat().st_size,
                                        "directory": (
                                            str(
                                                json_file.parent.relative_to(
                                                    resolved_path
                                                )
                                            )
                                            if json_file.parent != resolved_path
                                            else "."
                                        ),
                                    }
                                )
                        except (OSError, PermissionError):
                            # Skip files we can't access
                            continue
            except PermissionError:
                return jsonify({"error": "Permission denied to read folder"}), 403

            # Sort by relative path for better organization
            json_files.sort(key=lambda x: x["relative_path"])

            return jsonify(
                {
                    "folder_path": str(resolved_path),
                    "json_files": json_files,
                    "count": len(json_files),
                    "scan_type": "recursive",
                }
            )

        except PermissionError:
            return jsonify({"error": "Permission denied"}), 403
        except Exception as e:
            return jsonify({"error": f"Failed to scan folder: {str(e)}"}), 500


@app.route("/api/load-entry", methods=["POST"])
def load_database_entry():
    """Load a specific file+record entry from the database."""
    data = request.get_json()
    entry_id = data.get("id")  # Format: "filename:record_id"

    if not entry_id:
        return jsonify({"error": "No entry ID provided"}), 400

    try:
        # Parse entry ID
        if ":" not in entry_id:
            return jsonify({"error": "Invalid entry ID format"}), 400

        filename, record_id = entry_id.split(":", 1)

        # The database and data root depend on the mode; the file must lie in the
        # data root (checked in public mode)
        try:
            db_path, data_root, build_id = current_record_source()
            record_file_path(data_root, filename)
        except RecordSourceError as e:
            return jsonify({"error": str(e)}), e.status

        # Load the specific record through the cache (keyed by db_path and build
        # generation so a rebuild cannot leave this entry stale), so the record
        # endpoints that follow reuse it instead of loading it again
        modified_data = load_cached_entry(entry_id, db_path, data_root, build_id)

        if not modified_data:
            return (
                jsonify({"error": f"Record {record_id} not found in {filename}"}),
                404,
            )

        # Store entry reference in session (not the full data)
        try:
            session["loaded_entry_id"] = entry_id
            session["loaded_entry_metadata"] = {
                "filename": filename,
                "record_id": record_id,
            }
        except Exception as e:
            return (
                jsonify(
                    {
                        "error": f"Failed to save session data: {str(e)}. Session storage may be unavailable."
                    }
                ),
                503,
            )

        # Get the loaded record info
        loaded_record = modified_data["records"][0] if modified_data["records"] else {}

        # Get file attributes if available
        file_metadata = modified_data.get("file_attributes", {})

        return jsonify(
            {
                "message": f"Successfully loaded {filename}:{record_id}",
                "filename": filename,
                "record_id": record_id,
                "record_info": {
                    "id": loaded_record.get("id"),
                    "description": loaded_record.get("description"),
                    "feature_count": len(loaded_record.get("features", [])),
                },
                "file_metadata": file_metadata,
            }
        )

    except json.JSONDecodeError as e:
        return jsonify({"error": f"Invalid JSON file: {str(e)}"}), 400
    except Exception as e:
        return jsonify({"error": f"Failed to load entry: {str(e)}"}), 500


@app.route("/api/records/<record_id>/regions")
def get_record_regions(record_id):
    """API endpoint to get all regions for a specific record."""
    # Get data from session cache
    antismash_data, data_root = get_current_entry_data()

    if not antismash_data:
        return jsonify({"error": "No data loaded. Please load an entry first."}), 404

    record = next(
        (r for r in antismash_data.get("records", []) if r.get("id") == record_id), None
    )
    if not record:
        return jsonify({"error": "Record not found"}), 404

    # Filter features to get only regions
    regions = []
    for feature in record.get("features", []):
        if feature.get("type") == "region":
            # Parse location to get start/end coordinates
            start, end = match_location(feature.get("location", "")) or (0, 0)

            region_info = {
                "id": f"region_{feature.get('qualifiers', {}).get('region_number', ['unknown'])[0]}",
                "region_number": feature.get("qualifiers", {}).get(
                    "region_number", ["unknown"]
                )[0],
                "location": feature.get("location"),
                "start": start,
                "end": end,
                "product": feature.get("qualifiers", {}).get("product", ["unknown"]),
                "rules": feature.get("qualifiers", {}).get("rules", []),
            }
            regions.append(region_info)

    return jsonify(
        {"record_id": record_id, "regions": sorted(regions, key=lambda x: x["start"])}
    )


@app.route("/api/records/<record_id>/features")
def get_record_features(record_id):
    """API endpoint to get all features for a specific record."""
    # Get data from session cache
    antismash_data, data_root = get_current_entry_data()

    if not antismash_data:
        return jsonify({"error": "No data loaded. Please load an entry first."}), 404

    # Get optional query parameters
    feature_type = request.args.get("type")
    limit = request.args.get("limit", type=int)

    record = next(
        (r for r in antismash_data.get("records", []) if r.get("id") == record_id), None
    )
    if not record:
        return jsonify({"error": "Record not found"}), 404

    features = record.get("features", [])

    # Filter by type if specified
    if feature_type:
        features = [f for f in features if f.get("type") == feature_type]

    # Limit results if specified
    if limit:
        features = features[:limit]

    return jsonify(
        {
            "record_id": record_id,
            "feature_type": feature_type or "all",
            "count": len(features),
            "features": features,
        }
    )


# Most ranges one request may ask features for
MAX_FEATURE_RANGES = 500


def _parse_feature_ranges(body) -> tuple[list[dict], set[str] | None, set[str]]:
    """The ranges, feature types and excluded qualifiers of a feature ranges request.

    Raises:
        ValueError: with a message for the client when the request is malformed
    """
    if not isinstance(body, dict):
        raise ValueError("Expected a JSON object")
    ranges = body.get("ranges")
    if not isinstance(ranges, list) or not ranges:
        raise ValueError("'ranges' must be a non-empty list")
    if len(ranges) > MAX_FEATURE_RANGES:
        raise ValueError(f"At most {MAX_FEATURE_RANGES} ranges can be asked at once")

    parsed = []
    for index, item in enumerate(ranges):
        if not isinstance(item, dict):
            raise ValueError(f"Range {index} must be an object")
        entry_id = item.get("entry_id")
        start, end = item.get("start"), item.get("end")
        if not isinstance(entry_id, str) or ":" not in entry_id:
            raise ValueError(f"Range {index} needs an 'entry_id' of the form 'filename:record_id'")
        # bool is an int subclass, but not a position. Checked one by one, so the type
        # checker knows both are ints after
        if (
            not isinstance(start, int) or isinstance(start, bool)
            or not isinstance(end, int) or isinstance(end, bool)
        ):
            raise ValueError(f"Range {index} needs integer 'start' and 'end'")
        if start < 0 or end < start:
            raise ValueError(f"Range {index} must have 0 <= start <= end")
        parsed.append({"entry_id": entry_id, "start": start, "end": end})

    def string_set(key):
        value = body.get(key)
        if value is None:
            return None
        if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
            raise ValueError(f"'{key}' must be a list of strings")
        return set(value)

    return parsed, string_set("types"), string_set("exclude_qualifiers") or set()


def _features_in_range(features, start: int, end: int, types, exclude_qualifiers):
    """The features overlapping [start, end), of the given types if any are given.

    A feature that crosses the origin of a circular record has no single span and
    is left out, as in the viewer.
    """
    selected = []
    for feature in features:
        if types is not None and feature.get("type") not in types:
            continue
        span = match_location(feature.get("location", ""))
        if not span or span[0] >= end or span[1] <= start:
            continue
        if exclude_qualifiers and feature.get("qualifiers"):
            feature = {
                **feature,
                "qualifiers": {
                    key: value
                    for key, value in feature["qualifiers"].items()
                    if key not in exclude_qualifiers
                },
            }
        selected.append(feature)
    return selected


@app.route("/api/features/ranges", methods=["POST"])
def get_features_in_ranges():
    """Features of several records, each within a location range.

    Unlike the record endpoints, this does not use the entry loaded in the session,
    so a viewer can show parts of many records at once without loading each in
    turn, and gets only the features it shows instead of whole records.

    Request body:
        ranges: [{"entry_id": "filename:record_id", "start": int, "end": int}, ...]
            0-based, end exclusive, as feature locations are
        types: optional feature types to return, e.g. ["CDS", "PFAM_domain"];
            all types without
        exclude_qualifiers: optional qualifiers to leave out of the features,
            e.g. ["translation"] to save the protein sequences

    Returns {"results": [...]}, one per range in the order asked: the range with
    its features, or with an error when its record could not be loaded.
    """
    try:
        ranges, types, exclude_qualifiers = _parse_feature_ranges(request.get_json(silent=True))
    except ValueError as e:
        return jsonify({"error": str(e)}), 400

    try:
        db_path, data_root, build_id = current_record_source()
    except RecordSourceError as e:
        return jsonify({"error": str(e)}), e.status

    # Each record is loaded once, however many of its ranges are asked
    records = {}

    def load_record(entry_id):
        if entry_id not in records:
            filename, record_id = entry_id.split(":", 1)
            try:
                record_file_path(data_root, filename)
                data = load_cached_entry(entry_id, db_path, data_root, build_id)
            except RecordSourceError as e:
                records[entry_id] = str(e)
                return records[entry_id]
            except Exception as e:
                records[entry_id] = f"Failed to load {entry_id}: {str(e)}"
                return records[entry_id]
            record = next(
                (r for r in (data or {}).get("records", []) if r.get("id") == record_id),
                None,
            )
            records[entry_id] = record if record else f"Record {record_id} not found in {filename}"
        return records[entry_id]

    results = []
    for item in ranges:
        record = load_record(item["entry_id"])
        if isinstance(record, str):
            results.append({**item, "error": record, "features": []})
            continue
        features = _features_in_range(
            record.get("features", []), item["start"], item["end"], types, exclude_qualifiers
        )
        results.append({**item, "features": features})

    return jsonify({"results": results})


@app.route("/api/clinker", methods=["POST"])
def clinker_comparison():
    """Compares gene clusters with clinker: its page of the comparison, as HTML.

    The clusters come with their genes and protein sequences, so clusters of any source
    can be compared, also of records loaded in the browser only. See
    clinker_compare.parse_clusters for the request body.

    Answers 404 when clinker is not installed or switched off (see CLINKER_ENABLED).
    """
    if not CLINKER_ENABLED:
        return jsonify({"error": f"clinker comparisons are {clinker_state().lower()}"}), 404

    # clinker brings numpy, scipy and Biopython, loaded on first use only
    from . import clinker_compare

    try:
        clusters, identity = clinker_compare.parse_clusters(request.get_json(silent=True))
    except clinker_compare.ClinkerRequestError as e:
        return jsonify({"error": str(e)}), 400

    try:
        aligner = clinker_compare.align(clusters, identity)
        page = clinker_compare.comparison_page(aligner)
    except Exception as e:
        app.logger.exception("clinker failed")
        return jsonify({"error": f"clinker failed: {e}"}), 500

    return Response(page, mimetype="text/html")


@app.route("/api/version")
def get_version():
    """API endpoint to get the version of the backend, and of the API it offers."""
    return jsonify({"version": __version__, "api_version": API_VERSION, "name": "BGC Viewer"})

ANTISMASH_DB_OUTPUT_URL = "https://antismash-db.secondarymetabolites.org/output"
ACCESSION_PATTERN = re.compile(r'^[A-Za-z0-9_.-]+$')
MIBIG_REPOSITORY_URL = "https://mibig.secondarymetabolites.org/repository"
# The file name in the MIBiG repository is the entry ID without its version
MIBIG_ID_PATTERN = re.compile(r'(BGC\d{7})\.\d+')

def stream_external_json(url, source_name, not_found_error):
    """Stream a JSON file from an external database to the client.

    These databases do not send CORS headers, so the browser can't fetch them directly.
    """
    try:
        upstream = urllib.request.urlopen(url, timeout=30)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return jsonify({"error": not_found_error}), 404
        return jsonify({"error": f"{source_name} returned HTTP {e.code}"}), 502
    except (urllib.error.URLError, TimeoutError) as e:
        return jsonify({"error": f"Could not reach {source_name}: {e}"}), 502

    def generate():
        with upstream:
            while chunk := upstream.read(64 * 1024):
                yield chunk

    headers = {}
    if upstream.headers.get('Content-Length'):
        headers['Content-Length'] = upstream.headers['Content-Length']
    return Response(stream_with_context(generate()), mimetype='application/json', headers=headers)

@app.route('/api/antismash-db/<accession>')
def proxy_antismash_db(accession):
    """API endpoint to fetch an antiSMASH JSON file from antiSMASH DB."""
    if not ACCESSION_PATTERN.match(accession) or accession in ('.', '..'):
        return jsonify({"error": "Invalid accession number"}), 400

    url = f"{ANTISMASH_DB_OUTPUT_URL}/{accession}/{accession}.json"
    return stream_external_json(url, "antiSMASH DB", f"Accession {accession} not found in antiSMASH DB")

@app.route('/api/mibig/<entry_id>')
def proxy_mibig(entry_id):
    """API endpoint to fetch the antiSMASH JSON file of a versioned MIBiG entry (e.g. BGC0002204.3)."""
    match = MIBIG_ID_PATTERN.fullmatch(entry_id)
    if not match:
        return jsonify({"error": "Invalid MIBiG entry ID"}), 400

    url = f"{MIBIG_REPOSITORY_URL}/{entry_id}/generated/{match.group(1)}.json"
    return stream_external_json(url, "MIBiG", f"Entry {entry_id} not found in MIBiG")

@app.route('/api/records/<record_id>/mibig-entries/<locus_tag>')
def get_mibig_entries(record_id, locus_tag):
    """API endpoint to get MiBIG entries for a specific locus_tag.

    Returns MiBIG database matches for the specified BGC/locus_tag.
    Data structure: records[i].modules["antismash.modules.clusterblast"]["knowncluster"].mibig_entries[region][locus_tag]

    Query parameters:
        region: Region number to query (default: "1")
    """
    # Get region parameter from query string (defaults to "1")
    region = request.args.get("region", "1")

    # Get data from session cache
    antismash_data, data_root = get_current_entry_data()

    if not antismash_data:
        return jsonify({"error": "No data loaded. Please load an entry first."}), 404

    # Find the specified record
    record = next(
        (r for r in antismash_data.get("records", []) if r.get("id") == record_id), None
    )
    if not record:
        return jsonify({"error": "Record not found"}), 404

    # Navigate to MiBIG entries: modules -> antismash.modules.clusterblast -> knowncluster -> mibig_entries -> region -> locus_tag
    modules = record.get("modules", {})
    clusterblast = modules.get("antismash.modules.clusterblast", {})
    knowncluster = clusterblast.get("knowncluster", {})
    mibig_entries = knowncluster.get("mibig_entries", {})

    # Check if region key exists
    if region not in mibig_entries:
        return jsonify(
            {
                "record_id": record_id,
                "locus_tag": locus_tag,
                "region": region,
                "count": 0,
                "entries": [],
            }
        )

    # Get entries for the specific locus_tag in this region
    region_data = mibig_entries[region]
    locus_entries = region_data.get(locus_tag, [])

    if not locus_entries:
        return jsonify(
            {
                "record_id": record_id,
                "locus_tag": locus_tag,
                "region": region,
                "count": 0,
                "entries": [],
            }
        )

    # Format the entries with proper field names
    # Array format: [MIBiG Protein, Description, MIBiG Cluster, rank, MiBiG Product, % ID, BLAST Score, % Coverage, E-value]
    formatted_entries = []
    for entry in locus_entries:
        if len(entry) >= 9:
            formatted_entries.append(
                {
                    "mibig_protein": entry[0],
                    "description": entry[1],
                    "mibig_cluster": entry[2],
                    "rank": entry[3],
                    "mibig_product": entry[4],
                    "percent_identity": entry[5],
                    "blast_score": entry[6],
                    "percent_coverage": entry[7],
                    "evalue": entry[8],
                }
            )

    return jsonify(
        {
            "record_id": record_id,
            "locus_tag": locus_tag,
            "region": region,
            "count": len(formatted_entries),
            "entries": formatted_entries,
        }
    )


@app.route("/api/records/<record_id>/tfbs-hits")
def get_tfbs_hits(record_id):
    """API endpoint to get TFBS finder binding sites for a specific record.

    Returns binding site predictions from the antismash.modules.tfbs_finder module.
    Data structure: records[i].modules["antismash.modules.tfbs_finder"]["hits_by_region"][region]

    Query parameters:
        region: Region number to query; without it, the hits of every region
            of the record, in region order
    """
    region = request.args.get("region")

    # Get data from session cache
    antismash_data, data_root = get_current_entry_data()

    if not antismash_data:
        return jsonify({"error": "No data loaded"}), 400

    # Find the specified record
    record = next(
        (r for r in antismash_data.get("records", []) if r.get("id") == record_id), None
    )
    if not record:
        return jsonify({"error": f"Record '{record_id}' not found"}), 404

    # Navigate to TFBS hits: modules -> antismash.modules.tfbs_finder -> hits_by_region -> region
    modules = record.get("modules", {})
    tfbs_finder = modules.get("antismash.modules.tfbs_finder", {})
    hits_by_region = tfbs_finder.get("hits_by_region", {})

    if region is None:
        binding_sites = [
            hit
            for number in sorted(hits_by_region, key=_region_sort_key)
            for hit in hits_by_region[number]
        ]
    else:
        binding_sites = hits_by_region.get(region, [])

    return jsonify(
        {
            "record_id": record_id,
            "region": region,
            "count": len(binding_sites),
            "hits": binding_sites,
        }
    )


def _region_sort_key(number: str) -> tuple[int, str]:
    """Order region keys numerically, with any non-numeric key last."""
    return (int(number), "") if number.isdigit() else (sys.maxsize, number)


@app.route("/api/records/<record_id>/tta-codons")
def get_tta_codons(record_id):
    """API endpoint to get TTA codon positions for a specific record.

    Returns TTA codon positions from the antismash.modules.tta module.
    Data structure: records[i].modules["antismash.modules.tta"]["TTA codons"]

    Note: TTA codons are not region-specific and apply to the entire record.
    """
    # Get data from session cache
    antismash_data, data_root = get_current_entry_data()

    if not antismash_data:
        return jsonify({"error": "No data loaded"}), 400

    # Find the specified record
    record = next(
        (r for r in antismash_data.get("records", []) if r.get("id") == record_id), None
    )
    if not record:
        return jsonify({"error": f"Record '{record_id}' not found"}), 404

    # Navigate to TTA codons: modules -> antismash.modules.tta -> TTA codons
    modules = record.get("modules", {})
    tta_module = modules.get("antismash.modules.tta", {})
    tta_codons = tta_module.get("TTA codons", [])

    return jsonify(
        {"record_id": record_id, "count": len(tta_codons), "codons": tta_codons}
    )


@app.route("/api/records/<record_id>/resistance")
def get_resistance_features(record_id):
    """API endpoint to get resistance features for a specific record.

    Returns resistance gene predictions from the antismash.detection.genefunctions module.
    Data structure: records[i].modules["antismash.detection.genefunctions"]["tools"]["resist"]["best_hits"]

    Note: Resistance features are not region-specific and apply to the entire record.
    They are keyed by locus_tag (corresponding to CDS features).
    """
    # Get data from session cache
    antismash_data, data_root = get_current_entry_data()

    if not antismash_data:
        return jsonify({"error": "No data loaded"}), 400

    # Find the specified record
    record = next(
        (r for r in antismash_data.get("records", []) if r.get("id") == record_id), None
    )
    if not record:
        return jsonify({"error": f"Record '{record_id}' not found"}), 404

    # Navigate to resistance features: modules -> antismash.detection.genefunctions -> tools -> resist -> best_hits
    modules = record.get("modules", {})
    genefunctions = modules.get("antismash.detection.genefunctions", {})
    tools = genefunctions.get("tools", {})
    resist = tools.get("resist", {})
    best_hits = resist.get("best_hits", {})

    # Convert dict to list for easier frontend consumption
    resistance_features = []
    for locus_tag, hit_data in best_hits.items():
        resistance_features.append({"locus_tag": locus_tag, **hit_data})

    return jsonify(
        {
            "record_id": record_id,
            "count": len(resistance_features),
            "features": resistance_features,
        }
    )


# Database management endpoints - only available in local mode
if not PUBLIC_MODE:

    @app.route("/api/select-database", methods=["POST"])
    def select_database():
        """Select a database file and extract its data_root from metadata.

        This endpoint sets the database path in the session and returns metadata
        including data_root, index statistics, and version information.
        """
        data = request.get_json()
        db_file_path = data.get("path")

        if not db_file_path:
            return jsonify({"error": "No database file path provided"}), 400

        # Use the database module function to get database info
        result = get_database_info(db_file_path)

        if "error" in result:
            status_code = 404 if "does not exist" in result["error"] else 400
            return jsonify(result), status_code

        # Store database path in session
        try:
            session["current_database_path"] = result["database_path"]
        except Exception as e:
            return (
                jsonify(
                    {
                        "error": f"Failed to save session data: {str(e)}. Session storage may be unavailable."
                    }
                ),
                503,
            )

        return jsonify(
            {
                "message": "Database selected successfully",
                "database_path": result["database_path"],
                "data_root": result["data_root"],
                "index_stats": result["index_stats"],
                "version": result.get("version", ""),
            }
        )


if not PUBLIC_MODE:

    @app.route("/api/check_file_exists", methods=["POST"])
    def check_file_exists():
        """Check if a file exists at the given path.

        This is used to warn users if they're about to overwrite an existing index file.
        """
        data = request.get_json()
        file_path = data.get("path")

        if not file_path:
            return jsonify({"error": "No file path provided"}), 400

        # Check if the file exists
        exists = os.path.exists(file_path) and os.path.isfile(file_path)

        return jsonify({"exists": exists})


@app.route("/api/database-entries")
def get_database_entries_endpoint():
    """Get paginated list of all file+record entries from the current database."""
    # Get query parameters
    page = request.args.get("page", 1, type=int)
    per_page = min(request.args.get("per_page", 50, type=int), 100)  # Max 100 per page

    # Determine database path based on mode
    if PUBLIC_MODE:
        # In PUBLIC_MODE, use hardcoded database path
        db_path = get_public_database_path()
    else:
        # In LOCAL_MODE, get from session
        db_path = session.get("current_database_path")
        if not db_path:
            return (
                jsonify(
                    {"error": "No database selected. Please select a database first."}
                ),
                400,
            )
        if not Path(db_path).exists():
            return jsonify({"error": f"Database file does not exist: {db_path}"}), 404

    # Use the database module function
    result = get_database_entries(db_path, page, per_page)

    if "error" in result:
        return jsonify(result), 404 if "No database found" in result["error"] else 500

    return jsonify(result)


class NoDatabaseError(SearchError):
    """Raised when a search is attempted without a selected database."""

    code = "no_database"

    def __init__(self) -> None:
        super().__init__("No database selected. Please select a database first.")


class MissingDatabaseError(SearchError):
    """Raised when the selected database file no longer exists."""

    code = "missing_database"

    def __init__(self, path: str) -> None:
        super().__init__(f"Database file does not exist: {path}")


def _build_is_live() -> bool:
    """Whether this process is running a preprocessing build right now.

    Public mode never preprocesses, so no build can be live there and the
    status dict is not defined.
    """
    if PUBLIC_MODE:
        return False
    return bool(PREPROCESSING_STATUS.get("is_running"))


def _current_search_database() -> Path:
    """Resolve the database the current request should search.

    Shared by the search endpoints and the schema endpoint so both agree on
    which database is current and report an absent selection or a vanished
    file with the same structured errors.
    """
    if PUBLIC_MODE:
        return Path(get_public_database_path())

    db_path = session.get("current_database_path")
    if not db_path:
        raise NoDatabaseError()
    if not Path(db_path).exists():
        raise MissingDatabaseError(db_path)
    return Path(db_path)


def _open_search_index():
    """Open a fresh handle on the current database's sibling search index.

    The handle is never cached. Every search request opens its own
    :class:`~tantivy.Index`, and nothing may retain it
    past the request that created it: a live handle keeps the index memory
    mappings and the Tantivy meta lock pinned, so a cached reader would keep
    the deleted segments of an in-place rebuild alive and keep serving the
    previous corpus after the same path is rebuilt from different files.

    The build state is checked before anything is opened, so a request that
    lands inside the delete-and-rebuild window is rejected as rebuilding or
    interrupted instead of reaching a half-written or absent index.

    Callers must treat the returned object as request-scoped and must not
    store it on the module, the ``app``, or any other longer-lived object.
    """
    output_dir = _current_search_database().parent
    guard_build_state(output_dir, build_is_live=_build_is_live)
    return open_index(output_dir / "tantivy.index")


def search_errors(view):
    """Map structured search errors raised in a search route to a JSON response."""

    @wraps(view)
    def wrapper(*args, **kwargs):
        try:
            return view(*args, **kwargs)
        except SearchError as error:
            payload, status = error_response(error)
            return jsonify(payload), status

    return wrapper


@app.route("/api/search/region", methods=["POST"])
@search_errors
def search_region_endpoint():
    """Search the embedded index, returning one self-contained hit per region."""
    req = parse_search_request(request.get_json(silent=True))
    index = _open_search_index()
    return jsonify(run_search(index, req, "region")), 200


@app.route("/api/search/record", methods=["POST"])
@search_errors
def search_record_endpoint():
    """Search the embedded index, collapsing matches to unique scored records.

    Each record hit carries the record list details from the SQLite index.
    """
    req = parse_search_request(request.get_json(silent=True))
    index = _open_search_index()
    response = run_search(index, req, "record")
    return jsonify(add_record_details(response, _current_search_database())), 200


@app.route("/api/search/protocluster", methods=["POST"])
@search_errors
def search_protocluster_endpoint():
    """Search the embedded index, returning one hit per protocluster.

    A protocluster matches only when every condition holds for that one
    protocluster, unlike a region, whose values combine all its protoclusters.
    """
    req = parse_search_request(request.get_json(silent=True))
    index = _open_search_index()
    return jsonify(run_search(index, req, "protocluster")), 200


@app.route("/api/search/values")
@search_errors
def search_values_endpoint():
    """Suggest values of one field, with counts at a level, for a value picker."""
    req = parse_values_request(request.args)
    index = _open_search_index()
    values = field_values(index, req.field, req.contains, req.size, kind=req.kind)
    return jsonify(ValuesResponse(field=req.field, values=tuple(values))), 200


@app.route("/api/search/schema")
@search_errors
def search_schema_endpoint():
    """Serve the level-independent search schema for the shared help popup.

    Fields come from the registry and examples from the SQLite
    ``search_examples`` table, so the payload is the same at every level. The
    index is opened purely for availability signaling: opening it raises the
    same ``missing_index``, ``incompatible_schema``, and ``corrupt_index``
    errors a search request would, which is how the popup learns whether
    advanced search is usable for the selected database. No values are read
    from the index.
    """
    db_path = _current_search_database()
    output_dir = db_path.parent
    guard_build_state(output_dir, build_is_live=_build_is_live)
    open_index(output_dir / "tantivy.index")
    return jsonify(build_schema_response(db_path)), 200


# Preprocessing endpoint - only available in local mode
if not PUBLIC_MODE:

    @app.route("/api/preprocess-folder", methods=["POST"])
    def start_preprocessing():
        """Start preprocessing a folder in a background thread."""
        global PREPROCESSING_STATUS

        if PREPROCESSING_STATUS["is_running"]:
            return jsonify({"error": "Preprocessing is already running"}), 409

        data = request.get_json()
        folder_path = data.get("path")
        selected_files = data.get("files")  # Optional list of file paths
        index_path = data.get("index_path")  # Required index file path

        if not folder_path:
            return jsonify({"error": "No folder path provided"}), 400

        if not index_path:
            return jsonify({"error": "No index path provided"}), 400

        try:
            resolved_path = Path(folder_path).resolve()

            if not resolved_path.exists() or not resolved_path.is_dir():
                return jsonify({"error": "Invalid folder path"}), 400

            # Validate and prepare index path
            resolved_index_path = Path(index_path).resolve()
            # Ensure parent directory exists
            if not resolved_index_path.parent.exists():
                try:
                    resolved_index_path.parent.mkdir(parents=True, exist_ok=True)
                except Exception as e:
                    return (
                        jsonify(
                            {"error": f"Failed to create index directory: {str(e)}"}
                        ),
                        400,
                    )

            # Determine which files to process
            json_files_to_process = None

            if selected_files and len(selected_files) > 0:
                # Use the selected files (support .json, .json.gz, .json.bz2)
                json_files_to_process = []
                for f in selected_files:
                    path = Path(f)
                    if path.exists() and path.name.endswith(
                        (".json", ".json.gz", ".json.bz2")
                    ):
                        json_files_to_process.append(path)
                if not json_files_to_process:
                    return (
                        jsonify(
                            {"error": "None of the selected files are valid JSON files"}
                        ),
                        400,
                    )
                total_count = len(json_files_to_process)
            else:
                # Fallback to all JSON files in the folder (recursive scan)
                all_json_files = []
                for pattern in ["*.json", "*.json.gz", "*.json.bz2"]:
                    all_json_files.extend(resolved_path.rglob(pattern))
                if not all_json_files:
                    return jsonify({"error": "No JSON files found in the folder"}), 400
                json_files_to_process = all_json_files
                total_count = len(all_json_files)

            # Reset status
            PREPROCESSING_STATUS.update(
                {
                    "is_running": True,
                    "current_file": None,
                    "files_processed": 0,
                    "total_files": total_count,
                    "status": "running",
                    "error_message": None,
                    "folder_path": str(resolved_path),
                }
            )

            # Start preprocessing in background thread
            thread = threading.Thread(
                target=run_preprocessing,
                args=(
                    str(resolved_path),
                    str(resolved_index_path),
                    json_files_to_process,
                ),
            )
            thread.daemon = True
            thread.start()

            return jsonify(
                {
                    "message": "Preprocessing started",
                    "total_files": total_count,
                    "folder_path": str(resolved_path),
                }
            )

        except Exception as e:
            PREPROCESSING_STATUS["is_running"] = False
            return jsonify({"error": f"Failed to start preprocessing: {str(e)}"}), 500


@app.route("/api/preprocessing-status")
def get_preprocessing_status():
    """Get the current preprocessing status."""
    return jsonify(PREPROCESSING_STATUS)


def run_preprocessing(folder_path, index_path, json_files=None):
    """Run the preprocessing function in a background thread.

    Args:
        folder_path: Path to the folder to preprocess
        index_path: Full path to the index database file
        json_files: Optional list of specific JSON file paths to process
    """
    global PREPROCESSING_STATUS

    def progress_callback(current_file, files_processed, total_files):
        """Update preprocessing status with progress information."""
        PREPROCESSING_STATUS.update(
            {
                "current_file": current_file,
                "files_processed": files_processed,
                "total_files": total_files,
            }
        )

    try:
        # Run the preprocessing function
        results = preprocess_antismash_files(
            folder_path, index_path, progress_callback, json_files
        )

        # Update status on completion
        PREPROCESSING_STATUS.update(
            {
                "is_running": False,
                "status": "completed",
                "current_file": None,
                "files_processed": results["files_processed"],
                "total_files": results["files_processed"],  # Final count
            }
        )

    except Exception as e:
        PREPROCESSING_STATUS.update(
            {"is_running": False, "status": "error", "error_message": str(e)}
        )


@app.errorhandler(404)
def not_found(error):
    """Handle 404 errors."""
    return jsonify({"error": "Not found"}), 404


@app.errorhandler(500)
def internal_error(error):
    """Handle 500 errors."""
    return jsonify({"error": "Internal server error"}), 500


def main():
    """Main entry point for the application."""

    print(f"Starting BGC Viewer version {__version__} (API version {API_VERSION})")
    print(f"Running in {'PUBLIC' if PUBLIC_MODE else 'LOCAL'} mode")

    # Validate PUBLIC_MODE configuration
    if PUBLIC_MODE:
        # Verify the index directory exists
        if not Path(PUBLIC_INDEX_DIR).exists():
            raise RuntimeError(
                f"PUBLIC_MODE is enabled but index directory does not exist: {PUBLIC_INDEX_DIR}. "
                f"Ensure the index directory is mounted at this location in your Docker container."
            )

        if not Path(PUBLIC_INDEX_DIR).is_dir():
            raise RuntimeError(
                f"PUBLIC_MODE is enabled but index path is not a directory: {PUBLIC_INDEX_DIR}"
            )

        # Verify the database file exists
        db_path = get_public_database_path()
        if not Path(db_path).exists():
            raise RuntimeError(
                f"PUBLIC_MODE is enabled but database file does not exist: {db_path}. "
                f"Ensure the database file is present in the mounted index directory."
            )

        if not Path(db_path).is_file():
            raise RuntimeError(
                f"PUBLIC_MODE is enabled but database path is not a file: {db_path}"
            )

        # Verify the data root exists
        if not Path(PUBLIC_DATA_ROOT).exists():
            raise RuntimeError(
                f"PUBLIC_MODE is enabled but data root does not exist: {PUBLIC_DATA_ROOT}. "
                f"Ensure the data directory is mounted at this location in your Docker container."
            )

        if not Path(PUBLIC_DATA_ROOT).is_dir():
            raise RuntimeError(
                f"PUBLIC_MODE is enabled but data root is not a directory: {PUBLIC_DATA_ROOT}"
            )

    # Display session configuration
    session_type = app.config.get("SESSION_TYPE", "unknown")
    print(f"Session storage: {session_type}")

    if session_type == "redis":
        redis_url = os.getenv("REDIS_URL", "redis://localhost:6379")
        print(f"Redis URL: {redis_url}")
    elif REDIS_FALLBACK:
        print(
            "WARNING: Redis not available in PUBLIC_MODE, using filesystem sessions as fallback"
        )
        print("         Install redis package (pip install redis) for production use")

    if PUBLIC_MODE:
        print(f"Database path: {get_public_database_path()}")
        print(f"Data root: {PUBLIC_DATA_ROOT}")
        print("Multi-user session support: ENABLED")
    else:
        print("Session-based database management: ENABLED")

    print(f"clinker comparisons: {clinker_state()}")
    print(f"Connecting to other APIs: {'ALLOWED' if CUSTOM_API_ALLOWED else 'DISABLED'}")

    host =os.environ.get("BGCV_HOST", "localhost")
    port = int(os.environ.get("BGCV_PORT", 5005))
    debug_mode = os.getenv("BGCV_DEBUG_MODE", "False").lower() == "true"

    if debug_mode:
        print(f"Running in debug mode on http://{host}:{port}")
        app.run(host=host, port=port, debug=True)
    else:
        print(f"Running server on http://{host}:{port}")
        serve(app, host=host, port=port, threads=4)


if __name__ == "__main__":
    main()
