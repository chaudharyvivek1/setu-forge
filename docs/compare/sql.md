# sql

## What it is

The declarative query language of relational databases (1974; ISO standard, many dialects: PostgreSQL, MySQL, SQLite, SQL Server).

## How it runs

Declarative: the database's planner and executor run it. Not a general-purpose programming language — it has no general control flow or I/O of its own (procedural extensions aside).

## Security model

- parameterise every value: string-built SQL is the classic injection bug
- permissions are the database's (GRANT/REVOKE, row-level security)
- the dialect differences are a portability hazard

## Ecosystem

- PostgreSQL, MySQL, SQLite, SQL Server
- ORMs and query builders in every host language
- migration tools

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| declarative, set-based, the standard for relational data | dialect differences |
| mature optimisers | no general-purpose programming |
| portable in the standard subset | hard to version and test like code |

## Setu beside it

**Target `sql` — evidence: toolchain-checked.** Emitter: `src/backend/sql/emit.ts`.
- Feature matrix: **0 of 12 probe features emit** — every probe reports E9602 or E9604.
- The SQL backend emits a schema and queries from a Setu module, not a program: sqlite3 executes the emitted statements in the backends workflow. It is the weakest target — 0 of 12 probe features emit.
- Generics are emitted with the type parameter erased (except on ts); an `effect` clause is dropped.

## A probe

```setu
module hello

fn total(xs: list[int]) -> int {
  let mut acc = 0
  for x in xs {
    acc += x
  }
  return acc
}

print(total([1, 2, 3, 4]))
```

```sh
setuc check hello.setu
setuc build hello.setu --target sql
```

## See also

- [Capabilities](../capabilities.html) · [Backend feature matrix](../backends-feature-matrix.html) · [Compare](../compare-index.html)
