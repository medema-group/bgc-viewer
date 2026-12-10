# Developer Setup

This guide covers setting up BGC Viewer for development.

## Prerequisites

- **Python** 3.11 or higher
- **Node.js** 18 or higher
- **Rust** (required, for building the `bgc_scanner` extension used by preprocessing)
- **Git**

## Clone the Repository

```bash
git clone https://github.com/medemagroup/bgc-viewer.git
cd bgc-viewer
```

## Backend Development Setup

### Install Backend Dependencies

Using `uv` (recommended):

```bash
cd backend
uv pip install -e ".[dev,clinker]"
```

Or using `pip`:

```bash
cd backend
pip install -e ".[dev,clinker]"
```

The `clinker` extra is optional: it adds the clinker comparison of selected regions, and
its tests are skipped without it. `BGCV_CLINKER=false` switches the comparison off when it
is installed.

### Run Backend Server

```bash
cd backend
uv run python -m bgc_viewer.app
```

The API will be available at http://localhost:5005

## Frontend Development Setup

### Install Frontend Dependencies

```bash
cd frontend
npm install
```

### Run Development Server

```bash
cd frontend
npm run dev
```

The frontend will be available at http://localhost:5173

## Running Both Together

In separate terminal windows:

**Terminal 1 - Backend:**
```bash
cd backend
uv run python -m bgc_viewer.app
```

**Terminal 2 - Frontend:**
```bash
cd frontend
npm run dev
```

The application will be available at http://localhost:5173. The development server passes
requests to `/api` on to the backend.

## Build for Production

### Backend

The backend is installed as a package and automatically builds when you run `pip install -e .`

### Frontend

```bash
cd frontend
npm run build
```

This creates optimized production files in `frontend/build/`

## Running with Docker

For a quick development environment with both services:

```bash
docker-compose up
```

This will start both the backend API and frontend development server.

## Testing

### Backend Tests

```bash
cd backend
pytest
```

### Frontend Tests

```bash
cd frontend
npm test
```

## Troubleshooting

### Rust Extensions

Preprocessing requires the Rust `bgc_scanner` extension. After changing code in `backend/rust_extensions`, rebuild it into the development environment:

```bash
cd backend
uv run maturin develop --release
```

### Port Conflicts

If the default ports are in use, you can change them:

**Backend (port 8000):**
```bash
BGCV_PORT=8000 python -m bgc_viewer.app
```

The frontend's development server has to know that port too: run it with the same `BGCV_PORT`,
or set `BGCV_PORT` in a `.env` file in `backend/` or the root of the repository, which both read.

**Frontend (port 3000):**
```bash
cd frontend
npm run dev -- --port 3000
```

## Next Steps

- [Contributing Guide](https://github.com/medema-group/bgc-viewer/blob/main/CONTRIBUTING.md) - How to contribute to the project
- [REST API Reference](../api/overview.md) - API documentation
