# AST codemod qualification

Issue #56 asked whether the repository should adopt an AST-based codemod tool
for real repetitive rewrites, with a measured decision rather than an
assumption. This is that record. The answer, on the evidence below, is
**deferred**: no codemod tool was adopted, no dependency was added, and no
custom generator was written.

## Tools evaluated

| Tool | Version | License | Status |
| --- | --- | --- | --- |
| [ast-grep](https://ast-grep.github.io) | 0.51.3 (installed locally via mise) | MIT | Qualified, blocked at apply |
| [jscodeshift](https://github.com/facebook/jscodeshift) | not installed | MIT | Not qualified — another TypeScript codemod engine when ast-grep is already present; no evidence it would clear the same blocker |

Upstream context: StrykerJS has no official Bun test runner (issues #4439,
#5424) and ast-grep has **no Markdown parser at all**, so the skill files that
repeat the most in this repository are not AST-matchable by any syntax-tree
tool. Both facts bound the scope of what a codemod could serve here.

## The bounded case

The candidate was real and found by reading history rather than invented: the
`skills/*/SKILL.md` files repeat a shared philosophy sentence in nine places,
and `scripts/check.ts` has **12 exported helper functions with no TSDoc
header** while every function in `packages/rill-compiler/src/` is documented.
A codemod that prepends the missing header is exactly the kind of repetitive
editing #56 describes.

## What actually worked

ast-grep matched and previewed correctly:

```sh
# Precise match, no false positives (an internal `function` and a `const`
# arrow were untouched):
ast-grep run scripts/check.ts -p 'export function slug($$$ARGS) $$$RET {$$$BODY}'

# Accurate dry-run diff, both the parallel-change shape and the targeted
# insert shape:
ast-grep run scripts/check.ts -p 'export function slug($$$ARGS) $$$RET {$$$BODY}' -r 'FIX'

# Rule-file mode matched the same node through `scan -r` when the pattern was
# written as a literal name:
ast-grep scan scripts/check.ts -r <rule with `pattern: export function slug(...)`>
```

Two honest limitations surfaced, both reproduced:

1. **`scan -r` with a `has.field.name.regex` rule returned no matches** while
   the same node matched with the name written literally in the pattern. The
   rule form that names functions by regex is not usable here, so every target
   would need its own literal pattern.
2. **The fix engine collapses multi-statement bodies.** The template re-emits
   the matched function as one normalized line — whitespace, newlines, and
   inner formatting are lost:

   ```
   -export function slug(heading: string): string {
   -  return heading.trim();
   -}
   +export function slug(heading: string) : string {return heading.trim();}
   ```

   **An identity fix — a template whose output is the input — collapses the
   same way, so this is not a template-authoring error.** A prepend-style
   codemod on this repository's TypeScript cannot run without a formatter
   pass, and adding a formatter to repair the codemod's own output is a second
   new permanent dependency to make the first one usable.

## Effort comparison on the same bounded case

Measured, not estimated: a scripted manual edit that inserts three
correct-by-construction docstrings over the same functions took **0.5 ms** and
preserved formatting. The real cost of writing the twelve headers is reading
each function and writing its sentence — work neither tool performs. The
tool would have cost more than it saved on this case.

## Decision

**Adoption deferred.** Recorded trigger for revisiting: when a rewrite with
**more than roughly ten multi-line call sites** appears, install a formatter
and run ast-grep with `-U` followed by a format step as one scripted unit,
then re-run the behavior tests. Until then, a manual edit reviewed as a diff
is the correct tool for this repository's change sizes — the largest
mechanical refactor in its history (`60532df`, the skill consolidation) moved
937 lines across 35 files, and even that was delivered as reviewed prose
rather than a codemod.

No codemod dependency, no generator, no Markdown parsing is claimed. ast-grep
matched and previewed correctly; only its apply step is what blocks this
adoption, and this record says exactly that.