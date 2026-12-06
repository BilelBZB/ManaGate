A user downloads a Maven project from this service as a `tar.gz` archive. After extraction, the `mvnw` script is executable while ordinary files are not, and Git keeps `mvnw` with Unix line endings. Trace, in the code shipped in this workspace, how the wrapper script is contributed to the generated project, how its permission is decided when the archive is written, and where its line-ending rule is declared. No build, test, edit, external search or network access is needed.

Answer the following with the exact Java identifiers, without parentheses or prose. Use `Class.method` only where requested.

- Q1. Which `Class.method` handles the `tar.gz` archive download request? Cite the route and the method.
- Q2. Which private method name computes the Unix permission bits of each archive entry? Cite its declaration and the permission choice for files.
- Q3. Which method name decides whether the wrapper script is `mvnw` or `gradlew`? Cite its declaration and that choice.
- Q4. Which permission value, written exactly as the octal literal in the source, is given to the wrapper script entry? Cite where it is applied.
- Q5. Which class contributes Maven's wrapper files to the generated project? Cite its declaration and the resource location it copies from.
- Q6. Which bean method name creates that contributor? Cite the bean method and the construction.
- Q7. Which `Class.method` marks a copied resource file as executable? Cite the method declaration and the executable setting.
- Q8. Which bean method name declares the Git line-ending rule for `mvnw`? Cite the bean method and the rule.

Return one JSON object with a `"facts"` array only. Every fact has exactly `"id"`, `"answer"` and `"references"`. Each reference is a case-sensitive path relative to the project root followed by `:start-end`, both inclusive, numbered from one, at most 16 lines per reference. Use multiple references when needed, at most 8 per fact. Do not cite files that do not exist or lines that do not contain the cited code.
