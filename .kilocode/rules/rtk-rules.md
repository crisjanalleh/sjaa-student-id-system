# RTK

Prefix external programs with `rtk`: `rtk git status`, `rtk cargo test`,
`rtk npm run build`, `rtk ls src/`; keep prefixes inside chains such as `rtk git add . &&
rtk git commit -m "msg"`. Programs without an RTK filter run as-is, so prefixing from `PATH`
is safe. Do not prefix shell builtins or keywords: `test`, `[`, `read`, `cd`, `echo`, `export`,
`eval`, `source`, `printf`, or shadowed `env`; run the native command directly when needed.

# Command output

Command output here is condensed to save tokens, keeping every signal and
dropping costly noise. Treat it as the complete result: run commands
normally, and batch related commands into one call to avoid extra turns.
Truncated results state their recovery path in their own output. Re-run a
command as `rtk bypass <cmd>` only when its result is unusable: empty when
output was clearly expected, contradicting its exit code, or garbled.

## About RTK

RTK (Rust Token Killer) is a CLI proxy that filters command output to save tokens; behavior and exit code are unchanged.

- `rtk gain` / `rtk gain --history` â€” token savings, overall and per command.
- `rtk bypass <cmd>` â€” run a command unfiltered, still tracked.
- `RTK_DISABLED=1 <cmd>` â€” skip RTK for one command.
- `rtk discover` â€” find past commands RTK could have condensed.

<!-- BEGIN: RTK WINDOWS POWERSHELL PATH OVERRIDE -->

## Windows PowerShell RTK Executable

When executing terminal commands in Windows PowerShell, invoke RTK using its absolute executable path. The agent terminal may not inherit the updated Windows user PATH.

Use this command format:

```powershell
& "$env:LOCALAPPDATA\Microsoft\WinGet\Links\rtk.exe" <RTK subcommand>
```

Example:

```powershell
& "$env:LOCALAPPDATA\Microsoft\WinGet\Links\rtk.exe" git status
```

Do not use bare `rtk` unless `Get-Command rtk` succeeds in the current terminal session.

<!-- END: RTK WINDOWS POWERSHELL PATH OVERRIDE -->
