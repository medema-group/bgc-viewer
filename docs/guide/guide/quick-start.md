# Quick Start

Get up and running with BGC Viewer in minutes!

## For End Users

### Step 1: Install BGC Viewer

Install the BGC Viewer package from PyPI:

```bash
pip install bgc-viewer
```

To also compare selected regions with [clinker](https://github.com/gamcil/clinker), install the
optional clinker extra instead: `pip install "bgc-viewer[clinker]"`.

### Step 2: Run the Application

Start the BGC Viewer server:

```bash
bgc-viewer
```

The application will be available at http://localhost:5005

### Step 3: Load Your Data

1. Open http://localhost:5005 in your browser
2. Click **Settings** in the header, and in its **Index** tab "Select folder to index" to preprocess your antiSMASH JSON files
3. Select your data folder and wait for preprocessing to complete
4. The records of the new index are listed under **Results**; search them with the query builder above
5. Click a result to view it below, and explore the interactive visualization!

To look at a few files without indexing them, or at an entry from antiSMASH DB or MIBiG,
click **Load data...** in the **External data** window next to the search windows, which then lists their records.

## Basic Navigation

- **Zoom**: Hold Ctrl (Cmd on macOS) and scroll, or pinch on a trackpad; scrolling alone scrolls the page
- **Pan**: Click and drag
- **Line up compared regions**: When several regions or protoclusters are compared, hold Ctrl (Cmd on macOS) and drag a track to shift it, or right-click it and choose **Reverse direction**. These are kept with the selection
- **Select**: Click on genes or domains
- **Viewer menu**: Right-click the menu button on the top right for options

## Need Help?

- [Developer Setup](./dev-setup.md) - If you want to contribute or modify the code
- [Connecting to an API](./api-connection.md) - Use the viewer with the data of another server, or without one
- [Configuration Options](./configuration.md) - Customize the application
- [REST API Reference](../api/overview.md) - Use BGC Viewer as an API
