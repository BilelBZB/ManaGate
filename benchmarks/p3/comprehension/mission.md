A user of the JSON v2.1 dependency catalogue reports that repositories declared directly by dependencies appear, but a repository required only by a resolved BOM disappears. The result changes with the requested Boot version. Trace the code shipped in this workspace. No build, test, edit, external service or network lookup is needed; dependencies are offline.

Answer the following with the exact Java identifiers, without parentheses or prose. Use Class.method only where requested.

- Q1. Which Class.method handles the v2.1 dependency request? Cite the route and method.
- Q2. Which shared controller method delegates to the metadata provider? Cite both the v2.1 delegation and the provider invocation.
- Q3. What concrete provider class does the default Spring bean instantiate? Cite the bean method and construction.
- Q4. Which map operation causes a previously absent repository key to stay absent? Cite the loop over the BOM repositories and the operation.
- Q5. What configuration getter provides the repository catalogue indexed by that key? Cite the lookup.
- Q6. Which Class.method writes the top-level repository map for that JSON format? Cite its declaration and serialization.
- Q7. Which provider test method checks the additional repository for Boot 1.0.9.RELEASE? Cite its name, version and lookup.
- Q8. Which provider test method checks the corresponding other repository for Boot 1.1.5.RELEASE? Cite its name, version and lookup.

Return one JSON object with a "facts" array only. Every fact has exactly "id", "answer" and "references". Each reference is a case-sensitive path relative to the project root followed by :start-end, both inclusive, numbered from one, at most 16 lines per reference. Use multiple references when needed. Supply one fact per question. If you cannot establish an answer, omit the fact. No Markdown fences.
