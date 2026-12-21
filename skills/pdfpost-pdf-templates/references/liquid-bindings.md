# Controlled Shopify Liquid Bindings Reference

**When to read this:** you are writing or debugging `{{ ... }}` output expressions, `{% ... %}`
control-flow/loop/assign tags, filters, whitespace control, comments, `visible` conditions, table
cell templates, or `render_pdf_batch` `filenameRule` strings — or you hit `invalid_bind_syntax` /
an `undeclared_variable` warning.

PDFPost PDF templates use a **controlled Shopify Liquid subset (Tier 1 + Tier 2)** evaluated purely
in Rust (`pdfpost-pdf/src/bind/`). It has strict tag and filter allowlists, bounded loop steps,
bounded assignments, and byte caps so user data can never escape into Typst source or exhaust memory.
All results are written to `/scene.json` as plain JSON values.

> **Email templates are separate:** email `subject`, `bodyContent`, and email attachment slot
> `filenameRule` strings use simple `{{var}}` / `{{nested.path}}` placeholder interpolation only —
> they do **not** evaluate Liquid tags or filters. See
> [../../pdfpost-email-templates/references/template-json.md](../../pdfpost-email-templates/references/template-json.md).

## 1. Where bindings apply

Any string value in the Scene JSON v2 page tree containing `{{` or `{%` (`contains_template_syntax`)
is evaluated as a Liquid binding after Layer 2 validation and `computed` evaluation:

- Text `content` and `runs[].text`, table `columns[].header`, table `data`, element properties
  (`x`, `y`, `w`, `h`, `size`, `color`, `fill`, `stroke.color`, `src`, `fit`, `visible`,
  `headerStyle.fill`, …), `background.fill`, `background.image.src`, etc.
- **Two object keys are skipped at page level:** `source` (raw Typst source) and `cell` (table cell
  templates). Each `table.columns[].cell` is compiled once per column and evaluated **per row**
  with row scope (see [§8 Row scope](#8-row-scope-table-cells)).
- **`POST /api/v1/render/batch` `filenameRule`** (MCP `render_pdf_batch`) also evaluates via
  `bind_template_string` using the same controlled Shopify Liquid subset (`1..=240` characters,
  e.g. `"CI-{{ invoiceNo | strip | upcase }}.pdf"`).
- `table.data` is bound against the root scope (normally left as a literal variable path such as
  `"items"`).

## 2. Delimiters, whitespace control, and comments

- **Output tag:** `{{ expr | filter1 | filter2: arg }}`
- **Block / statement tag:** `{% tag ... %}`
- **Quote-aware closing scan:** closing `}}` and `%}` are ignored inside single- or double-quoted
  string literals, so `{{ "a}}b" }}` and `{% if true %}%}{% endif %}` parse cleanly.
- **Whitespace control:** `{{- expr -}}` and `{%- tag -%}` (left-only, right-only, or both) strip
  trailing whitespace from the preceding text node and/or leading whitespace from the following text
  node.
- **Block comments:** `{% comment %}...{% endcomment %}` (nesting is supported; unclosed comments
  fail with `invalid_bind_syntax`).
- **Inline comments:** `{% # note about this line %}` (respects `-` whitespace trimming flags).
- **No escaping for `{{` / `{%`:** any unquoted `{{` or `{%` starts a Liquid token. Avoid raw `{{`
  or `{%` in static prose (or emit it via a quoted string literal like `{{ "{{" }}`).

## 3. Literals, paths, and lookup precedence

### 3.1 Literals (7 types)

- Strings: single-quoted `'...'` or double-quoted `"..."`
- Integers: `Int(i64)` (parsed before float when exact, e.g. `0`, `42`, `-7`)
- Floats: `Float(f64)` (finite numbers only, e.g. `3.14`, `-0.5`)
- Booleans: `true`, `false`
- Null: `nil`, `null`
- Emptiness sentinels (for `==`, `!=`, and `case`): `empty`, `blank`

### 3.2 Path addressing

- Dot paths and numeric indices: `consignee.name`, `items.0.desc`
- Bracket indexing: `a['k']`, `a["k"]`, `a[1]`, **negative index** `a[-1]`, and **dynamic index**
  `a[idx]`
- **Virtual properties:** `.size` (string char count, array length, object key count), `.first`
  (array first element), `.last` (array last element)

### 3.3 Syntax restrictions

- **No parentheses `(...)`** in expressions or conditions — parentheses are allowed **only** for
  integer loop ranges `{% for i in (start..end) %}`.
- **Reserved identifiers:** `true`, `false`, `nil`, `null`, `empty`, `blank`, and `forloop` cannot
  be used as `assign` targets or `for` loop variable names.
- All filter arguments are **positional**, except `default`'s optional second argument
  `allow_false: bool`.

### 3.4 Variable resolution precedence (4 layers)

1. Active `{% for %}` loop variables (**innermost loop first**, shadowing outer loops and root)
2. Synthetic `forloop` object (inside `{% for %}` bodies only)
3. Template-level `{% assign %}` locals
4. External `DataScope` (at page level: root variables + `computed.root`; in table cells: `_index`
   → current row / scalar `value` → root)

## 4. Truthiness (three distinct rules), `empty`/`blank`, and operators

> **Critical:** `pdfpost-pdf` has **three distinct truthiness functions**. Do not assume `{% if x %}`
> behaves the same as `visible` pruning or `computed` formulas.

| Value | Liquid `liquid_truthy`<br>(`{% if %}`, `{% unless %}`, `and`/`or`) | Scene `visible_truthy`<br>(`element.visible` pruning) | Computed `expr::truthy`<br>(`computed` `&&`/`\|\|`/`?:`/`!`) |
| --- | :---: | :---: | :---: |
| `null` / `nil` / missing key | `false` | `false` | `false` |
| `false` | `false` | `false` | `false` |
| `0` / `0.0` / `-0.0` | **`true`** | `false` | `false` |
| `""` (empty string) | **`true`** | `false` | `false` |
| `"   \t\n"` (whitespace-only) | **`true`** | `false` | `false` |
| `"false"` (string) | **`true`** | `false` | `false` |
| `[]` (empty array) | **`true`** | `false` | `false` |
| `{}` (empty object) | **`true`** | `false` | `false` |
| Non-empty string (incl. `"0"`), non-zero number, `true`, non-empty array/object | `true` | `true` | `true` |

Because `""` and `0` are **truthy** in Shopify Liquid:
- Guard optional strings with `{% if note != blank %}` (not `{% if note %}`).
- Guard numeric zeroes (e.g. price `0` or discount `0%`) with `{% if discountPct and discountPct != 0 %}`.

### 4.1 `empty` and `blank` equality sentinels

Used only in `==`, `!=` (alias `<>`), and `case`/`when`:

- `empty` equals `""`, `[]`, `{}` (and `empty`/`blank`).
- `blank` equals `null`, `false`, whitespace-only strings, `[]`, `{}` (and `empty`/`blank`).

### 4.2 Operators and precedence

- **Comparisons:** `==`, `!=` (alias `<>`), `<`, `<=`, `>`, `>=` (numeric vs numeric as `f64`,
  string vs string lexicographically; mismatched types return `false`), `contains` (substring for
  strings, deep value equality for arrays).
- **Logical `and` / `or`:** **equal precedence and strictly right-associative** (matching Shopify
  Liquid):
  - `true or false and false` parses as `true or (false and false)` → **`true`**
  - `false and true or true` parses as `false and (true or true)` → **`false`**

## 5. Tier 1 control flow tags

| Tag | Syntax & semantics |
| --- | --- |
| `if` | `{% if cond %}...{% elsif cond2 %}...{% else %}...{% endif %}` (multiple `elsif` and optional `else` supported) |
| `unless` | `{% unless cond %}...{% elsif cond2 %}...{% else %}...{% endunless %}` (enters main branch when `cond` is falsy) |
| `case` | `{% case target %}{% when v1, v2 %}...{% when v3 or v4 %}...{% else %}...{% endcase %}` (`when` accepts comma or `or` lists; only whitespace is allowed between `case` and the first `when`/`else`) |

## 6. Tier 2 locals and bounded loops

| Tag / object | Syntax, semantics, and hard limits |
| --- | --- |
| `assign` | `{% assign name = expr [\| filter1 \| filter2: arg] %}` — `name` cannot be reserved; cumulative limit **`MAX_ASSIGNS = 32`** per evaluation; string value cap `max_bytes` (1 KiB / 512 KiB for image `src`), non-string JSON estimate cap `4 × max_bytes`. |
| `for` | `{% for var in iterable [offset: N] [limit: N] [reversed] %}...{% else %}...{% endfor %}` — `iterable` is an array path or integer range `(start..end)` (`MAX_RANGE_LEN = 100`; `end < start` is empty). Applied in Shopify Liquid order: **`offset` → `limit` → `reversed`**. Empty collection executes optional `{% else %}`. Supports `{% break %}` and `{% continue %}` (invalid outside a loop). Cumulative cross-loop step limit **`MAX_LOOP_STEPS = 500`** (e.g. nested `30 × 30` fails). |
| `forloop` | Available only inside `for` bodies: `index` (1-based), `index0` (0-based), `rindex`, `rindex0`, `first`, `last`, `length`, and `parentloop` for nested loops. |

## 7. Strict tag allowlist

Only these tags are accepted (plus `comment` / `endcomment` / `#` stripped by the lexer):

`if`, `elsif`, `else`, `endif`, `unless`, `endunless`, `case`, `when`, `endcase`, `for`, `endfor`,
`assign`, `break`, `continue`.

All other Liquid tags — including `include`, `render`, `layout`, `section`, `capture`,
`increment`, `decrement`, `cycle`, `tablerow`, `raw`, `liquid`, and `echo` — are rejected at save
time with `422 template_schema_invalid` (`invalid_bind_syntax`).

## 8. All 33 built-in filters

Unknown filters, wrong argument counts, or unexpected named arguments (other than `default`'s
`allow_false`) fail at parse time with `invalid_bind_syntax`.

### 8.1 Default (1)

| Filter | Args | Behavior & bounds |
| --- | --- | --- |
| `default` | `(fallback [, allow_false: bool])` | Returns `fallback` when value is `null`, `""`, `[]`, `{}`, or `false` (unless `allow_false: true`). `0` is **not** replaced. |

### 8.2 String (13)

| Filter | Args | Behavior & bounds |
| --- | --- | --- |
| `upcase` | `0` | Unicode uppercase conversion |
| `downcase` | `0` | Unicode lowercase conversion |
| `capitalize` | `0` | Uppercases first character, lowercases the rest (Unicode-safe) |
| `strip` / `lstrip` / `rstrip` | `0` | Trims both ends / leading / trailing whitespace |
| `replace` | `(from, to)` | Replaces all occurrences with bounded output checking (`max_bytes`); empty `from` returns input unchanged |
| `remove` | `(from)` | Removes all occurrences (bounded by `max_bytes`) |
| `append` / `prepend` | `(str)` | Suffix / prefix concatenation; checks `saturating_add <= max_bytes` |
| `truncate` | `(max_chars [, ellipsis])` | Truncates by Unicode scalar count; default ellipsis `"..."`; checks `max_bytes` |
| `slice` | `(start [, length])` | Slices arrays or strings (Unicode chars); supports negative `start`; omits `length` → single element/char |
| `split` | `(sep)` | Splits string (empty `sep` splits into chars); max **`MAX_SPLIT_ITEMS = 1024`** elements |

### 8.3 Math & Number (10)

| Filter | Args | Behavior & bounds |
| --- | --- | --- |
| `round` | `([digits])` | `digits` clamped `0..=8`, default `0` (returns integer) |
| `floor` / `ceil` | `0` | Rounds down / up (integer when within `i64`) |
| `abs` | `0` | Absolute value (exact `i64` preferred) |
| `plus` / `minus` / `times` | `(n)` | Arithmetic (`i64` overflow promotes to `f64`) |
| `divided_by` | `(n)` | Exact integer division for integers, float division otherwise; **division by zero returns `0`** |
| `modulo` | `(n)` | Integer Euclidean remainder (`rem_euclid`) or float `%`; **modulo by zero returns `0`** |
| `number` | `([decimals])` | **PDFPost custom thousands-separator formatter**: `decimals` clamped `0..=8` (default `0`), half-away-from-zero rounding, `,` grouping; non-numeric values pass through unchanged |

### 8.4 Array (8)

| Filter | Args | Behavior & bounds |
| --- | --- | --- |
| `join` | `([sep])` | Joins with `sep` (default `" "`); checks `max_bytes` incrementally |
| `size` | `0` | String char count / array length / object key count; otherwise `0` |
| `first` / `last` | `0` | First / last element of array or char of string (`null` / `""` when empty) |
| `map` | `(prop)` | Extracts dotted property from each array element (missing → `null`) |
| `compact` | `0` | Removes `null` entries from an array |
| `sort` | `([prop])` | Stable sort by natural order or dotted property (`null` sorts last) |
| `reverse` | `0` | Reverses array or string (Unicode-safe) |

### 8.5 Date (1)

| Filter | Args | Behavior & bounds |
| --- | --- | --- |
| `date` | `(strftime_fmt)` | Formats Unix second timestamps, `"now"` / `"today"` (case-insensitive), RFC 3339, `%Y-%m-%dT%H:%M:%S%.f`, `%Y-%m-%dT%H:%M:%S`, `%Y-%m-%d %H:%M:%S%.f`, `%Y-%m-%d %H:%M:%S`, `%Y-%m-%d` in UTC. Validates strftime items; invalid inputs or formats pass through unchanged with zero panic. Output bounded by `max_bytes`. |

## 9. Display, type preservation, and element pruning

- **Single output tag (`CompiledString::SingleOutput`):** if the entire string is exactly one
  `{{ expr }}` (no surrounding text and no `{% ... %}` tags), the evaluated JSON value keeps its
  native type (`number`, `boolean`, `null`, `array`, `object`, `string`). Use this for
  `visible: "{{ hasItems }}"`, `size: "{{ fontSize }}"`, `src: "{{ logo }}"`, etc.
- **Mixed text or tags (`CompiledString::Template`):** concatenated into a string via `display(v)`:
  - `null` → `""`
  - string → itself
  - boolean → `"true"` / `"false"`
  - number → integer form if exact integer, else shortest decimal (non-finite → `"0"`)
  - array / object → compact JSON text
- **Image `src` byte cap:** `type: "image"` objects and `image` sub-objects (e.g.
  `page.background.image`) allow up to **`MAX_BOUND_IMAGE_STRING_BYTES = 524,288` bytes (512 KiB)**
  for `src`. All other bound strings (including `text.content`) are capped at
  **`MAX_BOUND_STRING_BYTES = 1,024` bytes (1 KiB)**.
- **`visible` pruning:** after binding, any object element inside an array (e.g. `page.elements`,
  `stack.children`) with an explicit `visible` key whose value fails `visible_truthy` is removed
  before layout and asset collection.
- **Empty image pruning:** any `image` element or `background.image` whose post-bind `src` is
  missing, non-string, or empty is removed silently without fetching assets.

## 10. Row scope (table cells)

When rendering rows of a `table` (`table.data` pointing at an array variable), each `columns[].cell`
is precompiled as a `CompiledBindValue` and evaluated per row with `LayeredScope`:

1. `_index`: 1-based row number
2. Current row: object fields + `computed.row` fields (for `itemFields` arrays), or `value` (for
   scalar `itemType` arrays)
3. Root data: validated root variables + `computed.root` outputs

`columns[].header` and `table.data` evaluate at **root scope**, not row scope.

## 11. Static lint and resource limits

Layer 1 static validation (`pdfpost-pdf/src/bind/lint.rs`) runs `lint_bind_string`:

- **Blocking errors (`422 template_schema_invalid`, code `invalid_bind_syntax`):** unclosed
  delimiters/comments, forbidden or unknown tags, unknown filters, bad arity/named arguments,
  parentheses outside `for` ranges, reserved-name assignments, `break`/`continue` outside loops,
  block nesting depth > 8.
- **Non-blocking warnings (`undeclared_variable`):** deduplicated variable paths not found in
  `declared_paths` / `declared_roots` after stripping trailing `.size`/`.first`/`.last`.
- **Lexical scoping:**
  - `assign`: RHS is checked **before** adding the assigned name to `assigned` (catches
    self-references).
  - `for`: loop variable is pushed onto `loop_stack` for the body only and popped immediately after
    `{% endfor %}` (prevents leakage outside the loop).
  - Synthetic names allowed: `_index`, `value`, and `forloop` inside loops.
  - Dynamic bracket subscripts (`tags[idx]`) recursively lint the subscript expression.
  - `table.columns[].cell` runs syntax-only linting (`lint_bind_syntax_only`) so row fields do not
    trigger root undeclared-variable warnings.

| Constant | Limit | Description |
| --- | ---: | --- |
| `MAX_BLOCK_DEPTH` | **`8`** | Maximum nesting depth for `if` / `unless` / `case` / `for` |
| `MAX_LOOP_STEPS` | **`500`** | Cumulative `for` iterations across one template evaluation |
| `MAX_RANGE_LEN` | **`100`** | Maximum length of a single `(start..end)` loop range |
| `MAX_ASSIGNS` | **`32`** | Cumulative `assign` statements per template evaluation |
| `MAX_BOUND_STRING_BYTES` | **`1,024`** (1 KiB) | Non-image bound string / output cap |
| `MAX_BOUND_IMAGE_STRING_BYTES` | **`524,288`** (512 KiB) | Image `src` bound string cap |
| `MAX_SPLIT_ITEMS` | **`1,024`** | Maximum elements returned by `split` |

## 12. Copy-ready examples

```json
{ "type": "text", "content": "Invoice {{ invoiceNo }} · {{ issuedAt | date: '%Y-%m-%d' }}" }
{ "type": "text", "content": "{% if discount != blank and discount != 0 %}Discount: -{{ currency }} {{ discountAmount | number: 2 }}{% endif %}" }
{ "type": "text", "content": "{{ buyer.address | default: 'No address on file' }}", "visible": "{{ buyer.address }}" }
{ "type": "text", "content": "{% assign label = customer | strip | upcase %}{{ label }}" }
{ "type": "text", "content": "{% case currency %}{% when 'USD' %}${% when 'EUR' %}€{% else %}{{ currency }} {% endcase %}{{ total | number: 2 }}" }
{ "type": "text", "content": "{% unless hideBanner %}VIP{% else %}STANDARD{% endunless %}" }
{ "type": "text", "content": "{% for t in tags %}{{ forloop.index }}. {{ t }}{% unless forloop.last %} · {% endunless %}{% endfor %}" }
{ "type": "image", "src": "{{ logo }}", "w": 24, "h": 12, "fit": "contain" }
{ "header": "No.", "width": "auto", "align": "center", "cell": "{{ _index }}" }
{ "header": "SKU", "width": "1fr", "cell": "{{ sku | default: '-' }}" }
{ "header": "Discount", "width": "0.9fr", "cell": "{% if discountPct and discountPct != 0 %}{{ discountPct | number: 0 }}%{% endif %}" }
```

## 13. Common mistakes

| Mistake | Result | Fix |
| --- | --- | --- |
| `{% if optionalText %}...{% endif %}` with `""` | Branch **executes** (`""` is truthy in Liquid) | Use `{% if optionalText != blank %}` |
| `{% if price %}...{% else %}FREE{% endif %}` with `0` | Branch **executes** (`0` is truthy in Liquid) | Use `{% if price and price != 0 %}` |
| Using `and` / `or` expecting `and` to bind tighter | Wrong branch (`and` and `or` are equal-precedence, right-associative) | Split into nested `{% if %}` / `{% elsif %}` or a `computed` boolean |
| Using parentheses `{% if (a or b) and c %}` | `invalid_bind_syntax` | Flatten with nested `{% if %}` or move to `computed` |
| Using `include`, `render`, `capture`, `raw`, `liquid`, or `echo` | `invalid_bind_syntax` | Stay within the strict allowlist in §7 |
| Using filter names `upper`, `lower`, or `trim` | `invalid_bind_syntax` | Use `upcase`, `downcase`, `strip` |
| Passing `0` to `default: 'N/A'` | Outputs `0` (not replaced) | `default` replaces only `null`, `false` (unless `allow_false: true`), `""`, `[]`, `{}` |
| Combining huge variables into one string > 1 KiB | `500 render_failed` (exceeds 1,024 bytes) | Split into separate `text` elements (each bound string is capped independently) |
| Assigning or looping over `forloop`, `empty`, `blank`, `true`, `false`, `nil`, `null` | `invalid_bind_syntax` | Pick a non-reserved variable name |
| Nested loops exceeding 500 total iterations | `500 render_failed` | Bound arrays with `limit:` or `maxItems`, or aggregate in `computed` |
| Putting `{{ _index }}` in `header`, `data`, or page-level text | Resolves to empty (no warning) | Use `_index` only inside `table.columns[].cell` |
| `visible: "{{ count }}"` where `count` is `"0"` (string) | **Kept** (`visible_truthy("0")` is true) | Pass a number/boolean or compare in `computed` |

## 14. Sources

- `pdfpost-pdf/src/bind/mod.rs` (entry points, `contains_template_syntax`, `CompiledBindValue`, `visible_truthy`, `display`, 1 KiB / 512 KiB caps)
- `pdfpost-pdf/src/bind/lexer.rs` (quote-aware scanning, whitespace trimming, nested/inline comments)
- `pdfpost-pdf/src/bind/parser.rs` (expression grammar, right-associative `and`/`or`, Tier 1/2 tags, strict allowlist)
- `pdfpost-pdf/src/bind/filters.rs` (33 built-in filters, `MAX_SPLIT_ITEMS`, bounded string/date helpers)
- `pdfpost-pdf/src/bind/eval.rs` (`liquid_truthy`, `empty`/`blank`, 4-layer resolution, `MAX_LOOP_STEPS`, `MAX_RANGE_LEN`, `MAX_ASSIGNS`)
- `pdfpost-pdf/src/bind/lint.rs` (lexical-scope `lint_bind_string`, `lint_bind_syntax_only`)
- `pdfpost-pdf/src/bind/tests.rs` (unit tests for Tier 1 + Tier 2, all 33 filters, limits, and errors)
- `pdfpost-pdf/src/json_path.rs` (`LayeredScope`, row/root lookup precedence, `_index`)
- `pdfpost-pdf/src/scene/resolve.rs` (`prune_elements`, table cell compilation)
- `pdfpost-pdf/src/schema/{mod,static_check}.rs` (`declared_paths`/`declared_roots`, lint wiring)
- `architecture/designs/pdf_template_engine.md` §5
