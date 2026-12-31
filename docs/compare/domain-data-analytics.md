# Data and analytics

## What the job needs

- arrays and data frames, vectorised operations
- file formats: CSV, JSON, Parquet
- statistics and plotting
- reproducibility

## How the mainstream stacks do it

- **Python** (pandas, NumPy, PyTorch), **R** (tidyverse), **Julia** (DifferentialEquations,
  Flux), **SQL** for the warehouse, **Scala** through Spark.

## Where Setu stands

- Setu has lists and `.len()`, `for`, `while`, structs, enums and `match` — enough for small
  programs, not for a data pipeline: there is no data frame, no file I/O, no numeric library
  beyond the ten `std.math` functions.
- No target is aimed at data formats; JSON, CSV and Parquet are not targets or libraries.

## What it would take

- `std.io`, `std.json`, a collections module
- a numeric library and array operations that map onto the target's own (NumPy, the JS array)
- a file-format story

## See also

- [Compare](../compare-index.html) · [Capabilities](../capabilities.html) ·
  [Backend feature matrix](../backends-feature-matrix.html)
