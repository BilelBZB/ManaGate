// Generated from the pinned RTK TOML profiles by scripts/compile-filter-profiles.mjs.
export const profiles = {
  "ansible-playbook": {
    "replace": [],
    "command": "^ansible-playbook\\b",
    "strip": [
      "^\\s*$",
      "^ok: \\[",
      "^skipping: \\["
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 60,
    "width": 0,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "basedpyright": {
    "replace": [],
    "command": "^basedpyright\\b",
    "strip": [
      "^\\s*$",
      "^Searching for source files",
      "^Found \\d+ source file",
      "^Pyright \\d+\\.\\d+",
      "^basedpyright \\d+\\.\\d+"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 50,
    "width": 0,
    "empty": "basedpyright: ok",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "biome": {
    "replace": [],
    "command": "^biome\\b",
    "strip": [
      "^\\s*$",
      "^Checked \\d+ file",
      "^Fixed \\d+ file",
      "^The following command",
      "^Run it with"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 50,
    "width": 0,
    "empty": "biome: ok",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "brew-install": {
    "replace": [],
    "command": "^brew\\s+(install|upgrade)\\b",
    "strip": [
      "^\\s*$",
      "^==> Downloading",
      "^==> Pouring",
      "^Already downloaded:",
      "^###",
      "^==> Fetching"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 20,
    "width": 0,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": [
      {
        "pattern": "already installed",
        "message": "ok (already installed)"
      }
    ]
  },
  "bundle-install": {
    "replace": [],
    "command": "^bundle\\s+(install|update)\\b",
    "strip": [
      "^Using ",
      "^\\s*$",
      "^Fetching gem metadata",
      "^Resolving dependencies"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 30,
    "width": 0,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": [
      {
        "pattern": "Bundle complete!",
        "message": "ok bundle: complete"
      },
      {
        "pattern": "Bundle updated!",
        "message": "ok bundle: updated"
      }
    ]
  },
  "composer-install": {
    "replace": [],
    "command": "^composer\\s+(install|update|require)\\b",
    "strip": [
      "^\\s*$",
      "^  - Downloading ",
      "^  - Installing ",
      "^Loading composer",
      "^Updating dependencies"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 30,
    "width": 0,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": [
      {
        "pattern": "Nothing to install, update or remove",
        "message": "ok (up to date)"
      }
    ]
  },
  "df": {
    "replace": [],
    "command": "^df(\\s|$)",
    "strip": [],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 20,
    "width": 80,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "dotnet-build": {
    "replace": [],
    "command": "^dotnet\\s+build\\b",
    "strip": [
      "^\\s*$",
      "^Microsoft \\(R\\)",
      "^Copyright \\(C\\)",
      "^  Determining projects"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 40,
    "width": 0,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": [
      {
        "pattern": "0 Warning\\(s\\)\\n\\s+0 Error\\(s\\)",
        "message": "ok (build succeeded)"
      }
    ]
  },
  "du": {
    "replace": [],
    "command": "^du\\b",
    "strip": [
      "^\\s*$"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 40,
    "width": 120,
    "empty": "",
    "ansi": false,
    "stderr": false,
    "matches": []
  },
  "fail2ban-client": {
    "replace": [],
    "command": "^fail2ban-client\\b",
    "strip": [
      "^\\s*$"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 30,
    "width": 0,
    "empty": "",
    "ansi": false,
    "stderr": false,
    "matches": []
  },
  "gcc": {
    "replace": [],
    "command": "^g(cc|\\+\\+)\\b",
    "strip": [
      "^\\s*$",
      "^\\s+\\|\\s*$",
      "^In file included from",
      "^\\s+from\\s",
      "^\\d+ warnings? generated",
      "^\\d+ errors? generated"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 50,
    "width": 0,
    "empty": "gcc: ok",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "gcloud": {
    "replace": [],
    "command": "^gcloud\\b",
    "strip": [
      "^\\s*$"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 30,
    "width": 120,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "hadolint": {
    "replace": [],
    "command": "^hadolint\\b",
    "strip": [
      "^\\s*$"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 40,
    "width": 120,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "helm": {
    "replace": [],
    "command": "^helm\\b",
    "strip": [
      "^\\s*$",
      "^W\\d{4}"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 0,
    "width": 120,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "iptables": {
    "replace": [],
    "command": "^iptables\\b",
    "strip": [
      "^\\s*$",
      "^Chain DOCKER",
      "^Chain BR-"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 50,
    "width": 120,
    "empty": "",
    "ansi": false,
    "stderr": false,
    "matches": []
  },
  "jira": {
    "replace": [],
    "command": "^jira\\b",
    "strip": [
      "^\\s*$",
      "^\\s*--"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 40,
    "width": 120,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "jj": {
    "replace": [],
    "command": "^jj\\s+log(\\s.*)?$",
    "strip": [
      "^\\s*$",
      "^Hint:",
      "^Working copy now at:"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 30,
    "width": 120,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "jq": {
    "replace": [],
    "command": "^jq\\b",
    "strip": [
      "^\\s*$"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 40,
    "width": 120,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "just": {
    "replace": [],
    "command": "^just\\b",
    "strip": [
      "^\\s*$",
      "^\\s*Available recipes:",
      "^\\s*just --list"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 50,
    "width": 150,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "liquibase": {
    "replace": [],
    "command": "^liquibase(?:\\s|$)",
    "strip": [
      "^\\s*$",
      "^Starting Liquibase at",
      "^Liquibase (?:Community|Open Source)",
      "^Liquibase Home:",
      "^Java Home",
      "^Libraries:",
      "^\\s*-\\s+\\S+\\.jar",
      "^INFO \\[liquibase\\.integration\\]",
      "^INFO \\[liquibase\\.core\\] Reading resource",
      "^INFO \\[liquibase\\.core\\] Parsing",
      "^(?:\\[?INFO\\]?\\s*)?#+$",
      "^\\s*##"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 200,
    "width": 0,
    "empty": "liquibase: ok",
    "ansi": true,
    "stderr": true,
    "matches": []
  },
  "make": {
    "replace": [],
    "command": "^make\\b",
    "strip": [
      "^make\\[\\d+\\]:",
      "^\\s*$",
      "^Nothing to be done"
    ],
    "keep": [],
    "head": 0,
    "tail": 50,
    "max": 0,
    "width": 0,
    "empty": "make: ok",
    "ansi": false,
    "stderr": false,
    "matches": []
  },
  "markdownlint": {
    "replace": [],
    "command": "^markdownlint\\b",
    "strip": [
      "^\\s*$"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 50,
    "width": 120,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "mise": {
    "replace": [],
    "command": "^mise\\s+(run|exec|install|upgrade)\\b",
    "strip": [
      "^\\s*$",
      "^mise\\s+(trust|install|upgrade).*✓",
      "^mise\\s+Installing\\s",
      "^mise\\s+Downloading\\s",
      "^mise\\s+Extracting\\s",
      "^mise\\s+\\w+@[\\d.]+ installed"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 50,
    "width": 150,
    "empty": "mise: ok",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "mix-compile": {
    "replace": [],
    "command": "^mix\\s+compile(\\s|$)",
    "strip": [
      "^Compiling \\d+ file",
      "^\\s*$",
      "^Generated\\s"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 40,
    "width": 0,
    "empty": "mix compile: ok",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "mix-format": {
    "replace": [],
    "command": "^mix\\s+format(\\s|$)",
    "strip": [],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 20,
    "width": 0,
    "empty": "mix format: ok",
    "ansi": false,
    "stderr": false,
    "matches": []
  },
  "nx": {
    "replace": [],
    "command": "^(pnpm\\s+)?nx\\b",
    "strip": [
      "^\\s*$",
      "^\\s*>\\s*NX\\s+Running target",
      "^\\s*>\\s*NX\\s+Nx read the output",
      "^\\s*>\\s*NX\\s+View logs",
      "^———————",
      "^—————————",
      "^\\s+Nx \\(powered by"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 60,
    "width": 150,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "ollama": {
    "replace": [],
    "command": "^ollama\\s+run\\b",
    "strip": [
      "^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏\\s]*$",
      "^\\s*$"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 0,
    "width": 0,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "oxlint": {
    "replace": [],
    "command": "^oxlint\\b",
    "strip": [
      "^\\s*$",
      "^Finished in \\d+",
      "^Found \\d+ warning"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 50,
    "width": 0,
    "empty": "oxlint: ok",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "ping": {
    "replace": [],
    "command": "^ping\\b",
    "strip": [
      "^PING ",
      "^Pinging ",
      "^\\d+ bytes from ",
      "^Reply from .+: bytes=",
      "^\\s*$"
    ],
    "keep": [],
    "head": 0,
    "tail": 4,
    "max": 0,
    "width": 0,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "pio-run": {
    "replace": [],
    "command": "^pio\\s+run(\\s|$|[;|&()<>])",
    "strip": [
      "^\\s*$",
      "^Verbose mode",
      "^CONFIGURATION:",
      "^LDF:",
      "^Library Manager:",
      "^Compiling\\s",
      "^Linking\\s",
      "^Building\\s",
      "^Checking size"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 30,
    "width": 0,
    "empty": "pio run: ok",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "poetry-install": {
    "replace": [],
    "command": "^poetry\\s+(install|lock|update)\\b",
    "strip": [
      "^\\s*$",
      "^  [-•] Downloading ",
      "^  [-•] Installing .* \\(",
      "^Creating virtualenv",
      "^Using virtualenv"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 30,
    "width": 0,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": [
      {
        "pattern": "No dependencies to install or update|No changes\\.",
        "message": "ok (up to date)"
      }
    ]
  },
  "pre-commit": {
    "replace": [],
    "command": "^pre-commit\\b",
    "strip": [
      "^\\[INFO\\] Installing environment",
      "^\\[INFO\\] Once installed this environment will be reused",
      "^\\[INFO\\] This may take a few minutes",
      "^\\s*$"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 40,
    "width": 0,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "ps": {
    "replace": [],
    "command": "^ps(\\s|$)",
    "strip": [],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 30,
    "width": 120,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "pulumi-destroy": {
    "replace": [],
    "command": "^pulumi\\s+destroy(\\s|$)",
    "strip": [
      "^\\s*$",
      "^Destroying \\(",
      "^Previewing (update|destroy)",
      "^View in Browser",
      "^View Live:",
      "^Duration:",
      "^Permalink:",
      "^\\s*Type\\s+Name\\s+",
      "^Loading policy packs",
      "^@ (Previewing (update|destroy)|Destroying)",
      "^More information at:",
      "^Use `pulumi ",
      "^The resources in the stack have been deleted",
      "^If you want to remove the stack completely",
      "^\\s+-\\s+.*\\bdeleting\\s+\\(",
      "^\\s{4,}at\\s+\\S+\\s*\\(",
      "^\\s{4,}at\\s+/",
      "^\\s+at\\s+processTicksAndRejections",
      "^\\s+promise:\\s+Promise",
      "^\\s+\\[Circular",
      "^\\s*<ref\\s+\\*\\d"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 0,
    "width": 0,
    "empty": "pulumi destroy: nothing to destroy",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "pulumi-preview": {
    "replace": [],
    "command": "^pulumi\\s+preview(\\s|$)",
    "strip": [
      "^\\s*$",
      "^Previewing update",
      "^View in Browser",
      "^View Live:",
      "^Duration:",
      "^Permalink:",
      "^\\s*Type\\s+Name\\s+",
      "^Loading policy packs",
      "^@ Previewing update",
      "^More information at:",
      "^Use `pulumi ",
      "^\\s{4,}at\\s+\\S+\\s*\\(",
      "^\\s{4,}at\\s+/",
      "^\\s+at\\s+processTicksAndRejections",
      "^\\s+promise:\\s+Promise",
      "^\\s+\\[Circular",
      "^\\s*<ref\\s+\\*\\d",
      "^\\s+pulumi:pulumi:Stack\\s+\\S+\\s+running\\s*$",
      "^\\s+\\S+\\s+\\S+\\s+\\d+\\s+errors?\\s*$",
      "^\\s+\\S+\\s+\\S+(?:\\s+\\S+)?\\s+\\d+\\s+errors?\\s*$"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 0,
    "width": 0,
    "empty": "pulumi preview: no changes",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "pulumi-refresh": {
    "replace": [],
    "command": "^pulumi\\s+refresh(\\s|$)",
    "strip": [
      "^\\s*$",
      "^Refreshing \\(",
      "^Previewing (refresh|update)",
      "^View in Browser",
      "^View Live:",
      "^Duration:",
      "^Permalink:",
      "^\\s*Type\\s+Name\\s+",
      "^Loading policy packs",
      "^@ (Previewing refresh|Refreshing)",
      "^More information at:",
      "^Use `pulumi ",
      "^\\s+.*\\brefreshing\\s+\\(",
      "^\\s+[~+\\-]\\s+[^ ]+\\s+\\S+\\s+refreshing\\s*$",
      "^\\s{4,}at\\s+\\S+\\s*\\(",
      "^\\s{4,}at\\s+/",
      "^\\s+at\\s+processTicksAndRejections",
      "^\\s+promise:\\s+Promise",
      "^\\s+\\[Circular",
      "^\\s*<ref\\s+\\*\\d"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 0,
    "width": 0,
    "empty": "pulumi refresh: no drift",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "pulumi-stack": {
    "replace": [],
    "command": "^pulumi\\s+stack(\\s+(ls|output|history|select|init|rm|rename|tag|unselect|change-secrets-provider)\\b|\\s*$)",
    "strip": [
      "^\\s*$",
      "^Please choose a stack",
      "^More information at:",
      "^Use `pulumi ",
      "^Current stack outputs \\(0\\):",
      "^\\s+No output values currently"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 0,
    "width": 0,
    "empty": "pulumi stack: ok",
    "ansi": true,
    "stderr": false,
    "matches": [
      {
        "pattern": "No stacks found",
        "message": "pulumi stack: empty"
      }
    ]
  },
  "pulumi-up": {
    "replace": [],
    "command": "^pulumi\\s+up(\\s|$)",
    "strip": [
      "^\\s*$",
      "^Updating \\(",
      "^Previewing update",
      "^View in Browser",
      "^View Live:",
      "^Duration:",
      "^Permalink:",
      "^\\s*Type\\s+Name\\s+",
      "^Loading policy packs",
      "^@ (Previewing update|Updating)",
      "^More information at:",
      "^Use `pulumi ",
      "^\\s+\\+\\s+.*\\bcreating\\s+\\(",
      "^\\s+~\\s+.*\\bupdating\\s+\\(",
      "^\\s{4,}at\\s+\\S+\\s*\\(",
      "^\\s{4,}at\\s+/",
      "^\\s+at\\s+processTicksAndRejections",
      "^\\s+promise:\\s+Promise",
      "^\\s+\\[Circular",
      "^\\s*<ref\\s+\\*\\d"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 0,
    "width": 0,
    "empty": "pulumi up: no changes",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "quarto-render": {
    "replace": [],
    "command": "^quarto\\s+render(\\s|$|[;|&()<>])",
    "strip": [
      "^\\s*$",
      "^\\s*processing file:",
      "^\\s*\\d+/\\d+\\s",
      "^\\s*running",
      "^\\s*Rendering",
      "^pandoc ",
      "^  Validating",
      "^  Resolving"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 20,
    "width": 0,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": [
      {
        "pattern": "Output created:",
        "message": "ok (output created)"
      }
    ]
  },
  "rsync": {
    "replace": [],
    "command": "^rsync\\b",
    "strip": [
      "^\\s*$",
      "^sending incremental file list",
      "^sent \\d"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 20,
    "width": 0,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": [
      {
        "pattern": "total size is",
        "message": "ok (synced)",
        "unless": "error|failed|No such file"
      }
    ]
  },
  "shellcheck": {
    "replace": [],
    "command": "^shellcheck\\b",
    "strip": [
      "^\\s*$"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 50,
    "width": 0,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "shopify-theme": {
    "replace": [],
    "command": "^shopify\\s+theme\\s+(push|pull)(\\s|$|[;|&()<>])",
    "strip": [
      "^\\s*$",
      "^\\s*Uploading",
      "^\\s*Downloading"
    ],
    "keep": [],
    "head": 0,
    "tail": 5,
    "max": 15,
    "width": 0,
    "empty": "shopify theme: ok",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "skopeo": {
    "replace": [],
    "command": "^skopeo\\b",
    "strip": [
      "^\\s*$",
      "^Getting image source signatures",
      "^Copying blob",
      "^Copying config",
      "^Writing manifest",
      "^Storing signatures"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 30,
    "width": 120,
    "empty": "skopeo: ok",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "sops": {
    "replace": [],
    "command": "^sops\\b",
    "strip": [
      "^\\s*$"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 40,
    "width": 0,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "spring-boot": {
    "replace": [],
    "command": "^(mvn\\s+spring-boot:run|java\\s+-jar\\s+(?:\\S*[/\\\\])?[^/\\\\\\s]*(?i:spring)[^/\\\\\\s]*\\.jar|gradle\\s+.*bootRun)",
    "strip": [],
    "keep": [
      "Started\\s.*\\sin\\s",
      "Tomcat started on port",
      "ERROR",
      "WARN",
      "Exception",
      "Caused by:",
      "Application run failed",
      "BUILD\\s",
      "Tests run:",
      "FAILURE",
      "listening on port"
    ],
    "head": 0,
    "tail": 0,
    "max": 30,
    "width": 0,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "ssh": {
    "replace": [],
    "command": "^ssh(?:\\s|$)",
    "strip": [
      "^\\s*$",
      "^Warning: Permanently added",
      "^Connection to .+ closed",
      "^Authenticated to",
      "^debug1:",
      "^OpenSSH_",
      "^Pseudo-terminal"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 200,
    "width": 120,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "stat": {
    "replace": [],
    "command": "^stat\\b",
    "strip": [
      "^\\s*$",
      "^\\s*Device:",
      "^\\s*Birth:"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 20,
    "width": 120,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "swift-build": {
    "replace": [],
    "command": "^swift\\s+build\\b",
    "strip": [
      "^\\s*$",
      "^Compiling ",
      "^Linking "
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 40,
    "width": 0,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": [
      {
        "pattern": "Build complete!",
        "message": "ok (build complete)",
        "unless": "warning:|error:"
      }
    ]
  },
  "systemctl-status": {
    "replace": [],
    "command": "^systemctl\\s+status\\b",
    "strip": [
      "^\\s*$"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 20,
    "width": 0,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "task": {
    "replace": [],
    "command": "^task\\b",
    "strip": [
      "^\\s*$",
      "^task: \\[.*\\] ",
      "^task: Task .* is up to date"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 50,
    "width": 150,
    "empty": "task: ok",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "terraform-plan": {
    "replace": [],
    "command": "^terraform\\s+plan(\\s|$|[;|&()<>])",
    "strip": [
      "^Refreshing state",
      "^\\s*#.*unchanged",
      "^\\s*$",
      "^Acquiring state lock",
      "^Releasing state lock"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 80,
    "width": 0,
    "empty": "terraform plan: no changes detected",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "tofu-fmt": {
    "replace": [],
    "command": "^tofu\\s+fmt(\\s|$)",
    "strip": [],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 30,
    "width": 0,
    "empty": "tofu fmt: ok (no changes)",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "tofu-init": {
    "replace": [],
    "command": "^tofu\\s+init(\\s|$)",
    "strip": [
      "^- Downloading",
      "^- Installing",
      "^- Using previously-installed",
      "^\\s*$",
      "^Initializing provider",
      "^Initializing the backend",
      "^Initializing modules"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 20,
    "width": 0,
    "empty": "tofu init: ok",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "tofu-plan": {
    "replace": [],
    "command": "^tofu\\s+plan(\\s|$)",
    "strip": [
      "^Refreshing state",
      "^\\s*#.*unchanged",
      "^\\s*$",
      "^Acquiring state lock",
      "^Releasing state lock"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 80,
    "width": 0,
    "empty": "tofu plan: no changes detected",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "tofu-validate": {
    "replace": [],
    "command": "^tofu\\s+validate(\\s|$)",
    "strip": [],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 0,
    "width": 0,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": [
      {
        "pattern": "Success! The configuration is valid",
        "message": "ok (valid)"
      }
    ]
  },
  "trunk-build": {
    "replace": [],
    "command": "^trunk\\s+build(\\s|$|[;|&()<>])",
    "strip": [
      "^\\s*$",
      "^\\s*Compiling\\s",
      "^\\s*Downloading\\s",
      "^\\s*Fetching\\s",
      "^\\s*Fresh\\s",
      "^\\s*Checking\\s"
    ],
    "keep": [],
    "head": 0,
    "tail": 10,
    "max": 30,
    "width": 0,
    "empty": "trunk build: ok",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "turbo": {
    "replace": [],
    "command": "^turbo\\b",
    "strip": [
      "^\\s*$",
      "^\\s*cache (hit|miss|bypass)",
      "^\\s*\\d+ packages in scope",
      "^\\s*Tasks:\\s+\\d+",
      "^\\s*Duration:\\s+",
      "^\\s*Remote caching (enabled|disabled)"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 50,
    "width": 150,
    "empty": "turbo: ok",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "ty": {
    "replace": [],
    "command": "^ty\\b",
    "strip": [
      "^\\s*$",
      "^Checking \\d+ file",
      "^ty \\d+\\.\\d+"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 50,
    "width": 0,
    "empty": "ty: ok",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "uv-sync": {
    "replace": [],
    "command": "^uv\\s+(sync|pip\\s+install)\\b",
    "strip": [
      "^\\s*$",
      "^\\s+Downloading ",
      "^\\s+Using cached ",
      "^\\s+Preparing "
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 20,
    "width": 0,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": [
      {
        "pattern": "Audited \\d+ package",
        "message": "ok (up to date)"
      }
    ]
  },
  "xcodebuild": {
    "replace": [],
    "command": "^xcodebuild\\b",
    "strip": [
      "^\\s*$",
      "^CompileC\\s",
      "^CompileSwift\\s",
      "^Ld\\s",
      "^CreateBuildDirectory\\s",
      "^MkDir\\s",
      "^ProcessInfoPlistFile\\s",
      "^CopySwiftLibs\\s",
      "^CodeSign\\s",
      "^Signing Identity:",
      "^RegisterWithLaunchServices",
      "^Validate\\s",
      "^ProcessProductPackaging",
      "^Touch\\s",
      "^LinkStoryboards",
      "^CompileStoryboard",
      "^CompileAssetCatalog",
      "^GenerateDSYMFile",
      "^PhaseScriptExecution",
      "^PBXCp\\s",
      "^SetMode\\s",
      "^SetOwnerAndGroup\\s",
      "^Ditto\\s",
      "^CpResource\\s",
      "^CpHeader\\s",
      "^\\s+cd\\s+/",
      "^\\s+export\\s",
      "^\\s+/Applications/Xcode",
      "^\\s+/usr/bin/",
      "^\\s+builtin-",
      "^note: Using new build system"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 60,
    "width": 0,
    "empty": "xcodebuild: ok",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "yadm": {
    "replace": [],
    "command": "^yadm\\b",
    "strip": [
      "^\\s*$",
      "^\\s*\\(use \"git ",
      "^\\s*\\(use \"yadm "
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 40,
    "width": 120,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  },
  "yamllint": {
    "replace": [],
    "command": "^yamllint\\b",
    "strip": [
      "^\\s*$"
    ],
    "keep": [],
    "head": 0,
    "tail": 0,
    "max": 50,
    "width": 120,
    "empty": "",
    "ansi": true,
    "stderr": false,
    "matches": []
  }
} as const;
export const commands:Record<string,readonly (keyof typeof profiles)[]>= {"ansible-playbook":["ansible-playbook"],"basedpyright":["basedpyright"],"biome":["biome"],"brew":["brew-install"],"bundle":["bundle-install"],"composer":["composer-install"],"df":["df"],"dotnet":["dotnet-build"],"du":["du"],"fail2ban-client":["fail2ban-client"],"gcc":["gcc"],"g++":["gcc"],"gcloud":["gcloud"],"hadolint":["hadolint"],"helm":["helm"],"iptables":["iptables"],"jira":["jira"],"jj":["jj"],"jq":["jq"],"just":["just"],"liquibase":["liquibase"],"make":["make"],"markdownlint":["markdownlint"],"mise":["mise"],"mix":["mix-compile","mix-format"],"nx":["nx"],"pnpm":["nx"],"ollama":["ollama"],"oxlint":["oxlint"],"ping":["ping"],"pio":["pio-run"],"poetry":["poetry-install"],"pre-commit":["pre-commit"],"ps":["ps"],"pulumi":["pulumi-destroy","pulumi-preview","pulumi-refresh","pulumi-stack","pulumi-up"],"quarto":["quarto-render"],"rsync":["rsync"],"shellcheck":["shellcheck"],"shopify":["shopify-theme"],"skopeo":["skopeo"],"sops":["sops"],"mvn":["spring-boot"],"java":["spring-boot"],"gradle":["spring-boot"],"ssh":["ssh"],"stat":["stat"],"swift":["swift-build"],"systemctl":["systemctl-status"],"task":["task"],"terraform":["terraform-plan"],"tofu":["tofu-fmt","tofu-init","tofu-plan","tofu-validate"],"trunk":["trunk-build"],"turbo":["turbo"],"ty":["ty"],"uv":["uv-sync"],"xcodebuild":["xcodebuild"],"yadm":["yadm"],"yamllint":["yamllint"]};
