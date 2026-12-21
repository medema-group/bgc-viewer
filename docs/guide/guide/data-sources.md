# Data sources and input formats

BGC Viewer supports two main approaches for exploring biosynthetic gene cluster (BGC) data. Choose the approach that best fits your needs.

## Quick reference

| Approach | When to use | Supported formats |
|----------|------------|-------------------|
| **Direct file loading** | Quick exploration of a few files, no setup needed | antiSMASH JSON, GenBank |
| **Backend API with database** | Large datasets, persistent access, advanced search | antiSMASH JSON (preprocessed) |

## Direct file loading (client-side)

The fastest way to get started. Upload files directly in your browser—no server or preprocessing required.

**How it works:** Click **Load data...** in the **External data** window, then select one or more files using the file picker or drag them into the upload area. Files are read and processed in your browser, and data stays on your computer. Their records appear in the **External data** window next to the search windows, beside any index you have open. Perfect for quick visualization without any setup.

**Supported formats:**
- antiSMASH JSON files (`.json`)
- GenBank format files (`.gb`, `.gbk`, `.genbank`)

**Best for:**
- Exploring a few genomes quickly
- Testing the viewer
- Analyzing single-genome results

### Entries from antiSMASH DB and MIBiG

The **Load data** dialog can also fetch entries by ID: a genome accession number from
antiSMASH DB, or a versioned entry ID from MIBiG (such as `BGC0002204.3`). Each entry you
add is listed in its tab, where it can be removed again, and its records appear in the
**External data** window beside the uploaded files.

Uploaded files and fetched entries are kept in browser storage, so they load again when
you come back to the page, together with what was selected among them.

An entry can also be added through the page URL, for example
`?mibig=BGC0002204.3` or `?antismash_db=GCF_000725555.1`. It is added to the entries
that are there already, and selected and shown in the viewer. The parameter is taken out
of the URL once read; the URL does not change as you add or remove data.

## BGC Viewer API (Backend with Database)

For larger datasets or when you want persistent access to your data with powerful search capabilities.

**How it works:** Index a directory of antiSMASH JSON files once, then explore them through the web interface. The backend creates a searchable database, enabling efficient filtering and search across your entire dataset (see [Searching](./search.md)).

**Supported formats:**
- antiSMASH JSON files (`.json`)
- Gzip-compressed JSON (`.json.gz`)
- Bzip2-compressed JSON (`.json.bz2`)

**Best for:**
- Exploring large collections of antiSMASH results
- Running on a server for remote access
- Persistent data exploration across sessions


## Setting up the backend

If you're working with a large dataset or want to host the viewer on a server, you'll need to index your data first.

### Command line

Run from the `backend/` directory:

```bash
# Index antiSMASH output
uv run python preprocess_cli.py /path/to/antismash/output \
    --output /path/to/index-output/attributes.db
```

Recursively indexes JSON files, including compressed files, into SQLite and a sibling
`tantivy.index/` directory.

### Using the user interface

When running BGC Viewer locally:

1. Start the application: `python -m bgc_viewer.app`
2. Click **Settings** in the header, and choose the **Index** tab
3. Click "Select folder to index" and select the directory containing your antiSMASH output
4. Start preprocessing and monitor its progress in the dialog
5. Once complete, the new index opens and its records are listed under **Results**

The same dialog selects an existing index file. The last index used opens again
when the viewer starts.

The UI method provides real-time progress feedback and error messages if anything goes wrong during indexing.
