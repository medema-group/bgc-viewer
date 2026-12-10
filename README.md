# BGC Viewer

| Badges | |
|:----:|----|
| **Build status** | [![CI](https://github.com/medema-group/bgc-viewer/actions/workflows/ci.yml/badge.svg)](https://github.com/medema-group/bgc-viewer/actions/workflows/ci.yml) [![Python](https://img.shields.io/badge/python-3.11+-blue.svg)](https://www.python.org/downloads/) [![Code style: black](https://img.shields.io/badge/code%20style-black-000000.svg)](https://github.com/psf/black) |
| **Packages and releases** | [![Latest release](https://img.shields.io/github/release/medema-group/bgc-viewer.svg)](https://github.com/medema-group/bgc-viewer/releases/latest) [![PyPI](https://img.shields.io/pypi/v/bgc-viewer.svg)](https://pypi.python.org/pypi/bgc-viewer/) [![Static Badge](https://img.shields.io/badge/RSD-BGCViewer-lib)](https://research-software-directory.org/software/bgc-viewer) |
| **DOI** | [![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.17455691.svg)](https://doi.org/10.5281/zenodo.17455691)|
| **License** | [![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://opensource.org/licenses/Apache-2.0) |
| **Fairness** | [![fair-software.eu](https://img.shields.io/badge/fair--software.eu-%E2%97%8F%20%20%E2%97%8F%20%20%E2%97%8F%20%20%E2%97%8F%20%20%E2%97%8B-yellow)](https://fair-software.eu) |

A viewer for biosynthetic gene cluster data.

You are reading the README for developers. The [full documentation](https://medema-group.github.io/bgc-viewer) describes various aspects of the package in detail. In addition, there are a few other READMEs:
- The README for end-users of the Python package: [backend/README.md](backend/README.md)
- The README for users of the bgc-viewer-components (the NPM package): [frontend/README.md](frontend/README.md)
- The README on building the documentation: [docs/README.md](docs/README.md).


## Project Structure

The project roughly consists of the backend and frontend.

- **backend**: Python Flask server that serves the API and statically built frontend.
- **frontend**: The frontend folder contains the code for both the web components (npm package) and the viewer as a stand-alone web application (separate build target).

![alt text](package-structure.png)


The backend has two functions:
- An API that preprocesses, searches and serves data from a root directory containing huge amounts of data. The backend serves from the local file system in local mode, or from a fixed data directory in public mode [see configuration](#configuration).
- It serves the statically built frontend (html + javascript); the Python package contains everything to run the viewer as a stand-alone application.

The frontend has two functions, which are reflected in two separate build targets.
- The BGC Viewer is a stand-alone web application that can either use the backend API or other data sources. It is packaged with the backend for convenience for end-users, but could perfectly be run in a separate process.
- The frontend components can be used separately in other applications. They are published as an npm package.


## Installation & usage

For end-users, see this README: [backend/README.md](backend/README.md). For development, a number of different scenarios is possible.

### Prerequisites

- Python 3.11+
- [uv](https://github.com/astral-sh/uv) package manager
- nodejs / npm

### Build, install & run all modules

To build both the frontend and the backend, execute the build script from the repository root.

```bash
./build.sh
```

You can then install and run the built Python package as follows (replace {VERSION} with built version):

```bash
pip install backend/dist/bgc_viewer-{VERSION}-py3-none-any.whl
bgc-viewer
```

### Frontend development

Although the frontend is served by the backend (Python package) as "static" html/js, it can also be run separately and connect to a running backend API.

```bash
cd frontend/

# Install
npm install

# Run dev server; it uses the API of a backend on port 5005, or on BGCV_PORT when that is set
# in the environment or the .env file
npm run dev

# Build
npm run build

# Test
npm run test
```

### Backend (Python package) development

TODO: some copying of assets from the frontend is required. See [./build.sh](./build.sh) script for now.

```bash
cd backend/

# Setup environment and install
uv venv
source .venv/bin/activate  # On Windows: .venv\Scripts\activate
uv pip install -e ".[dev,clinker]"  # clinker is optional, see below

# Set up configuration if required (see below)

# Run dev server
uv run python -m bgc_viewer.app

# Build
uv build
```

## Configuration

Environment variables can be set to change the configuration of the viewer.
A convenient way to change them is to put a file called `.env` in the directory from
which you are running the application.

```bash
# Server configuration
BGCV_HOST=localhost              # Server host (default: localhost)
BGCV_PORT=5005                   # Server port (default: 5005)
BGCV_DEBUG_MODE=False            # Enable dev/debug mode (default: False)
BGCV_ALLOWED_ORIGINS=https://yourdomain.com # Websites whose frontend may use this API (default: localhost, or all in public mode)
BGCV_CUSTOM_API=true             # Set to 'false' to keep users from connecting the frontend to another API (default: true)
HTTPS_ENABLED=false              # Set to 'true' in production with HTTPS

# clinker comparisons of selected regions (needs the clinker extra: pip install "bgc-viewer[clinker]")
BGCV_CLINKER=true                # Set to 'false' to switch them off (default: on when clinker is installed)
BGCV_CLINKER_WORKERS=4           # Processes that align genes at once (default: one per CPU)

# Frontend build configuration
PUBLIC_PATH=/                    # Base path for frontend deployment (default: /). Use '/bgc-viewer/' for subpath deployment.

# Public mode
# In public mode, there won't be an option to access the file system; the database path will be fixed.
# For local development: leave BGCV_PUBLIC_MODE unset or set to 'False'.
# For Docker deployment: BGCV_PUBLIC_MODE is automatically set to 'True' by the Dockerfile (no manual configuration needed).
BGCV_PUBLIC_MODE=False

# In public mode, the DATABASE_PATH and DATA_ROOT below are the locations on the host that will be mounted to fixed
# paths inside the container, i.e. the values are used by docker-compose only.
BGCV_INDEX_DIR=/path/to/index_dir           # Path on the host to the index file directory (used for mounting).
BGCV_DATA_ROOT=/path/to/data_dir            # Path on the host to the data root directory (used for mounting).
BGCV_INDEX_FILENAME=attributes.db           # Name of the index file that is used in public mode.

# Session management
BGCV_SECRET_KEY=your-secret-key             # Required for production - secret key for session signing
REDIS_URL=redis://localhost:6379            # In public mode, this url will be used for session storage
SESSION_DIR=/tmp/sessions                   # Session directory for filesystem storage (fallback)
```

For more detailed configuration options, see [backend/.env.example](backend/.env.example).

A frontend that is hosted by itself is configured with the `config.json` in its build instead, see
[Connecting to an API](docs/guide/guide/api-connection.md).

### clinker comparisons (optional)

Selected regions or protoclusters can be compared with [clinker](https://github.com/gamcil/clinker),
which aligns their genes on the server and links the similar ones. It is an optional extra,
as it brings numpy, scipy and Biopython:

```bash
pip install "bgc-viewer[clinker]"
```

When it is installed, the multi-region view has a **Compare in clinker** button. Set
`BGCV_CLINKER=false` to switch it off anyway, e.g. on a public instance, where the
alignments would take the server's CPU time for anyone's requests.

### Running the Server

```bash
uv run python -m bgc_viewer.app
```

The server will start on `http://localhost:5005` by default.

### Code Formatting

```bash
# Format code
uv run black bgc_viewer/

# Lint code
uv run flake8 bgc_viewer/

# Type checking
uv run mypy bgc_viewer/
```

### Testing

```bash
# Run tests
uv run pytest

# Run tests with coverage
uv run pytest --cov=bgc_viewer
```


## License

Apache 2.0
