// Generated from the pinned RTK TOML profiles by scripts/compile-filter-profiles.mjs.
export const profiles = {
  "gcc": {
    "strip": [
      "^\\s*$",
      "^\\s+\\|\\s*$",
      "^In file included from",
      "^\\s+from\\s",
      "^\\d+ warnings? generated",
      "^\\d+ errors? generated"
    ],
    "keep": [],
    "head": 50,
    "tail": 0,
    "width": 0,
    "empty": "gcc: ok",
    "ansi": true
  },
  "make": {
    "strip": [
      "^make\\[\\d+\\]:",
      "^\\s*$",
      "^Nothing to be done"
    ],
    "keep": [],
    "head": 0,
    "tail": 50,
    "width": 0,
    "empty": "make: ok",
    "ansi": false
  },
  "markdownlint": {
    "strip": [
      "^\\s*$"
    ],
    "keep": [],
    "head": 50,
    "tail": 0,
    "width": 120,
    "empty": "",
    "ansi": true
  },
  "nx": {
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
    "head": 60,
    "tail": 0,
    "width": 150,
    "empty": "",
    "ansi": true
  },
  "oxlint": {
    "strip": [
      "^\\s*$",
      "^Finished in \\d+",
      "^Found \\d+ warning"
    ],
    "keep": [],
    "head": 50,
    "tail": 0,
    "width": 0,
    "empty": "oxlint: ok",
    "ansi": true
  },
  "spring-boot": {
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
    "head": 30,
    "tail": 0,
    "width": 0,
    "empty": "",
    "ansi": true
  }
} as const;
