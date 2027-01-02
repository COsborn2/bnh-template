# Security

Please report a vulnerability privately, not in a public issue: [report it here](https://github.com/COsborn2/bnh-template/security/advisories/new).

That covers this template and the proxy image it publishes (`ghcr.io/cosborn2/bnh-template/proxy`). Fixes land on `main`; an app created from the template has to copy a fix over itself, and gets a proxy fix by redeploying its `proxy` service (after moving the tag, if it pinned one).
