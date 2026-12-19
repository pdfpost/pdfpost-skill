# Bind DSL (`{{...}}`) Reference

**When to read this:** you are writing or debugging `{{...}}` bindings, filters, `{{#if}}` blocks,
`visible` conditions, table cell expressions, or hit `invalid_bind_syntax` / an undeclared-variable
warning.

The bind language is deliberately tiny: **paths + filters + one-path `#if` conditionals**. It has no
loops, no arithmetic, no comparisons, no function calls, and no way to inject objects, arrays, or
Typst markup. Everything is evaluated in Rust and written to `/scene.json` as plain data; user strings
are never spliced into Typst source.

## Where bindings apply

Binding runs over the entire bound page tree after validation and `computed` evaluation:

- Any **string value** in the page tree may contain `{{...}}`: text `content` and `runs[].text`,
  table `columns[].header`, table `data`, element properties (`x`, `y`, `w`, `h`, `size`, `color`,
  `fill`, `stroke.color`, `src`, `fit`, `visible`, `headerStyle.fill`, …), `background`
  `fill`/`image.src`, etc.
- Two object keys are **skipped** at page level: `source` (raw Typst source) and `cell` (table cell
  templates). `cell` is compiled once per column and evaluated **per row** later.
- `table.columns[].cell` strings are bound row-by-row with the row scope (see [Row scope](#row-scope)).
- `table.data` itself is bound against the root scope (normally you leave it as a literal variable
  name/path such as `"items"`).

## Expression syntax

```
{{ path }}                     interpolate a value (native type if the whole string is this)
{{ !path }}                    logical negation (boolean result)
{{ path | filter1 | filter2 }} filters, chained left to right
{{ path | default:"N/A" | upper }}
{{#if path}}...{{else}}...{{/if}}
{{#if !path}}...{{/if}}        nested #if allowed (max depth 8)
```

- Whitespace inside `{{ ... }}` is trimmed; the path itself must not contain spaces.
- Path characters: ASCII alphanumerics, `_`, `-`, `.`. Segments are split on `.`; empty segments are
  invalid (`{{a..b}}`, `{{a.}}`). Array indices are numeric segments in lookups: `{{items.0.desc}}`.
- `!` may only appear as the first character of the expression, before the path. It is applied
  **after** all filters.
- Filters are separated by `|`; a `|` inside double quotes is not a separator.
- A filter argument uses `:`: `name:arg`. If `arg` is wrapped in double quotes, it is a string literal
  (use this when the value contains `|`); otherwise the engine tries to parse it as a number and
  falls back to a plain string. Examples: `default:"N/A"`, `default:0`, `default:hello`,
  `number:2`, `number:-3`.
- The only recognized keywords inside `{{...}}` are `#if <expr>` (note the required space after
  `#if`), `else`, and `/if`. Anything else is parsed as a variable path. `{{#if(flag)}}` is invalid.
- **No escaping**: any literal `{{` starts a binding. There is no escape sequence for `{{`. Avoid
  literal `{{` in static text (e.g. code samples) or accept a syntax error; a lone `}}` outside a
  binding is plain text.

## Filters

| Filter | Argument | Behavior |
| --- | --- | --- |
| `default` | optional (`default:"x"`), default `null` | Replaces the value only when it is `null` or the empty string `""`. `0`, `false`, and `[]` are **not** replaced. Missing paths resolve to `null`, so `{{missing | default:"N/A"}}` works. `default:"x" | upper` chains |
| `upper` | none | `display(v).to_uppercase()` |
| `lower` | none | `display(v).to_lowercase()` |
| `trim` | none | `display(v).trim()` |
| `number` | optional digits, default `0`; parsed as number clamped to `0..=8` | Accepts a finite JSON number or a numeric string (trimmed). Rounds half-away-from-zero to N decimals and formats with `,` thousands separators. Non-numeric inputs (including `null`, booleans, `"1,234"`, arrays) pass through **unchanged** (then display rules apply). `number:-3` ⇒ 0 digits; `number:12` ⇒ 8 digits |

Any other filter (`badfilter`) ⇒ blocking `422 template_schema_invalid` with code
`invalid_bind_syntax` at save time. Filter arguments are not type-checked; e.g. `number:"x"` falls
back to 0 digits.

## Display and type preservation

- **Whole-string single expression**: if the entire string is exactly one `{{expr}}` (no surrounding
  text, no `#if`), the bound result keeps its native JSON type. This is how `visible: "{{hasItems}}"`
  gets a boolean, `size: "{{fontSize}}"` gets a number, and `src: "{{logo}}"` gets a string/null.
- **Anything else** (literal text around the expression, multiple expressions, or `#if` blocks) is
  concatenated into a **string** using `display(v)`:
  - `null` → `""`
  - string → itself
  - boolean → `"true"` / `"false"`
  - number → integer form when it is an integer (`as_i64`), otherwise the float's shortest decimal
    form; non-finite → `"0"`; note `computed` outputs are `f64`, so `2.0` displays as `"2"`
  - arrays/objects → compact JSON text (`[...]` / `{...}`)
- Example: `"{{qty}} pcs"` → `"3 pcs"`; `"{{price}}"` with `price = 12.5` → `"12.5"`; use
  `{{price | number:2}}` for `"12.50"`.

## Truthiness

Used by `!`, `{{#if}}`, and `visible` pruning:

| Value | Truthy? |
| --- | --- |
| `null` | false |
| `false` / `true` | false / true |
| number `0` / non-zero finite | false / true |
| non-finite number (`NaN`, `Infinity`) | false |
| string after `trim()`: empty or exactly `"false"` | false |
| any other non-empty string, including `"0"`, `"False"`, `"no"` | true |
| `[]` / `{}` | false |
| non-empty array/object | true |

Gotchas: `"0"` and `"FALSE"` are truthy strings; a numeric `0` is falsy. `default` uses a different
rule (`null` or `""` only), not truthiness.

## Conditionals

```
{{#if flag}}Enabled{{else}}Disabled{{/if}}
{{#if !flag}}Off{{/if}}
{{#if vip}}VIP {{name}}{{else}}guest{{/if}}
{{#if flag}}A{{#if nested}}B{{else}}C{{/if}}{{else}}D{{/if}}
```

- Grammar: `{{#if <expr>}}` + nodes + optional `{{else}}` + nodes + `{{/if}}`.
- `<expr>` is a **single path with optional `!` and filters** — not a boolean expression.
  `{{#if a && b}}`, `{{#if qty > 0}}`, and `{{#if (a)}}` are syntax errors. Model combined conditions
  as a boolean variable or a `computed` root/row formula (e.g. `hasDiscount: "discount > 0"`).
- Nesting depth ≤ **8**; exceeding it, an unclosed `#if`, a stray `{{else}}`/`{{/if}}`, or a missing
  `{{/if}}` ⇒ `invalid_bind_syntax` at save time (and a render error if the template bypassed save).
- Both branches are optional in content; `{{else}}` is optional.
- `{{#if}}` blocks are always rendered as text/template output (they do not preserve native type);
  they are for strings, not for `visible` booleans (though `visible: "{{#if ...}}true{{else}}false{{/if}}"`
  would technically work, prefer `"{{flag}}"`).

## Element pruning: `visible` and empty images

After binding a page tree, `bind_value` walks arrays and **drops any object element that has an
explicit falsy `visible` key** after binding. An element with **no `visible` key is kept**. This
applies to `page.elements` and `stack.children` (the standard arrays), and to any other array of
objects in the tree. The `visible` key remains on kept objects (harmless; the frame model ignores it).

- `"visible": false` → removed.
- `"visible": "false"` (literal string) → `truthy("false")` is false → removed.
- `"visible": "{{flag}}"` → boolean/native result → removed when falsy (`false`, `0`, `""`, `null`,
  `"false"`, `[]`, `{}`; `"0"` stays).
- `"visible": "{{#if flag}}yes{{/if}}"` → empty string when false → removed.

Separately, after binding, any `image` element whose `src` is missing, non-string, or empty is removed,
and `background.image` is removed when its `src` is missing/empty. An `image` with `src: "{{photo}}"`
where `photo` is `null` or `""` is therefore pruned silently — no error, no placeholder.

Pruning happens **before** layout and media collection, so pruned elements do not request assets
(a pruned image referencing a missing `asset:` will not fail the render; a kept one will).

## Row scope (table cells)

When a table renders rows from `data` (a dotted path to an array in root data), each `cell` is
evaluated with a layered scope:

1. `_index`: 1-based row number (synthetic; overrides anything named `_index`).
2. Current row:
   - object rows (`itemFields`): row fields (including nested `itemFields` paths such as
     `tax.code`, accessed as `{{tax.code}}`) and row `computed` fields;
   - scalar rows (`itemType`): the item itself is available as `{{value}}`.
3. Root data: all validated root variables and all `computed.root` outputs (including nested
   namespaces and dotted variable names).

First segment wins: if a row field and a root field share a name, the row field wins.

- `{{_index}}` is only available inside table row scopes. At page level it resolves to `null`;
  `_index` is always allowed by the static lint, so this does **not** produce an
  `undeclared_variable` warning.
- `table.columns[].header` is bound at page level (root scope), **not** row scope.
- Cells can be plain strings, strings with bindings, or `TextRun[]`; nested `{{#if}}` and filters work
  exactly as elsewhere. Cell output is converted to runs: string → one run, array → runs, null/empty
  → no run, other → displayed text.
- `computed.row` formulas run **before** binding, so cells can reference computed row fields
  (`{{amount | number:2}}`) and `computed.root` fields (`{{subtotal | number:2}}`) directly.

## Static lint and limits

- Save-time lint scans every string (except the keys `source`, `children`, `columns` at element
  level; `columns[].cell` is linted for syntax only, without undeclared-variable checks) and reports:
  - syntax errors as blocking `422 template_schema_invalid` (`invalid_bind_syntax`): bad path chars,
    unknown filter, unclosed `{{`, unbalanced `#if`/`else`/`/if`, `#if` depth > 8;
  - **undeclared variables** as non-blocking `warnings[]` with code `undeclared_variable`
    (`"Variable \`x\` is not declared in schema."`).
- Declared names for lint: raw `variables` keys, `computed.root` keys, `arrayVar.field` for every
  `computed.row` entry, and the **root** segment of every declared variable/namespace. Because a
  declared namespace root passes, `{{shipper.address}}` is not warned even if `shipper.address` is not
  declared — it then resolves to `null` at render. `_index` is always allowed.
- Syntax errors in a saved template cannot normally happen (save rejects them); if a template is
  loaded from an older/mutated store and binding fails at render, the error is
  `500 render_failed` with a message like `template binding error: ...`.
- **Bound string limit**: any non-image bound string (single variable or concatenated template) is
  capped at **1024 bytes** of UTF-8. Exceeding → render error
  `bound string exceeds maximum length (1024 bytes)` (`500 render_failed`). Static literal text with
  no `{{` is not subject to this cap (only the 2 MiB scene limit).
- **Image `src` bindings** (on `type: "image"` elements and inside `background.image` / other
  `image` objects) are capped at **512 KiB** instead.
- Layer 2 already caps declared `string` variables at 1024 bytes, so a single `{{longVar}}` cannot
  exceed the cap; combining two large variables in one string can.

## Copy-ready examples

```json
{ "type": "text", "content": "Invoice {{invoiceNo}} · {{issueDate}}" }
{ "type": "text", "content": "{{#if discount}}Discount: -{{currency}} {{discountAmount | number:2}}{{/if}}" }
{ "type": "text", "content": "{{buyer.address | default:\"No address on file\"}}", "visible": "{{buyer.address}}" }
{ "type": "image", "src": "{{logo}}", "w": 24, "h": 12, "fit": "contain" }
{ "type": "text", "content": "{{seller.name | upper}}", "color": "{{accent}}" }
{ "header": "No.", "width": "auto", "align": "center", "cell": "{{_index}}" }
{ "header": "SKU", "width": "1fr", "cell": "{{sku | default:\"-\"}}" }
{ "header": "Discount", "width": "0.9fr", "cell": "{{#if discountPct}}{{discountPct | number:0}}%{{/if}}" }
{ "header": "Tax", "width": "1fr", "cell": "{{tax.code | default:\"-\"}} / {{tax.rate | number:2}}%" }
```

## Common mistakes

| Mistake | Result | Fix |
| --- | --- | --- |
| `{{#if qty > 0}}` / `{{#if a && b}}` / `{{#if a == "x"}}` | `invalid_bind_syntax` | Put the condition in `computed` (e.g. `"hasItems": "count(items) > 0"`) and bind that boolean |
| `{{total * 1.1}}` / `{{a + b}}` | `invalid_bind_syntax` | Use a `computed` formula |
| `{{#if flag}}` without a space after `#if` | parsed as a path → syntax error | Always `{{#if flag}}` |
| `{{name | default:"x"}}` where `name` is `0` or `false` | filter does **not** replace (only `null`/`""`) | Use `{{#if name}}` or a computed boolean |
| `{{qty | number:2}}` when `qty` is `"abc"` | passes through as `"abc"` | Ensure the variable is `number` (Layer 2 enforces type) |
| `{{_index}}` in a page-level text element | empty (no warning) | Use it only in table `cell` templates |
| `{{_index}}` in `header` or `data` | empty (no warning) | Put it in `cell` |
| Row field not visible in a cell | `{{field}}` empty | Check `itemFields` declares it (undeclared fields are dropped by Layer 2), or use a nested path `{{tax.code}}` |
| Literal `{{` in prose/content | syntax error at save | Rephrase (e.g. `｛｛` full-width or "double brace") |
| `{{shipper.address}}` when no `shipper.*` variable is declared | warning `undeclared_variable`; renders empty | Declare the field. (If any `shipper.*` is declared, the namespace root is known, so there is **no** warning even when `shipper.address` itself is not declared — it still renders empty) |
| `visible: "{{count}}"` where `count` is `"0"` (string) | **kept** | Use a number/boolean, or compare in `computed` |
| Big text composed from several variables | `500 render_failed` (bound string > 1024 bytes) | Split into multiple text elements; each string template is capped separately (static literal text is uncapped) |
| `{{logo}}` for a missing optional image | pruned, no error | If a placeholder is required, bind `visible` on a wrapper shape and use `default` on the variable |

Also remember: undeclared bindings are **warnings, not errors**, and a missing path resolves to
`null` — which `display()` renders as `""`, `default` may replace, and `visible` treats as false.
Always inspect `warnings[]` after saving and preview with realistic data.

## Sources

- `pdfpost-pdf/src/bind.rs` (parser, filters, display, `truthy`, lint, 1024-byte / 512-KiB caps)
- `pdfpost-pdf/src/json_path.rs` (`LayeredScope`, row/root lookup precedence, `_index`)
- `pdfpost-pdf/src/scene/resolve.rs` (`prune_elements`, table cell compilation, `_index`)
- `pdfpost-pdf/src/schema/static_check.rs` (`lint_bind_string`, `lint_bind_syntax_only`, warnings)
- `pdfpost-pdf/src/schema/mod.rs` (`declared_paths` / `declared_roots` feeding lint)
- `pdfpost-pdf/tests/engine_and_schema_tests.rs` (`visible` filtering, 1 KiB vs 512 KiB caps)
- `architecture/13-pdf-generation-schema-validation-api-and-dataflow.md` §2.4
- Verified against the real engine: filter outputs, truthiness table, `#if` depth, pruning, and byte
  caps were executed (see `examples/README.md`).
