# Connecting to an API

The viewer in your browser (the frontend) gets its index, its searches and its records from a
[REST API](../api/overview.md). By default that is the API of the server that the page comes
from, such as the one started by `bgc-viewer`. You can connect the viewer to the API of another
server instead, or use it without one.

This only changes where the data comes from. The viewer itself stays the one you opened, also
when the other server has a viewer of its own.

## Choosing an API

1. Click **Settings** in the header, and choose the **API** tab
2. Enter the address of the other server, such as `https://bgc-viewer.example.org`, and click **Connect**

The page reloads with the new API, and your browser remembers the choice. Searches and the last
opened index are kept for each API separately. **Return to the default API** in the same tab
goes back.

Only connect to APIs you trust: they receive your searches, and the genes you compare in clinker.

When the connection fails, the tab tells why. Common causes:

- **The API does not allow the page.** See [below](#allowing-other-frontends).
- **The page came over `https`, and the API uses `http`.** Browsers block this, except for an
  API on your own computer (and Safari blocks that too).
- **The versions do not fit.** See [Versions](#versions).

## Switching it off

On a server whose viewer should only use its own API, set:

```bash
BGCV_CUSTOM_API=false
```

The **API** tab is then gone, and an API that a user chose earlier is ignored. This only
configures the viewer that this server offers. To control who can use the API of this server,
see the next section.

## Allowing other frontends

A server decides which websites may use its API with `BGCV_ALLOWED_ORIGINS`, a comma-separated
list, or `*` for all:

```bash
BGCV_ALLOWED_ORIGINS=https://viewer.example.org,https://other.example.org
```

| Mode | Allowed by default |
|------|--------------------|
| Local | Pages served from the same computer (`localhost`, any port) |
| Public | All websites |

In local mode the API can read your file system, so only add websites that you trust with that,
and avoid `*`.

## Hosting the viewer by itself

The frontend is a static site, so any web server can host it, without the Python backend. Build
it, or take `bgc-viewer-frontend-{version}.zip` from a
[frontend release](https://github.com/medema-group/bgc-viewer/releases):

```bash
cd frontend
npm install
npm run build     # creates frontend/build/
```

Set `PUBLIC_PATH` when building to host it under a path, such as `PUBLIC_PATH=/bgc-viewer/`.

Without an API, files loaded under **External data** can be viewed and compared. Searching an
index, loading entries from antiSMASH DB and MIBiG, and clinker comparisons need an API.

The `config.json` beside `index.html` has the settings. It can be changed without building again:

```json
{
  "apiUrl": "https://bgc-viewer.example.org",
  "allowCustomApi": true
}
```

- `apiUrl` - The server with the default API. Empty for the server that hosts the page
- `allowCustomApi` - Whether users may connect to another API

When the Python backend serves the frontend, it provides `config.json` itself: the default is
then its own API, and `BGCV_CUSTOM_API` is used instead of this file.

## Versions

The frontend, the backend and the REST API have versions of their own. The header shows that
of the frontend (the viewer), and all three in the tooltip of the info icon beside it. Whether they fit depends on the API version,
such as `1.0`:

- The first number has to be the one that the frontend needs
- The second number has to be at least the one that the frontend needs

Otherwise the viewer does not connect, and tells whether to update the viewer, or the backend
that provides the API. APIs from before these versions cannot be connected to.
