# Contributing to BGC-Viewer

Thank you for your interest in contributing to BGC-Viewer! This document provides guidelines for contributing to the project.

## Getting Started

### Prerequisites

- Python 3.11 or higher
- [uv](https://github.com/astral-sh/uv) package manager
- Git

### Setting up the Development Environment

1. Fork the repository on GitHub
2. Clone your fork locally:

   ```bash
   git clone https://github.com/YOUR-USERNAME/bgc-viewer.git
   cd bgc-viewer
   ```

3. Create a virtual environment and install dependencies:

   ```bash
   uv venv
   source .venv/bin/activate  # On Windows: .venv\Scripts\activate
   uv pip install -e ".[dev]"
   ```

4. Install pre-commit hooks (optional but recommended):

   ```bash
   pre-commit install
   ```

## Development Guidelines

### Code Style

We use several tools to maintain code quality:

- **Black**: Code formatter
- **Flake8**: Linting
- **MyPy**: Type checking

Run these tools before committing:

```bash
uv run black .
uv run flake8 .
uv run mypy bgc_viewer/
```

### Testing

- Write tests for new functionality
- Ensure all tests pass before submitting a PR:

  ```bash
  uv run pytest bgc_viewer/tests/
  ```

- Aim for good test coverage

### Search Index

Protocluster search runs on an embedded Tantivy index built from antiSMASH JSON
during preprocessing, alongside the authoritative SQLite database. 
See [search index guide](docs/guide/development/search-index.md) for more information.

### Commit Messages

Use clear, descriptive commit messages. Follow the format:

```text
type: brief description

Optional longer explanation of the change.
```

Types:

- `feat`: New feature
- `fix`: Bug fix
- `docs`: Documentation changes
- `style`: Code style changes (formatting, etc.)
- `refactor`: Code refactoring
- `test`: Adding or updating tests
- `chore`: Maintenance tasks

### Versions and Releases

The backend and the frontend are versioned and released separately:

| | Version in | Released by tag | Publishes |
|---|---|---|---|
| Backend | `backend/pyproject.toml` | `backend-v1.2.3` | PyPI package, with the frontend of the same commit in it |
| Frontend | `frontend/package.json` | `frontend-v1.2.3` | NPM package, and the stand-alone viewer as a zip file |

To release, raise the version in the file (with `uv lock` or `npm version --no-git-tag-version`,
so the lock file follows), merge, and push the tag. The release fails when the tag does not
match the version in the file. As the PyPI package contains the frontend, raise the frontend's
version too when it changed since its last release.

Any frontend can connect to the API of any backend, so the REST API has a version of its own,
`API_VERSION` in `backend/bgc_viewer/__init__.py`:

- Something was added: raise the minor version. If the frontend needs it, raise
  `REQUIRED_API_VERSION` in `frontend/src/services/api.ts` to the same version.
- Existing frontends would break: raise the major version, with minor back to 0, in both.

## Submitting Changes

1. Create a new branch for your feature/fix:

   ```bash
   git checkout -b feature/your-feature-name
   ```

2. Make your changes and commit them
3. Push to your fork:

   ```bash
   git push origin feature/your-feature-name
   ```

4. Create a Pull Request on GitHub

### Pull Request Guidelines

- Provide a clear description of the changes
- Reference any related issues
- Ensure CI tests pass
- Request review from maintainers

## Code of Conduct

Please be respectful and constructive in all interactions. We aim to create a welcoming environment for all contributors.

## Questions?

If you have questions about contributing, please open an issue or reach out to the maintainers.

Thank you for contributing!
