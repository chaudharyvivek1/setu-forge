# Python

## What it is

A dynamically typed, interpreted language (CPython is the reference implementation) designed
around readability: indentation blocks, batteries-included standard library, one of the largest
ecosystems in data and science.

## How it runs

CPython compiles source to bytecode and interprets it; reference counting plus a cycle
collector frees memory. Threads share the GIL, so CPU-bound parallelism is multiprocessing or
C extensions. `asyncio` gives cooperative concurrency.

## Security model

Memory-safe (no pointers). The classic weaknesses:

- **`eval` / `exec`** and dynamic attribute access on untrusted input;
- **deserialisation** — `pickle` can execute arbitrary code; `yaml.load` without a safe loader;
- **SQL built by string formatting** — the database API's parameter binding exists but is not
  forced;
- **supply chain** — `pip install` runs package build code.

## Ecosystem

- **Web backend**: Django, Flask, FastAPI (with type hints), Starlette.
- **Data and science**: NumPy, pandas, PyTorch, scikit-learn, Jupyter.
- **Databases**: clients and ORMs (SQLAlchemy, Django ORM); no query language of its own.
- **Deployment**: WSGI/ASGI servers (gunicorn, uvicorn), containers, serverless.

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| readable; the fastest path from idea to running code | slow for CPU-bound work (the GIL, interpretation) |
| the data / ML ecosystem | dynamic typing: type errors are run-time errors |
| huge standard library | packaging and environments are a known pain |
| easy to embed and extend in C | memory footprint and startup cost |

## Setu beside it

**Evidence: runtime-verified** — the conformance corpus is compiled and run under `python3` in
CI (the runner needs `python3` on PATH; the workflow sets it up).

- Emitter: `src/backend/py/emit.ts` (1,450 lines) plus a runtime shim.
- Feature matrix: **11 of 12 probe features emit** — the missing one is `match`, which reports
  **E8972** on this target.
- Generics are emitted with the type parameter **erased**; an `effect` clause is **dropped**;
  `async fn` becomes a native `async def`.
- Integer division and division by zero follow the Setu rule (`__setu.idiv`, `ZeroDivisionError`
  on `1 / 0`), matching the JavaScript target.

What Setu does not give you here: the Python ecosystem. Setu emits Python; NumPy, FastAPI and
Django stay Python's.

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
setuc build hello.setu --target py --out hello.py
python3 hello.py           # 10
```

## See also

- [Capabilities](../capabilities.html) · [Backend feature matrix](../backends-feature-matrix.html) ·
  [How setuc compiles to Python](../languages-py-compiler.html)
