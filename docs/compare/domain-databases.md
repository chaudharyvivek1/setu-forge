# Databases

## What the job needs

- a driver or a protocol for the database
- parameterised queries (never string-built SQL)
- migrations, transactions, connection pooling
- a schema and a type layer (an ORM or a typed query builder)

## How the mainstream stacks do it

- Every general-purpose language has drivers; the mainstream frameworks bring an ORM
  (Hibernate, Entity Framework, Django ORM, ActiveRecord, SQLAlchemy, Prisma, GORM, Ecto).
- **SQL** is the shared language of the relational layer, with dialects (PostgreSQL, MySQL,
  SQLite, SQL Server).

## Where Setu stands

- Setu has a **SQL target** — the weakest of the 17: **0 of 12 probe features emit** (E9602/E9604).
  It emits a schema and queries from a Setu module, not a program; sqlite3 executes the emitted
  statements in the backends workflow.
- There is no database driver, no connection, no transaction API in the language, and no ORM.
- The effect system (`effect[db]`) names the database as a capability, but no stdlib module
  implements it yet.

## What it would take

- a `std.db` module with parameter binding and an explicit effect
- a real SQL backend: statements that a dialect accepts, checked against the schema
- a migration story

## See also

- [Compare](../compare-index.html) · [Capabilities](../capabilities.html) ·
  [Backend feature matrix](../backends-feature-matrix.html)
