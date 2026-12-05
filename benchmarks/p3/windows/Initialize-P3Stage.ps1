#Requires -Version 5.1
#Requires -RunAsAdministrator
[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$root='C:\ManaGate-P3'
$repo=(Resolve-Path "$PSScriptRoot\..\..\..").Path
$canonical=(Resolve-Path "$repo\..\ManaGate").Path
$package=Join-Path $repo '.mana-validation\2026-12-05T08-26-10.225Z-29084\release\mana-alpha-win32-x64.tar.gz'
$expected='63a58d812f22d82f42cf67ef2a2b8359b5ceff5f97057369e9b30012dfdbf050'
$disk=[IO.DriveInfo]::new('C')
Write-Host ('Free before staging: {0:N2} GiB' -f ($disk.AvailableFreeSpace/1GB))
if($disk.AvailableFreeSpace -lt 10GB){throw 'Disk floor reached'}
if((Get-FileHash -LiteralPath $package).Hash -ne $expected){throw 'Qualified package hash mismatch'}
if(Test-Path -LiteralPath $root){throw 'Staging root already exists; preserve and inspect it'}
$bench=Get-LocalUser -Name 'mana-bench'
$grader=Get-LocalUser -Name 'mana-grader'
foreach($u in $bench,$grader){
    if(!$u.Enabled -or $u.Description -ne 'Mana Gate local P3 benchmark'){throw 'Unexpected account'}
    $groups=@(foreach($g in Get-LocalGroup){if($u.SID.Value -in @((Get-LocalGroupMember $g).SID.Value)){$g.SID.Value}})
    if($groups.Count -ne 1 -or $groups[0] -ne 'S-1-5-32-545'){throw 'Nonstandard role membership'}
}
$admin=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
$system=[Security.Principal.SecurityIdentifier]::new('S-1-5-18')
$owner=[Security.Principal.WindowsIdentity]::GetCurrent().User
function New-ProtectedFolder([string]$Path,[string]$Share) {
    $acl=[Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true,$false)
    foreach($sid in $admin,$system,$owner){
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
    }
    foreach($sid in $bench.SID,$grader.SID){
        if($Share -eq 'tools'){$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'ReadAndExecute','ContainerInherit,ObjectInherit','None','Allow'))}
        if($Share -eq 'traverse'){$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'Traverse','Allow'))}
    }
    $acl.SetOwner($admin)
    [void][IO.Directory]::CreateDirectory($Path,$acl)
    $info=Get-Item -Force -LiteralPath $Path
    $actual=Get-Acl -LiteralPath $Path
    $sections=[Security.AccessControl.AccessControlSections]'Access,Owner'
    if(($info.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
       $acl.GetSecurityDescriptorSddlForm($sections) -ne $actual.GetSecurityDescriptorSddlForm($sections) -or
       (Get-ChildItem -Force -LiteralPath $Path | Select-Object -First 1)){throw 'Unexpected staging ACL or existing contents'}
}
$sources=[ordered]@{
    'jdk'=(Join-Path $env:USERPROFILE '.jdks\corretto-21.0.10')
    'maven'='C:\Tools\apache-maven-3.9.16'
    'tail'=(Join-Path $canonical '.tmp-dist\adaptive-maven-seed')
}
$binaries=[ordered]@{
    'node.exe'=(Get-Command node.exe -CommandType Application).Source
    'codex.exe'=(Get-Command codex.exe -CommandType Application).Source
    'codex-code-mode-host.exe'=(Join-Path (Split-Path (Get-Command codex.exe -CommandType Application).Source) 'codex-code-mode-host.exe')
    'claude.exe'=(Get-Command claude.exe -CommandType Application).Source
    'rtk.exe'=(Join-Path $canonical '.tmp-dist\rtk-benchmark\bin\rtk.exe')
}
foreach($entry in @($sources.Values)+@($binaries.Values)){if(!(Test-Path -LiteralPath $entry)){throw 'Missing qualified public tool'}}
New-ProtectedFolder $root 'traverse'
New-ProtectedFolder "$root\tools" 'tools'
New-ProtectedFolder "$root\runs" 'traverse'
New-ProtectedFolder "$root\evidence" 'private'
foreach($entry in $sources.GetEnumerator()){
    $from=Get-Item -LiteralPath $entry.Value
    if(($from.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
       (Get-ChildItem -LiteralPath $from.FullName -Recurse -Force -Attributes ReparsePoint | Select-Object -First 1)){throw 'Unexpected link in tool tree'}
    Copy-Item -LiteralPath $from.FullName -Destination "$root\tools\$($entry.Key)" -Recurse
}
foreach($entry in $binaries.GetEnumerator()){
    $dest=Join-Path "$root\tools" $entry.Key
    [IO.File]::Copy($entry.Value,$dest,$false)
    if((Get-FileHash -LiteralPath $entry.Value).Hash -ne (Get-FileHash -LiteralPath $dest).Hash){throw 'Tool copy mismatch'}
}
& "$env:SystemRoot\System32\tar.exe" -xzf $package -C "$root\tools"
if($LASTEXITCODE -ne 0){throw 'Extraction failed'}
$rtkCache=Join-Path $canonical '.mana-upstream-cache\rtk'
$awareness=& git "--git-dir=$rtkCache" show 'b1c0dc00649c50fbe8930f849c800d4d6ca12091:hooks/rtk-awareness-full.md'
if($LASTEXITCODE -ne 0){throw 'Missing pinned RTK instructions'}
[IO.File]::WriteAllText("$root\tools\RTK.md",($awareness -join [char]10)+[char]10,[Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText("$root\tools\package.sha256",$expected)
Write-Host ('Free after staging: {0:N2} GiB' -f ($disk.AvailableFreeSpace/1GB))
