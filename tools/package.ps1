$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$extension = Join-Path $root 'extension'
$zip = Join-Path $root 'github-local-html-preview.zip'
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip }
# Windows PowerShell's CreateFromDirectory can produce nonportable backslash names.
$output = [IO.Compression.ZipFile]::Open($zip, 'Create')
try {
    foreach ($file in Get-ChildItem -LiteralPath $extension -Recurse -File) {
        $name = $file.FullName.Substring($extension.Length + 1).Replace('\', '/')
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($output, $file.FullName, $name) | Out-Null
    }
} finally { $output.Dispose() }
$archive = [IO.Compression.ZipFile]::OpenRead($zip)
try {
    if (!$archive.GetEntry('manifest.json')) { throw 'Missing manifest at ZIP root' }
    if ($archive.Entries.FullName -match '\\') { throw 'Invalid ZIP separators' }
    Write-Output ('Packaged {0} entries' -f $archive.Entries.Count)
} finally { $archive.Dispose() }
