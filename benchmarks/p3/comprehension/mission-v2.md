A user downloads a project from this service as a zip archive with `war` packaging. The generated project contains a `ServletInitializer` class that extends a Spring Boot base class and overrides a `configure` method, and the Maven build declares `war` packaging. Trace, in the code shipped in this workspace, how the requested packaging travels from the HTTP request to these generated elements. No build, test, edit, external search or network access is needed.

Answer the following with the exact Java identifiers, without parentheses or prose. Use `Class.method` only where requested.

- Q1. Which `Class.method` handles the zip archive download request? Cite the route and the method.
- Q2. Which `Class.method` copies the requested packaging into the project description? Cite the method declaration and the packaging assignment.
- Q3. Which condition class decides whether a configuration restricted to one packaging applies? Cite where the annotation declares it and where it compares the packaging.
- Q4. Which bean method name creates the language-agnostic contributor of the `ServletInitializer` class? Cite the bean method and the construction.
- Q5. Which fully qualified class name does the generated `ServletInitializer` extend? Cite where this name is supplied and where it is applied.
- Q6. Which `Class.method` creates the `ServletInitializer` type and then applies its customizers? Cite the type creation and the customizer call.
- Q7. Which bean method name adds the `configure` method for Java projects? Cite the bean method and the method creation.
- Q8. Which bean method name sets the Maven packaging to `war`? Cite the bean method and the packaging setting.

Return one JSON object with a `"facts"` array only. Every fact has exactly `"id"`, `"answer"` and `"references"`. Each reference is a case-sensitive path relative to the project root followed by `:start-end`, both inclusive, numbered from one, at most 16 lines per reference. Use multiple references when needed, at most 8 per fact. Do not cite files that do not exist or lines that do not contain the cited code.
