# Stdlib effects and complexity

**Type:** guide | **Owner:** [WP-143](../setu-plan/07-engineering/workpackages/WP-143.md) | **Status:** the standard library is planned, not implemented | **Sources:** the plan's stdlib pages (`docs/setu-plan/03-stdlib/`)

> Which effect set each standard library module declares and what the plan says each operation
> costs. **The standard library is not implemented yet** — no module in this guide exists in the
> compiler today. This guide documents the contract the plan states, not shipped behaviour.

## Status of the standard library

The Setu compiler (`src/`) exists; the standard library does not. The plan defines 63 modules under `docs/setu-plan/03-stdlib/`, each as a specification page with a *Cost and effects* table. Nothing in `src/` implements any of them, so every module below carries the status **planned**.

What does exist is the effect model the stdlib contract is written against: the effect checker (`src/effects/check.ts`, PASS-013, WP-033) and the effect set model (`src/effects/effects.ts`), which know the seven standard effects and the `effect[...]` clause on a function (GRAM-008). A module's effect set below is the set its functions must declare once it is implemented.

## How to read the tables

- **Status** — `planned` (specified in the plan, not implemented) or `implemented` (in `src/`). Today every row is `planned`.
- **Effect set** — quoted from the module's *Cost and effects* table. `none` means the module is pure: no function in it may declare an effect.
- **Complexity note** — the plan's `Complexity` row, quoted verbatim. The plan states one note per module, not per function.
- **Function rows** — the module's *Key API* list. The plan states an effect set per module, so a function row repeats its module's set; it does not claim the plan states one per function. Where the plan's complexity note names the function, the row quotes that clause; otherwise it reads "not stated in the plan".

## The seven standard effects

The effect checker's standard set is fixed: `io`, `net`, `fs`, `db`, `time`, `random`, `async` (`STANDARD_EFFECTS` in `src/effects/effects.ts`). Each has a language reference page.

| Effect | Reference page | What it covers (from the page) | Modules that declare it |
|---|---|---|---|
| `io` | [IO effect](../setu-plan/01-language/reference/io-effect.md) | io covers console and file descriptor access. Every function that prints declares io. | [std.io](../setu-plan/03-stdlib/io.md), [std.os](../setu-plan/03-stdlib/os.md), [std.log](../setu-plan/03-stdlib/log.md), [std.metrics](../setu-plan/03-stdlib/metrics.md), [std.trace](../setu-plan/03-stdlib/trace.md), [std.test](../setu-plan/03-stdlib/test.md), [std.cli](../setu-plan/03-stdlib/cli.md) |
| `net` | [Network effect](../setu-plan/01-language/reference/network-effect.md) | net covers all socket access. A function without net cannot open a connection, by construction. | [std.net](../setu-plan/03-stdlib/net.md), [std.http](../setu-plan/03-stdlib/http.md), [std.ws](../setu-plan/03-stdlib/ws.md), [std.postgres](../setu-plan/03-stdlib/postgres.md), [std.redis](../setu-plan/03-stdlib/redis.md), [std.llm](../setu-plan/03-stdlib/llm.md) |
| `fs` | [Filesystem effect](../setu-plan/01-language/reference/fs-effect.md) | fs covers reading and writing files. Paths are checked against the sandbox root at runtime. | [std.csv](../setu-plan/03-stdlib/csv.md), [std.fs](../setu-plan/03-stdlib/fs.md), [std.sqlite](../setu-plan/03-stdlib/sqlite.md), [std.memory](../setu-plan/03-stdlib/memory.md) |
| `db` | [Database effect](../setu-plan/01-language/reference/db-effect.md) | db covers database access through a declared connection. The connection type is a parameter. | [std.db](../setu-plan/03-stdlib/db.md), [std.sqlite](../setu-plan/03-stdlib/sqlite.md), [std.postgres](../setu-plan/03-stdlib/postgres.md) |
| `time` | [Time effect](../setu-plan/01-language/reference/time-effect.md) | time covers the wall clock and timers. Tests supply a virtual clock. | [std.datetime](../setu-plan/03-stdlib/datetime.md), [std.time](../setu-plan/03-stdlib/time.md) |
| `random` | [Randomness effect](../setu-plan/01-language/reference/random-effect.md) | random covers random number generation. Tests replace it with a seeded handler. | [std.uuid](../setu-plan/03-stdlib/uuid.md), [std.crypto](../setu-plan/03-stdlib/crypto.md), [std.rand](../setu-plan/03-stdlib/rand.md), [std.prop](../setu-plan/03-stdlib/prop.md) |
| `async` | [Async effect](../setu-plan/01-language/reference/async-effect.md) | async marks a function that may suspend. It is inferred from await and may be declared explicitly. | [std.http](../setu-plan/03-stdlib/http.md), [std.ws](../setu-plan/03-stdlib/ws.md), [std.db](../setu-plan/03-stdlib/db.md), [std.postgres](../setu-plan/03-stdlib/postgres.md), [std.redis](../setu-plan/03-stdlib/redis.md), [std.async](../setu-plan/03-stdlib/async.md), [std.llm](../setu-plan/03-stdlib/llm.md), [std.memory](../setu-plan/03-stdlib/memory.md), [std.eval](../setu-plan/03-stdlib/eval.md) |

## Modules

All 63 modules the plan lists in [the stdlib index](../setu-plan/03-stdlib/INDEX.md), in that order.

| Module | Status | Effect set | Error type | Complexity note (plan) |
|---|---|---|---|---|
| [std.core](../setu-plan/03-stdlib/core.md) | planned | `none` | `none` | All operations are O(1) except Display and Eq on collections. |
| [std.collections](../setu-plan/03-stdlib/collections.md) | planned | `none` | `none` | list push is amortised O(1); map get is O(1) average, O(n) worst. |
| [std.string](../setu-plan/03-stdlib/string.md) | planned | `none` | `ParseError` | split and replace allocate; slicing is O(1) on the slice view. |
| [std.text](../setu-plan/03-stdlib/text.md) | planned | `none` | `none` | Segmentation is O(n) and allocates a grapheme list. |
| [std.math](../setu-plan/03-stdlib/math.md) | planned | `none` | `none` | All functions are O(1); statistics helpers are O(n). |
| [std.num](../setu-plan/03-stdlib/num.md) | planned | `none` | `ParseError` | parse_* is O(n) in the digit count; decimal arithmetic is exact. |
| [std.money](../setu-plan/03-stdlib/money.md) | planned | `none` | `CurrencyMismatch` | add and mul are O(1) over decimal; format is O(1). |
| [std.json](../setu-plan/03-stdlib/json.md) | planned | `none` | `JsonError` | parse is O(n); stringify is O(n) and allocates the output buffer. |
| [std.toml](../setu-plan/03-stdlib/toml.md) | planned | `none` | `TomlError` | parse is O(n); unknown keys are an error, not a warning. |
| [std.yaml](../setu-plan/03-stdlib/yaml.md) | planned | `none` | `YamlError` | Anchors are resolved on read and not preserved on write. |
| [std.csv](../setu-plan/03-stdlib/csv.md) | planned | `fs` | `CsvError` | Streaming reader is O(1) per row; read_all is O(n) memory. |
| [std.regex](../setu-plan/03-stdlib/regex.md) | planned | `none` | `RegexError` | A literal pattern is compiled at compile time; matching is the engine's cost. |
| [std.datetime](../setu-plan/03-stdlib/datetime.md) | planned | `time` | `DateError` | All arithmetic is O(1); time zone lookup is O(1) after load. |
| [std.uuid](../setu-plan/03-stdlib/uuid.md) | planned | `random` | `ParseError` | v4 and v7 generation are O(1). |
| [std.crypto](../setu-plan/03-stdlib/crypto.md) | planned | `random` | `CryptoError` | Hashing is O(n) in the input; sign and verify are O(n). |
| [std.encoding](../setu-plan/03-stdlib/encoding.md) | planned | `none` | `DecodeError` | All codecs are O(n) in the input length. |
| [std.fs](../setu-plan/03-stdlib/fs.md) | planned | `fs` | `IoError` | read is O(n) in the file size; list is O(n) in the entry count. |
| [std.path](../setu-plan/03-stdlib/path.md) | planned | `none` | `PathError` | join and normalize are O(n) in the path length. |
| [std.io](../setu-plan/03-stdlib/io.md) | planned | `io` | `IoError` | Buffered reader is O(1) per read; copy is O(n). |
| [std.os](../setu-plan/03-stdlib/os.md) | planned | `io, os` | `OsError` | args and env are O(n) in the count; exit never returns. |
| [std.process](../setu-plan/03-stdlib/process.md) | planned | `process` | `ProcessError` | spawn is O(1); wait blocks until the child exits. |
| [std.net](../setu-plan/03-stdlib/net.md) | planned | `net` | `NetError` | connect is O(1) plus the network; resolve is O(1) after cache. |
| [std.http](../setu-plan/03-stdlib/http.md) | planned | `net, async` | `HttpError` | A request is O(body size); the server is O(1) per connection. |
| [std.url](../setu-plan/03-stdlib/url.md) | planned | `none` | `UrlError` | parse and build are O(n) in the URL length. |
| [std.ws](../setu-plan/03-stdlib/ws.md) | planned | `net, async` | `WsError` | send and recv are O(frame size). |
| [std.db](../setu-plan/03-stdlib/db.md) | planned | `db, async` | `DbError` | query is O(rows); exec is O(1) plus the write. |
| [std.sql](../setu-plan/03-stdlib/sql.md) | planned | `none` | `SqlError` | Building a statement is O(n) in the number of clauses. |
| [std.sqlite](../setu-plan/03-stdlib/sqlite.md) | planned | `db, fs` | `SqliteError` | open is O(1); query is O(rows); migrate is O(migrations). |
| [std.postgres](../setu-plan/03-stdlib/postgres.md) | planned | `db, net, async` | `PgError` | Pool checkout is O(1) when a connection is idle. |
| [std.redis](../setu-plan/03-stdlib/redis.md) | planned | `net, async` | `RedisError` | Every command is one round trip; pipelining is O(n) in the batch. |
| [std.cache](../setu-plan/03-stdlib/cache.md) | planned | `none` | `none` | get is O(1); get_or_insert is O(1) plus the loader. |
| [std.log](../setu-plan/03-stdlib/log.md) | planned | `io` | `none` | info and error are O(1) plus the sink write. |
| [std.metrics](../setu-plan/03-stdlib/metrics.md) | planned | `io` | `none` | counter and gauge are O(1); histogram observe is O(1). |
| [std.trace](../setu-plan/03-stdlib/trace.md) | planned | `io` | `none` | span is O(1); record is O(1) plus the sink. |
| [std.error](../setu-plan/03-stdlib/error.md) | planned | `none` | `none` | to_text is O(n) in the error chain length. |
| [std.iter](../setu-plan/03-stdlib/iter.md) | planned | `none` | `none` | Adapters are lazy; each terminal call is O(n). |
| [std.sort](../setu-plan/03-stdlib/sort.md) | planned | `none` | `none` | sort is O(n log n) and stable; binary_search is O(log n). |
| [std.hash](../setu-plan/03-stdlib/hash.md) | planned | `none` | `none` | hash_bytes is O(n) in the input length. |
| [std.fmt](../setu-plan/03-stdlib/fmt.md) | planned | `none` | `FormatError` | format is O(n) in the argument count and text length. |
| [std.rand](../setu-plan/03-stdlib/rand.md) | planned | `random` | `none` | int and float are O(1); shuffle is O(n). |
| [std.time](../setu-plan/03-stdlib/time.md) | planned | `time` | `none` | sleep suspends; now is O(1); the virtual clock is O(1). |
| [std.sync](../setu-plan/03-stdlib/sync.md) | planned | `none` | `LockError` | lock is O(1) uncontended; channel send blocks when full. |
| [std.async](../setu-plan/03-stdlib/async.md) | planned | `async` | `Cancelled` | await is O(1) plus the awaited work; timeout is O(1). |
| [std.serde](../setu-plan/03-stdlib/serde.md) | planned | `none` | `SerdeError` | Serialising is O(n) in the value size. |
| [std.test](../setu-plan/03-stdlib/test.md) | planned | `io` | `TestFailure` | @test discovery is O(n) in the test count. |
| [std.prop](../setu-plan/03-stdlib/prop.md) | planned | `random` | `PropFailure` | for_all runs the requested count; shrinking is O(log n) steps. |
| [std.mock](../setu-plan/03-stdlib/mock.md) | planned | `none` | `none` | Every handler records its calls: O(n) in the call count. |
| [std.ffi](../setu-plan/03-stdlib/ffi.md) | planned | `none` | `FfiError` | Marshalling is O(n) in the value size. |
| [std.wasm](../setu-plan/03-stdlib/wasm.md) | planned | `none` | `WasmError` | memory copy is O(n) in the byte count. |
| [std.js](../setu-plan/03-stdlib/js.md) | planned | `none` | `JsError` | eval_js is O(n) in the snippet; JsValue access is O(1). |
| [std.py](../setu-plan/03-stdlib/py.md) | planned | `none` | `PyError` | import_py is O(1) after the module is loaded. |
| [std.java](../setu-plan/03-stdlib/java.md) | planned | `none` | `JavaError` | class_for is O(1) after the class is loaded. |
| [std.agent](../setu-plan/03-stdlib/agent.md) | planned | `none` | `AgentError` | A task step is O(1) plus the step's own cost. |
| [std.llm](../setu-plan/03-stdlib/llm.md) | planned | `net, async` | `ModelError` | One call is O(1) plus the model latency and tokens. |
| [std.prompt](../setu-plan/03-stdlib/prompt.md) | planned | `none` | `PromptError` | render is O(n) in the template size. |
| [std.context](../setu-plan/03-stdlib/context.md) | planned | `none` | `ContextError` | hash is O(n) in the pack size; trim is O(n log n) in the item count. |
| [std.memory](../setu-plan/03-stdlib/memory.md) | planned | `fs, async` | `StoreError` | remember is O(1) plus the write; search is O(n) in the store. |
| [std.eval](../setu-plan/03-stdlib/eval.md) | planned | `async` | `EvalError` | run_eval is O(n) in the dataset size. |
| [std.policy](../setu-plan/03-stdlib/policy.md) | planned | `none` | `PolicyError` | check is O(n) in the rule count. |
| [std.diff](../setu-plan/03-stdlib/diff.md) | planned | `none` | `DiffError` | diff is O(n) in the text size; the AST diff is O(nodes). |
| [std.glob](../setu-plan/03-stdlib/glob.md) | planned | `none` | `GlobError` | match is O(n) in the path length; walk is O(files). |
| [std.semver](../setu-plan/03-stdlib/semver.md) | planned | `none` | `SemverError` | parse and satisfies are O(n) in the version length. |
| [std.cli](../setu-plan/03-stdlib/cli.md) | planned | `io` | `CliError` | parse_args is O(n) in the argument count. |

## Functions

The 264 names in the modules' *Key API* lists. The effect set is the module's; the complexity note is the plan's clause for that name where the plan states one.

| Module | Function | Status | Effect set | Complexity note (plan) |
|---|---|---|---|---|
| std.core | `Option` | planned | `none` | not stated in the plan |
| std.core | `Result` | planned | `none` | not stated in the plan |
| std.core | `Iterable` | planned | `none` | not stated in the plan |
| std.core | `Display` | planned | `none` | All operations are O(1) except Display and Eq on collections. |
| std.core | `Eq` | planned | `none` | All operations are O(1) except Display and Eq on collections. |
| std.core | `Ord` | planned | `none` | not stated in the plan |
| std.core | `Ordering` | planned | `none` | not stated in the plan |
| std.collections | `list` | planned | `none` | list push is amortised O(1) |
| std.collections | `map` | planned | `none` | map get is O(1) average, O(n) worst. |
| std.collections | `set` | planned | `none` | not stated in the plan |
| std.collections | `queue` | planned | `none` | not stated in the plan |
| std.collections | `deque` | planned | `none` | not stated in the plan |
| std.string | `split` | planned | `none` | split and replace allocate |
| std.string | `join` | planned | `none` | not stated in the plan |
| std.string | `trim` | planned | `none` | not stated in the plan |
| std.string | `replace` | planned | `none` | split and replace allocate |
| std.string | `find` | planned | `none` | not stated in the plan |
| std.string | `format` | planned | `none` | not stated in the plan |
| std.text | `graphemes` | planned | `none` | not stated in the plan |
| std.text | `words` | planned | `none` | not stated in the plan |
| std.text | `sentences` | planned | `none` | not stated in the plan |
| std.text | `normalize` | planned | `none` | not stated in the plan |
| std.math | `abs` | planned | `none` | not stated in the plan |
| std.math | `min` | planned | `none` | not stated in the plan |
| std.math | `max` | planned | `none` | not stated in the plan |
| std.math | `floor` | planned | `none` | not stated in the plan |
| std.math | `ceil` | planned | `none` | not stated in the plan |
| std.math | `round` | planned | `none` | not stated in the plan |
| std.math | `mean` | planned | `none` | not stated in the plan |
| std.math | `median` | planned | `none` | not stated in the plan |
| std.num | `Int` | planned | `none` | not stated in the plan |
| std.num | `Float` | planned | `none` | not stated in the plan |
| std.num | `Decimal` | planned | `none` | not stated in the plan |
| std.num | `parse_int` | planned | `none` | parse_* is O(n) in the digit count |
| std.num | `parse_float` | planned | `none` | parse_* is O(n) in the digit count |
| std.money | `Amount` | planned | `none` | not stated in the plan |
| std.money | `Currency` | planned | `none` | not stated in the plan |
| std.money | `add` | planned | `none` | add and mul are O(1) over decimal |
| std.money | `mul` | planned | `none` | add and mul are O(1) over decimal |
| std.money | `format` | planned | `none` | format is O(1). |
| std.json | `parse` | planned | `none` | parse is O(n) |
| std.json | `stringify` | planned | `none` | stringify is O(n) and allocates the output buffer. |
| std.json | `to[T]` | planned | `none` | not stated in the plan |
| std.json | `from[T]` | planned | `none` | not stated in the plan |
| std.toml | `parse` | planned | `none` | parse is O(n) |
| std.toml | `stringify` | planned | `none` | not stated in the plan |
| std.yaml | `parse` | planned | `none` | not stated in the plan |
| std.yaml | `stringify` | planned | `none` | not stated in the plan |
| std.csv | `Reader` | planned | `fs` | Streaming reader is O(1) per row |
| std.csv | `Writer` | planned | `fs` | not stated in the plan |
| std.csv | `read_all` | planned | `fs` | read_all is O(n) memory. |
| std.regex | `Regex` | planned | `none` | not stated in the plan |
| std.regex | `match` | planned | `none` | not stated in the plan |
| std.regex | `find_all` | planned | `none` | not stated in the plan |
| std.regex | `replace` | planned | `none` | not stated in the plan |
| std.datetime | `Instant` | planned | `time` | not stated in the plan |
| std.datetime | `Duration` | planned | `time` | not stated in the plan |
| std.datetime | `Date` | planned | `time` | not stated in the plan |
| std.datetime | `TimeZone` | planned | `time` | time zone lookup is O(1) after load. |
| std.uuid | `new_v4` | planned | `random` | v4 and v7 generation are O(1). |
| std.uuid | `new_v7` | planned | `random` | v4 and v7 generation are O(1). |
| std.uuid | `parse` | planned | `random` | not stated in the plan |
| std.crypto | `sha256` | planned | `random` | not stated in the plan |
| std.crypto | `hmac` | planned | `random` | not stated in the plan |
| std.crypto | `sign` | planned | `random` | sign and verify are O(n). |
| std.crypto | `verify` | planned | `random` | sign and verify are O(n). |
| std.crypto | `random_bytes` | planned | `random` | not stated in the plan |
| std.encoding | `base64` | planned | `none` | not stated in the plan |
| std.encoding | `hex` | planned | `none` | not stated in the plan |
| std.encoding | `url_encode` | planned | `none` | not stated in the plan |
| std.encoding | `percent_decode` | planned | `none` | not stated in the plan |
| std.fs | `read` | planned | `fs` | read is O(n) in the file size |
| std.fs | `write` | planned | `fs` | not stated in the plan |
| std.fs | `append` | planned | `fs` | not stated in the plan |
| std.fs | `list` | planned | `fs` | list is O(n) in the entry count. |
| std.fs | `remove` | planned | `fs` | not stated in the plan |
| std.fs | `stat` | planned | `fs` | not stated in the plan |
| std.fs | `exists` | planned | `fs` | not stated in the plan |
| std.path | `Path` | planned | `none` | not stated in the plan |
| std.path | `join` | planned | `none` | join and normalize are O(n) in the path length. |
| std.path | `parent` | planned | `none` | not stated in the plan |
| std.path | `name` | planned | `none` | not stated in the plan |
| std.path | `extension` | planned | `none` | not stated in the plan |
| std.path | `normalize` | planned | `none` | join and normalize are O(n) in the path length. |
| std.io | `Reader` | planned | `io` | not stated in the plan |
| std.io | `Writer` | planned | `io` | not stated in the plan |
| std.io | `BufferedReader` | planned | `io` | Buffered reader is O(1) per read |
| std.io | `copy` | planned | `io` | copy is O(n). |
| std.os | `args` | planned | `io, os` | args and env are O(n) in the count |
| std.os | `env` | planned | `io, os` | args and env are O(n) in the count |
| std.os | `exit` | planned | `io, os` | exit never returns. |
| std.os | `cwd` | planned | `io, os` | not stated in the plan |
| std.os | `platform` | planned | `io, os` | not stated in the plan |
| std.process | `Command` | planned | `process` | not stated in the plan |
| std.process | `spawn` | planned | `process` | spawn is O(1) |
| std.process | `wait` | planned | `process` | wait blocks until the child exits. |
| std.process | `stdout` | planned | `process` | not stated in the plan |
| std.process | `stderr` | planned | `process` | not stated in the plan |
| std.net | `TcpStream` | planned | `net` | not stated in the plan |
| std.net | `TcpListener` | planned | `net` | not stated in the plan |
| std.net | `resolve` | planned | `net` | resolve is O(1) after cache. |
| std.http | `Client` | planned | `net, async` | not stated in the plan |
| std.http | `get` | planned | `net, async` | not stated in the plan |
| std.http | `post` | planned | `net, async` | not stated in the plan |
| std.http | `Request` | planned | `net, async` | not stated in the plan |
| std.http | `Response` | planned | `net, async` | not stated in the plan |
| std.http | `Server` | planned | `net, async` | the server is O(1) per connection. |
| std.url | `Url` | planned | `none` | not stated in the plan |
| std.url | `parse` | planned | `none` | parse and build are O(n) in the URL length. |
| std.url | `query` | planned | `none` | not stated in the plan |
| std.url | `join` | planned | `none` | not stated in the plan |
| std.ws | `connect` | planned | `net, async` | not stated in the plan |
| std.ws | `listen` | planned | `net, async` | not stated in the plan |
| std.ws | `send` | planned | `net, async` | send and recv are O(frame size). |
| std.ws | `recv` | planned | `net, async` | send and recv are O(frame size). |
| std.db | `Conn` | planned | `db, async` | not stated in the plan |
| std.db | `query` | planned | `db, async` | query is O(rows) |
| std.db | `exec` | planned | `db, async` | exec is O(1) plus the write. |
| std.db | `Transaction` | planned | `db, async` | not stated in the plan |
| std.sql | `select` | planned | `none` | not stated in the plan |
| std.sql | `insert` | planned | `none` | not stated in the plan |
| std.sql | `update` | planned | `none` | not stated in the plan |
| std.sql | `delete` | planned | `none` | not stated in the plan |
| std.sql | `schema` | planned | `none` | not stated in the plan |
| std.sqlite | `open` | planned | `db, fs` | open is O(1) |
| std.sqlite | `query` | planned | `db, fs` | query is O(rows) |
| std.sqlite | `exec` | planned | `db, fs` | not stated in the plan |
| std.sqlite | `migrate` | planned | `db, fs` | migrate is O(migrations). |
| std.postgres | `connect` | planned | `db, net, async` | not stated in the plan |
| std.postgres | `pool` | planned | `db, net, async` | Pool checkout is O(1) when a connection is idle. |
| std.postgres | `query` | planned | `db, net, async` | not stated in the plan |
| std.postgres | `copy` | planned | `db, net, async` | not stated in the plan |
| std.redis | `Client` | planned | `net, async` | not stated in the plan |
| std.redis | `get` | planned | `net, async` | not stated in the plan |
| std.redis | `set` | planned | `net, async` | not stated in the plan |
| std.redis | `del` | planned | `net, async` | not stated in the plan |
| std.redis | `publish` | planned | `net, async` | not stated in the plan |
| std.redis | `subscribe` | planned | `net, async` | not stated in the plan |
| std.cache | `Cache` | planned | `none` | not stated in the plan |
| std.cache | `get_or_insert` | planned | `none` | get_or_insert is O(1) plus the loader. |
| std.cache | `invalidate` | planned | `none` | not stated in the plan |
| std.cache | `stats` | planned | `none` | not stated in the plan |
| std.log | `Logger` | planned | `io` | not stated in the plan |
| std.log | `info` | planned | `io` | info and error are O(1) plus the sink write. |
| std.log | `warn` | planned | `io` | not stated in the plan |
| std.log | `error` | planned | `io` | info and error are O(1) plus the sink write. |
| std.log | `with_fields` | planned | `io` | not stated in the plan |
| std.metrics | `counter` | planned | `io` | counter and gauge are O(1) |
| std.metrics | `gauge` | planned | `io` | counter and gauge are O(1) |
| std.metrics | `histogram` | planned | `io` | histogram observe is O(1). |
| std.metrics | `expose` | planned | `io` | not stated in the plan |
| std.trace | `span` | planned | `io` | span is O(1) |
| std.trace | `TraceId` | planned | `io` | not stated in the plan |
| std.trace | `current` | planned | `io` | not stated in the plan |
| std.trace | `record` | planned | `io` | record is O(1) plus the sink. |
| std.error | `AppError` | planned | `none` | not stated in the plan |
| std.error | `From` | planned | `none` | not stated in the plan |
| std.error | `to_text` | planned | `none` | to_text is O(n) in the error chain length. |
| std.error | `chain` | planned | `none` | not stated in the plan |
| std.iter | `map` | planned | `none` | not stated in the plan |
| std.iter | `filter` | planned | `none` | not stated in the plan |
| std.iter | `fold` | planned | `none` | not stated in the plan |
| std.iter | `zip` | planned | `none` | not stated in the plan |
| std.iter | `enumerate` | planned | `none` | not stated in the plan |
| std.iter | `take` | planned | `none` | not stated in the plan |
| std.iter | `skip` | planned | `none` | not stated in the plan |
| std.sort | `sort` | planned | `none` | sort is O(n log n) and stable |
| std.sort | `sort_by` | planned | `none` | not stated in the plan |
| std.sort | `binary_search` | planned | `none` | binary_search is O(log n). |
| std.sort | `is_sorted` | planned | `none` | not stated in the plan |
| std.hash | `Hash` | planned | `none` | not stated in the plan |
| std.hash | `hash_bytes` | planned | `none` | hash_bytes is O(n) in the input length. |
| std.hash | `default_hash` | planned | `none` | not stated in the plan |
| std.fmt | `format` | planned | `none` | format is O(n) in the argument count and text length. |
| std.fmt | `pad` | planned | `none` | not stated in the plan |
| std.fmt | `join` | planned | `none` | not stated in the plan |
| std.fmt | `number` | planned | `none` | not stated in the plan |
| std.rand | `int` | planned | `random` | int and float are O(1) |
| std.rand | `float` | planned | `random` | int and float are O(1) |
| std.rand | `choice` | planned | `random` | not stated in the plan |
| std.rand | `shuffle` | planned | `random` | shuffle is O(n). |
| std.time | `sleep` | planned | `time` | sleep suspends |
| std.time | `now` | planned | `time` | now is O(1) |
| std.time | `timer` | planned | `time` | not stated in the plan |
| std.time | `VirtualClock` | planned | `time` | the virtual clock is O(1) |
| std.sync | `Mutex` | planned | `none` | not stated in the plan |
| std.sync | `channel` | planned | `none` | channel send blocks when full. |
| std.sync | `atomic` | planned | `none` | not stated in the plan |
| std.sync | `Once` | planned | `none` | not stated in the plan |
| std.sync | `Barrier` | planned | `none` | not stated in the plan |
| std.async | `Future` | planned | `async` | not stated in the plan |
| std.async | `TaskGroup` | planned | `async` | not stated in the plan |
| std.async | `timeout` | planned | `async` | timeout is O(1). |
| std.async | `CancelToken` | planned | `async` | not stated in the plan |
| std.serde | `Serialize` | planned | `none` | not stated in the plan |
| std.serde | `Deserialize` | planned | `none` | not stated in the plan |
| std.serde | `@derive` | planned | `none` | not stated in the plan |
| std.test | `@test` | planned | `io` | @test discovery is O(n) in the test count. |
| std.test | `assert_eq` | planned | `io` | not stated in the plan |
| std.test | `fixture` | planned | `io` | not stated in the plan |
| std.test | `mock` | planned | `io` | not stated in the plan |
| std.prop | `for_all` | planned | `random` | for_all runs the requested count |
| std.prop | `gen` | planned | `random` | not stated in the plan |
| std.prop | `shrink` | planned | `random` | not stated in the plan |
| std.prop | `seed` | planned | `random` | not stated in the plan |
| std.mock | `FakeNet` | planned | `none` | not stated in the plan |
| std.mock | `FakeFs` | planned | `none` | not stated in the plan |
| std.mock | `FakeClock` | planned | `none` | not stated in the plan |
| std.mock | `FakeDb` | planned | `none` | not stated in the plan |
| std.ffi | `c_string` | planned | `none` | not stated in the plan |
| std.ffi | `foreign` | planned | `none` | not stated in the plan |
| std.ffi | `unsafe` | planned | `none` | not stated in the plan |
| std.wasm | `export` | planned | `none` | not stated in the plan |
| std.wasm | `import` | planned | `none` | not stated in the plan |
| std.wasm | `memory` | planned | `none` | memory copy is O(n) in the byte count. |
| std.wasm | `MemoryView` | planned | `none` | not stated in the plan |
| std.js | `eval_js` | planned | `none` | eval_js is O(n) in the snippet |
| std.js | `JsValue` | planned | `none` | JsValue access is O(1). |
| std.js | `import_js` | planned | `none` | not stated in the plan |
| std.py | `import_py` | planned | `none` | import_py is O(1) after the module is loaded. |
| std.py | `PyObject` | planned | `none` | not stated in the plan |
| std.java | `JavaObject` | planned | `none` | not stated in the plan |
| std.java | `class_for` | planned | `none` | class_for is O(1) after the class is loaded. |
| std.agent | `Task` | planned | `none` | not stated in the plan |
| std.agent | `Budget` | planned | `none` | not stated in the plan |
| std.agent | `Context` | planned | `none` | not stated in the plan |
| std.agent | `Handoff` | planned | `none` | not stated in the plan |
| std.agent | `Tool` | planned | `none` | not stated in the plan |
| std.llm | `call` | planned | `net, async` | One call is O(1) plus the model latency and tokens. |
| std.llm | `validate` | planned | `net, async` | not stated in the plan |
| std.llm | `repair` | planned | `net, async` | not stated in the plan |
| std.llm | `cost` | planned | `net, async` | not stated in the plan |
| std.prompt | `render` | planned | `none` | render is O(n) in the template size. |
| std.prompt | `Template` | planned | `none` | not stated in the plan |
| std.prompt | `escape` | planned | `none` | not stated in the plan |
| std.context | `Pack` | planned | `none` | not stated in the plan |
| std.context | `hash` | planned | `none` | hash is O(n) in the pack size |
| std.context | `trim` | planned | `none` | trim is O(n log n) in the item count. |
| std.context | `rank` | planned | `none` | not stated in the plan |
| std.memory | `Store` | planned | `fs, async` | not stated in the plan |
| std.memory | `remember` | planned | `fs, async` | remember is O(1) plus the write |
| std.memory | `recall` | planned | `fs, async` | not stated in the plan |
| std.memory | `search` | planned | `fs, async` | search is O(n) in the store. |
| std.eval | `Scorer` | planned | `async` | not stated in the plan |
| std.eval | `Dataset` | planned | `async` | not stated in the plan |
| std.eval | `run_eval` | planned | `async` | run_eval is O(n) in the dataset size. |
| std.eval | `report` | planned | `async` | not stated in the plan |
| std.policy | `Policy` | planned | `none` | not stated in the plan |
| std.policy | `allow` | planned | `none` | not stated in the plan |
| std.policy | `deny` | planned | `none` | not stated in the plan |
| std.policy | `check` | planned | `none` | check is O(n) in the rule count. |
| std.diff | `diff` | planned | `none` | diff is O(n) in the text size; the AST diff is O(nodes). |
| std.diff | `patch` | planned | `none` | not stated in the plan |
| std.diff | `apply` | planned | `none` | not stated in the plan |
| std.glob | `glob` | planned | `none` | not stated in the plan |
| std.glob | `match` | planned | `none` | match is O(n) in the path length |
| std.glob | `walk` | planned | `none` | walk is O(files). |
| std.semver | `Version` | planned | `none` | not stated in the plan |
| std.semver | `parse` | planned | `none` | parse and satisfies are O(n) in the version length. |
| std.semver | `satisfies` | planned | `none` | parse and satisfies are O(n) in the version length. |
| std.cli | `Command` | planned | `io` | not stated in the plan |
| std.cli | `Option` | planned | `io` | not stated in the plan |
| std.cli | `parse_args` | planned | `io` | parse_args is O(n) in the argument count. |
| std.cli | `help` | planned | `io` | not stated in the plan |

## Effects outside the seven standard effects

Two stdlib pages declare an effect name that is not one of the seven standard effects:

| Module | Effect set (plan) | Not in the standard set |
|---|---|---|
| [std.os](../setu-plan/03-stdlib/os.md) | `io, os` | `os` |
| [std.process](../setu-plan/03-stdlib/process.md) | `process` | `process` |

The plan's effect model has no `os` or `process` effect: `STANDARD_EFFECTS` lists the seven above, and an effect name outside the standard set is an unknown effect name ([E2033](../diagnostics/E2033.md)) at the declaration. Either the effect model gains these two names or the two stdlib pages change — the plan does not say which. Recorded here as an open inconsistency, not resolved in this guide.

## Gaps: what the plan does not state

- **Per-function effect sets.** The plan states one effect set per module. No page says which function in a module performs which effect.
- **Per-function error types.** The plan states one error type per module; the per-function error is not stated.
- **Per-function complexity.** 179 of the 264 Key API names have no complexity note of their own: the module note is the only cost the plan states.
- **Complexity notes that name an operation outside the Key API.** `std.cache` notes `get` is O(1) but `get` is not in its Key API; `std.net` notes `connect` is O(1) plus the network but `connect` is not in its Key API; `std.url` notes `build` is O(n) but `build` is not in its Key API; `std.sync` notes `lock` is O(1) uncontended but `lock` is not in its Key API; `std.async` notes `await` is O(1) plus the awaited work, and `await` is a language construct, not a module function.
- **The `os` and `process` effects** described above.
- **Implementation status.** No stdlib module is implemented; nothing here has been checked against a compiler.

## Related

- [Standard library modules — the plan's index](../setu-plan/03-stdlib/INDEX.md)
- [Effect grammar (GRAM-008)](../setu-plan/01-language/grammar/effects.md)
- [Pure and impure functions](../setu-plan/01-language/reference/purity.md)
- [E5001 — Undeclared effect used](../setu-plan/02-compiler/diagnostics/E5001.md)
- [E5002 — Effect in a pure function](../setu-plan/02-compiler/diagnostics/E5002.md)
- [E2033 — Unknown effect name](../diagnostics/E2033.md)
