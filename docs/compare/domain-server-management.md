# Server management

## What the job needs

- process supervision, logs, restarts
- configuration management and provisioning
- cron, backups, monitoring
- a shell for the day-to-day

## How the mainstream stacks do it

- **Bash**, **PowerShell**, Python, Go and Perl scripts; systemd, cron, Ansible, Terraform.
- The shell is the interface every server has.

## Where Setu stands

- Setu has no shell target (Bash is listed in the plan's tier A of new targets) and no process
  API: `std.process` is named in the plan and not implemented.
- A Setu program cannot start a process, read an environment variable or touch the filesystem
  today — the stdlib has `std.math` and `.len()`.
- The effect names (`io`, `fs`, `net`, `process`) are in the effect vocabulary the checker
  accepts, not in a library that implements them.

## What it would take

- `std.fs`, `std.process`, `std.env` behind explicit effects
- a Bash or PowerShell target with safe quoting
- a runtime for scheduling and supervision

## See also

- [Compare](../compare-index.html) · [Capabilities](../capabilities.html) ·
  [Backend feature matrix](../backends-feature-matrix.html)
