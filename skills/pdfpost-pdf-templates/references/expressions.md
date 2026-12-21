# Computed Formulas (`computed`) Reference

**When to read this:** you are writing `computed.row` / `computed.root` formulas, need the exact
operator or function semantics, are debugging `invalid_formula` / `computed_field_collision` /
`invalid_computed_target` errors, or need to know what values computed fields can hold.

`computed` is a small, pure, non-Turing-complete numeric/boolean expression language evaluated before
bindings. It has no strings operations beyond literals, no arrays beyond `count`/`sum`, no user
functions, and no loops. Every formula terminates.

## 1. Shape

```json
"computed": {
  "row": {
    "items": {
      "amount": "round(qty * unitPrice * (1 - clamp(discountPct, 0, 100) / 100), 2)"
    }
  },
  "root": {
    "subtotal": "round(sum(items, amount), 2)",
    "tax": "taxEnabled ? round(subtotal * taxRate / 100, 2) : 0",
    "total": "round(subtotal + tax, 2)",
    "itemCount": "count(items)"
  }
}
```

- `row`: `{ "<arrayVarKey>": { "<outputField>": "<formula>" } }`. `<arrayVarKey>` must be an exact
  key of a declared `array` variable that uses `itemFields` (not `itemType`); a dotted key such as
  `"order.items"` is allowed if declared that way. Each `<outputField>` is validated as
  `^[A-Za-z_][A-Za-z0-9_]*$`, ≤ 64 chars, and must **not** collide with an `itemFields` key of that
  array.
- `root`: `{ "<outputField>": "<formula>" }`. Output names use the same identifier rule and must not
  collide with any raw input variable key **or namespace root** (e.g. declaring `seller.name` makes
  `seller` reserved).
- `computed` may be omitted, `null`, or `{}`; the API treats `computed: {}` / `null` / omitted as "no
  computed". `{ "row": {}, "root": {} }` is accepted (and still changes `schemaHash`).
- Row and root outputs are written into the validated data object before binding: row fields into
  each row object, root fields onto the root. Bindings (`{{amount}}`, `{{total}}`) see them as normal
  data. They are **derived**, not inputs: `inputSchema` describes only the declared input variables
  (computed outputs are summarized separately in `computedSummary`), and sending computed field names
  as input `data` is not required and is ignored/dropped unless a variable with that name is declared.

## 2. Static validation and limits

| Check | Rule | Error code (`422 template_schema_invalid`) |
| --- | --- | --- |
| Total formulas | `len(root) + Σ len(row[array]) <= 100` | `too_many_formulas` |
| Formula length | ≤ **512 characters** (Unicode scalar count, including spaces) | `invalid_formula` |
| Parse | must lex/parse fully, no trailing tokens | `invalid_formula` |
| AST nesting depth | ≤ **16** (see note below) | `invalid_formula` |
| AST node count | ≤ **256** | `invalid_formula` |
| Row target | key must be a declared `array` with `itemFields` | `invalid_computed_target` |
| Output names | valid identifier, ≤ 64 chars | `invalid_field_name` |
| Collisions | row output vs `itemFields`; root output vs raw variable/namespace | `computed_field_collision` |
| Cycles | Kahn topological sort must drain all formulas | `invalid_formula` |

AST depth counting: left-associative chains of the *same precedence* (e.g. `1 + 2 + 3 + …`, `a * b
* c`) stay flat and do **not** inflate depth; mixed precedence or parentheses do. A 20-term addition
chain is fine; 5 nested parentheses or mixed nesting can exceed 16. The parser also tracks recursion
depth, so extremely nested calls/parens fail before evaluation.

All static issues are collected and returned together (up to 50), each with `path` (e.g.
`computed.root.total`, `computed.row.items`), `code`, and `message`. `computed.row.<arr>` errors are
reported at the array-map level for cycles/parse errors.

## 3. Grammar and precedence

From lowest to highest precedence:

| Precedence | Operators | Associativity / notes |
| --- | --- | --- |
| 1 (lowest) | `cond ? a : b` | Ternary; lazy — only the chosen branch is evaluated. Right-associative via recursion in branches |
| 2 | `\|\|` | Short-circuit; returns boolean |
| 3 | `&&` | Short-circuit; returns boolean |
| 4 | `==`, `!=` | Equality / inequality; non-associative chains left-fold |
| 5 | `<`, `<=`, `>`, `>=` | Numeric comparison via `to_num` |
| 6 | `+`, `-` | Numeric only; left-associative |
| 7 | `*`, `/` | Numeric only; `/0` → `0`; left-associative |
| 8 | unary `-`, `!` | Prefix; may chain (`--x`, `!!x`) |
| 9 (highest) | literals, paths, `fn(...)`, `( … )` | |

Lexical rules:

- **Numbers**: start with an ASCII digit; consume digits and `.` only. `1`, `1.5`, `1.` parse;
  `.5`, `1e3`, `0x10`, and `1.2.3` do not. No thousands separators.
- **Strings**: single or double quoted (`"USD"` or `'USD'`), no escape sequences; cannot contain the
  quote character used. Used for `sum` field names and as copied values.
- **Booleans**: `true`, `false`.
- **Paths**: `[A-Za-z_][A-Za-z0-9_.]*`; segments separated by `.`; numeric segments index arrays
  (`items.0.qty`). Empty segments (`a..b`, `a.`) are errors. **No hyphens**: `tax-rate` lexes as
  `tax - rate` (silent subtraction, usually `0`).
- **Calls**: an identifier immediately followed by `(` must be one of the 7 builtins (case-sensitive
  lowercase). Unknown functions and wrong arity fail at parse time.
- **No** `%` (modulo), `^` (power), `+` string concatenation, `in`, `null`, comments, or assignment.
  A leading unary `+` (`+5`) is not parseable.

## 4. Evaluation order and scopes

1. **Row phase** — for each `computed.row` array key (arrays are processed in lexicographic key
   order), the target array is temporarily removed from the root map. For each element in order:
   - non-object rows (e.g. scalar arrays) are skipped (but computed.row targets require `itemFields`,
     so rows are objects);
   - formulas for that array are evaluated in topological order and their results inserted into the
     row object, so a later row formula can reference an earlier one;
   - the scope is the root object **minus the target array**, overlaid by the current row, plus
     `_index` (1-based row number).
   - The array is re-inserted into the root map after all rows.
2. **Root phase** — after all rows, root formulas are evaluated in topological order using a
   root-only scope: root inputs, all arrays (now with computed row fields), and root formulas already
   evaluated. `_index` is not available (resolves to `null`). Results are inserted into the root map
   and are visible to later root formulas and to bindings.

Consequences and rules:

- Row formulas can reference the current row's input fields, `_index`, other root variables, other
  arrays (except the target array), and earlier row formulas of the same row. They **cannot** see the
  target array itself (`items` is removed while its rows evaluate) and cannot see `computed.root`
  outputs (root runs later).
- Root formulas can reference root inputs, arrays (elements with computed row fields), and earlier
  root formulas; they cannot use `_index` or row shorthand.
- Do not rely on cross-array computed row fields inside row formulas: row maps are iterated in
  lexicographic key order, so another array's computed fields may or may not already be present. Do
  cross-array aggregation in `computed.root` with `sum`/`count` instead.
- Path lookup on a missing key/out-of-range index yields `null`. A path whose first segment matches a
  formula name in the same map is treated as a dependency (see §6); otherwise it is looked up in the
  scope as data.
- Root output fields are written even when the result is `null`; binding then displays `""` and
  `visible` treats it as false.

## 5. Values, coercion, and operators

`to_num(v)` (used by arithmetic, comparisons, `round`/`abs`/`min`/`max`/`clamp`/`sum`):

| Value | `to_num` |
| --- | --- |
| finite JSON number | itself |
| string | `trim().parse::<f64>()` if finite, else `0` |
| `true` | `1` |
| `false`, `null`, arrays, objects, non-numeric strings | `0` |

- Arithmetic `+ - * /` always converts both operands with `to_num` and returns a **number**. `+`
  never concatenates strings: `"1" + "2"` → `3`; `"a" + "b"` → `0` (both coerce to 0).
- `/` by zero (or `-0`, or a value coercing to 0) returns `0`, never an error.
- Every numeric result is normalized: `NaN`, `±Infinity`, and `-0.0` become `0.0`. Numeric literals
  are stored as `f64`; integers display without a decimal point (see [liquid-bindings.md](liquid-bindings.md)).
- `==` / `!=`:
  - numbers compare by numeric value (`1 == 1.0` is `true`);
  - otherwise JSON structural equality (`"1" == 1` is `false`; `null == null` is `true`; arrays/objects
    compare deeply; `false == 0` is `false`).
- `<`, `<=`, `>`, `>=`: both sides coerced with `to_num`, compared as numbers. Thus
  `"10" < "9"` is `false` (numeric 9 < 10) and `true > 0` is `true`.
- `&&` / `||`: evaluate the left side first; short-circuit; return a **boolean** using `expr.rs`'s
  own independent local `truthy` (decoupled from Liquid's `liquid_truthy`: `null`, `false`, `0`,
  `NaN`/non-finite, blank/`"false"` strings, `[]`, `{}` are false; everything else is true). See the
  three-way truthiness comparison in [liquid-bindings.md](liquid-bindings.md#4-truthiness-three-distinct-rules-emptyblank-and-operators).
- `!x`: boolean negation of `truthy(x)`.
- Unary `-x`: numeric negation of `to_num(x)`.
- `cond ? a : b`: evaluates `cond`, then only the chosen branch; branches may return any type
  (number, boolean, string, path value). `taxEnabled ? round(...) : 0` is idiomatic.
- Path value: returns the stored JSON value as-is (`null` if missing). Reading a string/bool/array
  through a path does **not** coerce it; coercion only happens when an operator/function requires a
  number. `root.name: "seller.name"` copies a string; `root.hasItems: "count(items) > 0"` yields a
  boolean; `root.firstQty: "items.0.qty"` reads an array element.

## 6. Dependencies and cycles

- For each formula, dependencies are the **first path segment** of every path expression in it,
  except the second argument of `sum` (a field name, not a variable). Dependencies are filtered to
  names that are formulas in the same map (`row[array]` or `root`), so references to raw inputs do
  not create edges.
- Example: in `root`, `{ "grandTotal": "round(subtotal + tax, 2)", "tax": "round(subtotal * 0.1, 2)",
  "subtotal": "round(sum(items, amount), 2)" }` has edges `grandTotal → {subtotal, tax}`, `tax →
  {subtotal}`, and evaluates `subtotal`, then `tax`, then `grandTotal`.
- Kahn topological sort is run at save time (and again when compiling for render). A cycle
  (including self-reference `x: "x"`, or `a: "b + 1"`, `b: "a + 1"`) ⇒ `invalid_formula` with
  "cyclic dependency in `computed` formulas".
- A path like `seller.name` in a root formula depends on a root formula named `seller` only if one
  exists; otherwise it reads root data `seller.name`.
- `sum(items, amount)` depends only on `items` (not on `amount`), so it can aggregate row formulas
  defined in `computed.row.items` even though `amount` is not in the root formula's dependency set.

## 7. Builtin functions

All arguments are ordinary expressions; type errors never throw (non-numeric values coerce with
`to_num`). Wrong arity is a parse error (`invalid_formula` with a message such as
`round(x, digits?) takes 1 or 2 arguments`).

| Function | Arity | Semantics | Examples |
| --- | --- | --- | --- |
| `round(x, digits?)` | 1 or 2 | Rounds `to_num(x)` **half away from zero** to `digits` decimals. `digits = to_num(arg)` clamped to `0..=8`, truncated to an integer; default `0`. `round(2.5)` → `3`; `round(-2.5)` → `-3` | `round(qty * price, 2)`, `round(x)` |
| `abs(x)` | 1 | `|to_num(x)|` | `abs(delta)` |
| `min(a, ...)` | ≥ 1 | Minimum of all args after `to_num` | `min(discount, subtotal)`, `min(a, b, 0)` |
| `max(a, ...)` | ≥ 1 | Maximum of all args after `to_num` | `max(0, subtotal - discount)` |
| `clamp(x, lo, hi)` | 3 | Clamps `to_num(x)` into `[min(lo,hi), max(lo,hi)]` — `lo > hi` is normalized, never inverted | `clamp(discountPct, 0, 100)`, `clamp(5, 10, 1)` → `5` |
| `count(arr)` | 1 | Length of an array value; non-array/missing → `0` | `count(items)` |
| `sum(arr, field)` | 2 | Sums `to_num(item[field])` over each element of array `arr`; missing field/non-array → contributes `0`; result is a number | `sum(items, amount)`, `sum(items, "qty")`, `sum(lines, tax.amount)` |

Notes:

- `sum`'s second argument must be a path or a string literal at parse time; it is interpreted as a
  **field path on each element**, never evaluated as a variable. `sum(items, amount)` and
  `sum(items, "amount")` are equivalent; `sum(items, tax.amount)` reads nested `tax.amount`. An
  arbitrary expression (e.g. `sum(items, qty * price)`) is rejected at parse time: "sum(arr, field):
  second argument must be a field name".
- `sum` can reference computed row fields because row evaluation runs before root evaluation.
- `round` on non-numeric input returns `0`; `round` does not format thousands separators — use the
  bind filter `number:N` for output formatting.
- Passing more than 8 digits clamps to 8; negative digits clamp to 0.
- `count` counts array elements only; it does not count object keys or string characters.

## 8. Copy-ready patterns

```json
"computed": {
  "row": {
    "items": {
      "amount": "round(qty * unitPrice * (1 - clamp(discountPct, 0, 100) / 100), 2)",
      "rowNo": "_index"
    }
  },
  "root": {
    "subtotal": "round(sum(items, amount), 2)",
    "discountAmount": "round(min(discount, subtotal), 2)",
    "taxable": "round(subtotal - discountAmount, 2)",
    "tax": "taxEnabled ? round(taxable * taxRate / 100, 2) : 0",
    "total": "round(taxable + tax, 2)",
    "itemCount": "count(items)",
    "hasItems": "count(items) > 0",
    "isLargeOrder": "subtotal >= 1000",
    "label": "'INV'",
    "taxPct": "clamp(taxRate, 0, 100)"
  }
}
```

- `hasItems` / `isLargeOrder` are booleans that templates can use cleanly in `visible` or
  `{% if hasItems %}` (remember Liquid's `and`/`or` are right-associative with no parentheses, so
  complex compound conditions belong in `computed`).
- `rowNo: "_index"` writes the 1-based index into each row (bind `{{rowNo}}` works too; `{{_index}}`
  remains available directly in cells).
- `label: "'INV'"` shows that string literals are allowed as computed values (no concatenation).

## 9. Errors and troubleshooting

Save-time errors (`422 template_schema_invalid`, `errors[]`):

| Code | Typical cause | Fix |
| --- | --- | --- |
| `too_many_formulas` | > 100 formulas across row + root | Move derivations into your backend or drop redundant fields |
| `invalid_computed_target` | `computed.row.X` where `X` is not a declared `array` with `itemFields` | Declare the array with `itemFields` or use `computed.root` |
| `invalid_field_name` | output name with dot/hyphen/space or > 64 chars | Use `[A-Za-z_][A-Za-z0-9_]*`, ≤ 64 |
| `computed_field_collision` | output shadows an input field / variable / namespace | Rename the output (e.g. `subtotalAmount`) |
| `invalid_formula` | syntax error, unknown function, bad arity, > 512 chars, depth/nodes limit, cycle | Check the message; split long formulas; rename/break cycles |

Render-time errors are `500 render_failed` with messages like ``computed `items[2].amount`: ...`` or
``computed `total`: ...``. They should be unreachable for templates that passed save-time validation
and Layer 2 validation (they indicate a corrupted stored schema or an engine bug), except for
resource timeouts.

Common authoring mistakes:

- Using `=` instead of `==` (`if taxEnabled = true`) → syntax error.
- Using parentheses or expecting `and` to bind tighter than `or` in Liquid `{% if %}` → put complex
  compound logic in a `computed` boolean and bind `{% if flag %}`.
- Assuming `+` concatenates strings → it coerces both sides to numbers. There is no string
  concatenation in formulas; do text composition in Liquid bindings or as separate fields.
- Referencing `tax-rate` (hyphen) → parsed as subtraction. Rename to `taxRate`/`tax_rate`.
- Using `sum(items, amount)` in a **row** formula for `items` → `items` is not in scope during its
  own row evaluation (returns 0). Aggregate in `root`.
- Trying to write to an input field name (`subtotal` declared as an input) → collision error; computed
  cannot overwrite raw inputs.
- Expecting `round(x, 2)` to produce a formatted string in a text binding: use
  `{{ x | number: 2 }}`.
- Expecting `count(items)` to be usable as a function call inside Liquid tags: Liquid supports
  `items.size` / `items | size`, or compute `"hasItems": "count(items) > 0"` in `computed`.

## 10. Sources

- `pdfpost-pdf/src/expr.rs` (lexer, parser, precedence, independent local `truthy`, AST depth/nodes,
  builtins, topo sort, eval, computed-spec validation, unit tests for topological order, cycles,
  division by zero, numeric equality)
- `pdfpost-pdf/src/json_path.rs` (`LayeredScope` zero-copy row + root lookup)
- `pdfpost-pdf/src/schema/compile.rs` (`array_item_field_names`, collision checks)
- `pdfpost-pdf/src/schema/mod.rs` (template-definition validation wiring computed into declared
  paths/roots and static result)
- `pdfpost-pdf/src/service.rs` (`CompiledComputed::apply` in the render pipeline)
- `architecture/designs/pdf_template_engine.md` §4
- Verified against the real engine: cycle/collision/target/length rejection and evaluation runs were
  executed; exact numeric outputs are covered by `expr.rs` unit tests.
