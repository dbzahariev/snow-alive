# Rename the local checkout

The main checkout is currently `C:\projects\snow-tab`. The linked worktrees
`C:\projects\snow-tab-test` (diagnostic) and
`C:\projects\snow-tab-worker` (worker-migration) keep their current folder names.

Before moving the main checkout, save all edits and close VS Code windows opened
on any of these three folders. Stop terminals, development servers and other
processes using the old main path. Run the following in a separate PowerShell
window, outside the checkout. This moves the complete checkout, including its
Git database, ignored files and release artifacts; it does not recreate history.

```powershell
Set-Location C:\projects
$sourcePath = (Resolve-Path -LiteralPath 'C:\projects\snow-tab').Path
$targetPath = 'C:\projects\snow-alive'
if ($sourcePath -ne 'C:\projects\snow-tab') { throw 'Unexpected source path' }
if (Test-Path -LiteralPath $targetPath) { throw 'Destination already exists' }
git -C $sourcePath status --short --branch
if ($LASTEXITCODE -ne 0) { throw 'Cannot read source repository' }
# Review the status above before moving.
Move-Item -LiteralPath $sourcePath -Destination $targetPath -ErrorAction Stop
git -C $targetPath worktree repair
if ($LASTEXITCODE -ne 0) { throw 'Worktree repair failed; stop and inspect' }
git -C $targetPath worktree list
git -C $targetPath status --short --branch
git -C 'C:\projects\snow-tab-test' status --short --branch
git -C 'C:\projects\snow-tab-worker' status --short --branch
git -C $targetPath remote -v
code $targetPath
```

Git's repair operation updates the linked worktrees' Git pointer files to the
new main checkout location. Do not edit them manually or rename the linked
worktree folders. If the move fails because files are in use, close the remaining
process and retry only after confirming which source/destination exists. If the
move succeeds but repair fails, keep both linked worktrees untouched until their
connections are repaired.

Reopen the main checkout at its new path in VS Code. Any separately saved
workspace shortcuts or external tools referencing the old main path must be
updated locally. The repository remote is
https://github.com/dbzahariev/snow-alive.git and the intended Pages address is
https://dbzahariev.github.io/snow-alive/. This procedure does not enable Pages,
change repository visibility, rebuild the extension, or change branches or tags.
